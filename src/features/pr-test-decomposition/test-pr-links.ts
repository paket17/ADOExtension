import { queryOptions } from '@tanstack/react-query';
import {
  ERROR_COOLDOWN_MS,
  fetchWithFallback,
  isErrorCooldownActive,
  queryClient,
} from '../../core/query-client';
import { readStorageCache, writeStorageCache } from '../../core/storage-cache';
import {
  fetchCollectionRepositories,
  fetchPrWorkItemIds,
  fetchPullRequestById,
  fetchWorkItemsWithRelations,
} from '../../tfs/api';
import type {
  GitPullRequest,
  GitRepositoryInfo,
  PrUrlParams,
  PullRequestStatus,
  WorkItemMeta,
} from '../../tfs/types';
import { isSameRepo, type RepoRef } from './settings';
import { mapWithConcurrency } from './utils';

export interface MatchedTestPr {
  collection: string;
  project: string;
  repository: string;
  pullRequestId: number;
  title: string;
  status: PullRequestStatus;
  isDraft: boolean;
  sharedWorkItemId?: number;
}

export interface StoryPrCandidate {
  repo: RepoRef;
  pullRequestId: number;
  sharedWorkItemId: number;
}

export interface MinePrContext {
  prWorkItemPairs: Array<readonly [string, number[]]>;
  metaMap: Map<number, WorkItemMeta>;
}

export const REQUEST_CONCURRENCY = 5;
const WORK_ITEM_BATCH_SIZE = 200;
const MAX_PARENT_DEPTH = 3;
const MAX_CHILD_DEPTH = 2;
const REPOS_STALE_TIME_MS = 15 * 60_000;
const ACTIVE_PR_STALE_TIME_MS = 60_000;

const REPOS_KEY = 'collection-repos';
const REPOS_STORAGE_PREFIX = 'ado-ext:cache:repos:';
const PR_WORK_ITEMS_KEY = 'pr-work-items';
const WORK_ITEM_META_KEY = 'work-item-meta';
const PR_DETAILS_KEY = 'pr-details';

let metaRetryAfter = 0;
const inFlightMetaFetches = new Map<number, Promise<void>>();
const inFlightPrContexts = new Map<string, Promise<MinePrContext>>();

const STORY_TYPES = new Set([
  'user story',
  'product backlog item',
  'requirement',
  'история',
]);

function candidatePrKey(repo: RepoRef, pullRequestId: number): string {
  return `${repo.project}/${repo.repository}#${pullRequestId}`.toLowerCase();
}

export function prUrlKey(pr: PrUrlParams): string {
  return `${pr.collection}/${pr.project}/${pr.repository}/${pr.pullRequestId}`.toLowerCase();
}

export function isStoryLevelType(type: string): boolean {
  return STORY_TYPES.has(type.trim().toLowerCase());
}

export function resolveStoryIds(
  directIds: readonly number[],
  metaMap: ReadonlyMap<number, WorkItemMeta>,
  maxDepth = MAX_PARENT_DEPTH,
): number[] {
  const result = new Set<number>();

  for (const startId of directIds) {
    let currentId = startId;
    const visited = new Set<number>();

    for (let depth = 0; depth <= maxDepth; depth += 1) {
      if (visited.has(currentId)) {
        result.add(startId);
        break;
      }
      visited.add(currentId);

      const meta = metaMap.get(currentId);
      if (!meta) {
        result.add(startId);
        break;
      }

      if (isStoryLevelType(meta.type) || !meta.parentId || depth === maxDepth) {
        result.add(currentId);
        break;
      }

      currentId = meta.parentId;
    }
  }

  return Array.from(result);
}

export function collectStoryTreeIds(
  storyId: number,
  metaMap: ReadonlyMap<number, WorkItemMeta>,
  maxDepth = MAX_CHILD_DEPTH,
): number[] {
  const visited = new Set<number>();
  let frontier = [storyId];

  for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth += 1) {
    const nextFrontier: number[] = [];

    for (const itemId of frontier) {
      if (visited.has(itemId)) continue;
      visited.add(itemId);

      if (depth >= maxDepth) continue;
      const meta = metaMap.get(itemId);
      if (!meta) continue;

      for (const childId of meta.childIds ?? []) {
        if (!visited.has(childId)) nextFrontier.push(childId);
      }
    }

    frontier = nextFrontier;
  }

  return Array.from(visited);
}

export function collectStoryArtifactPrs(
  storyId: number,
  metaMap: ReadonlyMap<number, WorkItemMeta>,
  targetReposById: ReadonlyMap<string, RepoRef>,
  maxDepth = MAX_CHILD_DEPTH,
): StoryPrCandidate[] {
  const results: StoryPrCandidate[] = [];
  const seenPrs = new Set<string>();

  for (const itemId of collectStoryTreeIds(storyId, metaMap, maxDepth)) {
    const meta = metaMap.get(itemId);
    if (!meta) continue;

    for (const ref of meta.prRefs ?? []) {
      const repo = targetReposById.get(ref.repositoryId.toLowerCase());
      if (!repo) continue;

      const key = candidatePrKey(repo, ref.pullRequestId);
      if (seenPrs.has(key)) continue;
      seenPrs.add(key);

      results.push({
        repo,
        pullRequestId: ref.pullRequestId,
        sharedWorkItemId: storyId,
      });
    }
  }

  return results;
}

export function sortMatchedTestPrs(prs: readonly MatchedTestPr[]): MatchedTestPr[] {
  return [...prs].sort((a, b) => {
    if (a.status !== b.status) return a.status === 'active' ? -1 : 1;
    return b.pullRequestId - a.pullRequestId;
  });
}

export function clearTestPrCaches(): void {
  queryClient.removeQueries({ queryKey: [PR_WORK_ITEMS_KEY] });
  queryClient.removeQueries({ queryKey: [WORK_ITEM_META_KEY] });
  queryClient.removeQueries({ queryKey: [PR_DETAILS_KEY] });
  queryClient.removeQueries({
    queryKey: [REPOS_KEY],
    predicate: (query) => query.state.status === 'error',
  });
  metaRetryAfter = 0;
  inFlightMetaFetches.clear();
  inFlightPrContexts.clear();
}

async function fetchMissingWorkItemMetas(
  ids: readonly number[],
  metaMap: Map<number, WorkItemMeta>,
): Promise<void> {
  const uniqueIds = Array.from(new Set(ids));

  while (true) {
    const waiting: Promise<void>[] = [];
    for (const id of uniqueIds) {
      const inFlight = inFlightMetaFetches.get(id);
      if (inFlight) waiting.push(inFlight);
    }
    if (waiting.length === 0) break;
    await Promise.all(waiting);
  }

  const pending: number[] = [];
  const now = Date.now();

  for (const id of uniqueIds) {
    if (metaMap.has(id)) continue;
    const key = [WORK_ITEM_META_KEY, id] as const;
    const state = queryClient.getQueryState<WorkItemMeta>(key);
    if (state?.data && now - state.dataUpdatedAt < ACTIVE_PR_STALE_TIME_MS) {
      metaMap.set(id, state.data);
    } else {
      pending.push(id);
    }
  }

  if (pending.length === 0 || now < metaRetryAfter) return;

  for (let i = 0; i < pending.length; i += WORK_ITEM_BATCH_SIZE) {
    const chunk = pending.slice(i, i + WORK_ITEM_BATCH_SIZE);
    const task = (async () => {
      let fetched: Map<number, WorkItemMeta>;
      try {
        fetched = await fetchWorkItemsWithRelations(chunk);
      } catch (err) {
        metaRetryAfter = Date.now() + ERROR_COOLDOWN_MS;
        throw err;
      }

      for (const id of chunk) {
        const meta: WorkItemMeta = fetched.get(id) ?? {
          id,
          type: '',
          parentId: null,
          childIds: [],
          prRefs: [],
          testCaseIds: [],
        };
        metaMap.set(id, meta);
        queryClient.setQueryData([WORK_ITEM_META_KEY, id], meta);
      }
    })();

    for (const id of chunk) {
      inFlightMetaFetches.set(id, task);
    }
    try {
      await task;
    } finally {
      for (const id of chunk) {
        if (inFlightMetaFetches.get(id) === task) {
          inFlightMetaFetches.delete(id);
        }
      }
    }
  }
}

export async function loadMetaHierarchy(
  directIds: readonly number[],
): Promise<Map<number, WorkItemMeta>> {
  const metaMap = new Map<number, WorkItemMeta>();

  // Шаг 1: идём вверх до Story (обычно 1-2 batch-запроса)
  let upFrontier = Array.from(new Set(directIds));
  for (let depth = 0; depth <= MAX_PARENT_DEPTH && upFrontier.length > 0; depth += 1) {
    await fetchMissingWorkItemMetas(upFrontier, metaMap);

    if (depth === MAX_PARENT_DEPTH) break;
    const nextParents: number[] = [];
    for (const id of upFrontier) {
      const meta = metaMap.get(id);
      if (meta?.parentId && !isStoryLevelType(meta.type) && !metaMap.has(meta.parentId)) {
        nextParents.push(meta.parentId);
      }
    }
    upFrontier = Array.from(new Set(nextParents));
  }

  // Шаг 2: от найденных Story идём вниз по дочерним задачам/багам (даже если они уже загружены на шаге 1)
  const expandedDown = new Set<number>();
  let downFrontier = resolveStoryIds(directIds, metaMap);
  for (let depth = 0; depth < MAX_CHILD_DEPTH && downFrontier.length > 0; depth += 1) {
    await fetchMissingWorkItemMetas(downFrontier, metaMap);

    const nextChildren: number[] = [];
    for (const id of downFrontier) {
      if (expandedDown.has(id)) continue;
      expandedDown.add(id);
      const meta = metaMap.get(id);
      for (const childId of meta?.childIds ?? []) {
        if (!expandedDown.has(childId)) nextChildren.push(childId);
      }
    }
    downFrontier = Array.from(new Set(nextChildren));
  }

  if (downFrontier.length > 0) {
    await fetchMissingWorkItemMetas(downFrontier, metaMap);
  }

  return metaMap;
}

export function collectionReposQueryOptions(collection: string) {
  const normalized = collection.toLowerCase();
  const queryKey = [REPOS_KEY, normalized] as const;
  const storageKey = `${REPOS_STORAGE_PREFIX}${normalized}`;
  return queryOptions({
    queryKey,
    queryFn: async () => {
      if (isErrorCooldownActive(queryKey)) {
        throw queryClient.getQueryState(queryKey)?.error;
      }
      const stored = readStorageCache<GitRepositoryInfo[]>(storageKey, REPOS_STALE_TIME_MS);
      if (stored) return stored;
      const fetched = await fetchCollectionRepositories(collection);
      writeStorageCache(storageKey, fetched);
      return fetched;
    },
    staleTime: REPOS_STALE_TIME_MS,
    gcTime: REPOS_STALE_TIME_MS * 2,
    retry: false,
  });
}

export async function getCollectionRepositoriesCached(
  collection: string,
): Promise<GitRepositoryInfo[]> {
  return queryClient.fetchQuery(collectionReposQueryOptions(collection));
}

export async function getPrWorkItemIdsCached(pr: PrUrlParams): Promise<number[]> {
  const prId = Number.parseInt(pr.pullRequestId, 10);
  if (Number.isNaN(prId)) return [];

  return fetchWithFallback(
    [PR_WORK_ITEMS_KEY, prUrlKey(pr)],
    () => fetchPrWorkItemIds(pr.collection, pr.project, pr.repository, prId),
    ACTIVE_PR_STALE_TIME_MS,
    [],
  );
}

async function getMatchedPrDetailsCached(
  collection: string,
  candidate: StoryPrCandidate,
): Promise<MatchedTestPr | null> {
  const key = `${collection}/${candidatePrKey(candidate.repo, candidate.pullRequestId)}`.toLowerCase();

  const pr = await fetchWithFallback<GitPullRequest | null>(
    [PR_DETAILS_KEY, key],
    () =>
      fetchPullRequestById(
        collection,
        candidate.repo.project,
        candidate.repo.repository,
        candidate.pullRequestId,
      ),
    (loaded) => {
      const status = loaded?.status?.toLowerCase();
      return status === 'completed' || status === 'abandoned'
        ? Number.POSITIVE_INFINITY
        : ACTIVE_PR_STALE_TIME_MS;
    },
    null,
    Number.POSITIVE_INFINITY,
  );

  if (!pr) return null;

  const rawStatus = pr.status?.toLowerCase();
  if (rawStatus !== 'active' && rawStatus !== 'completed') return null;

  return {
    collection,
    project: candidate.repo.project,
    repository: candidate.repo.repository,
    pullRequestId: pr.pullRequestId,
    title: pr.title,
    status: rawStatus,
    isDraft: pr.isDraft === true,
    sharedWorkItemId: candidate.sharedWorkItemId,
  };
}

export async function loadMinePrContext(
  minePrs: readonly PrUrlParams[],
): Promise<MinePrContext> {
  const contextKey = minePrs.map(prUrlKey).sort().join('|');
  const existing = inFlightPrContexts.get(contextKey);
  if (existing) return existing;

  const task = (async () => {
    const prWorkItemPairs = await mapWithConcurrency(
      minePrs,
      REQUEST_CONCURRENCY,
      async (pr) => {
        try {
          const ids = await getPrWorkItemIdsCached(pr);
          return [prUrlKey(pr), ids] as const;
        } catch {
          return [prUrlKey(pr), [] as number[]] as const;
        }
      },
    );

    const allDirectIds = prWorkItemPairs.flatMap(([, ids]) => ids);
    const metaMap =
      allDirectIds.length > 0
        ? await loadMetaHierarchy(allDirectIds)
        : new Map<number, WorkItemMeta>();

    return { prWorkItemPairs, metaMap };
  })();

  inFlightPrContexts.set(contextKey, task);
  try {
    return await task;
  } finally {
    if (inFlightPrContexts.get(contextKey) === task) {
      inFlightPrContexts.delete(contextKey);
    }
  }
}

export async function resolveMinePrTestBadges(
  collection: string,
  testRepos: readonly RepoRef[],
  minePrs: readonly PrUrlParams[],
  sharedContext?: MinePrContext,
  prefetchedRepos?: readonly GitRepositoryInfo[],
): Promise<Map<string, MatchedTestPr[]>> {
  const result = new Map<string, MatchedTestPr[]>();
  if (testRepos.length === 0 || minePrs.length === 0) return result;

  const [allRepos, context] = await Promise.all([
    prefetchedRepos ? Promise.resolve(prefetchedRepos) : getCollectionRepositoriesCached(collection),
    sharedContext ?? loadMinePrContext(minePrs),
  ]);
  const { prWorkItemPairs, metaMap } = context;

  const targetReposById = new Map<string, RepoRef>();
  for (const repo of allRepos) {
    const project = repo.project?.name;
    if (!project) continue;
    const ref: RepoRef = { project, repository: repo.name };
    if (testRepos.some((target) => isSameRepo(target, ref))) {
      targetReposById.set(repo.id.toLowerCase(), ref);
    }
  }

  if (targetReposById.size === 0 || metaMap.size === 0) return result;

  const candidatesByPrKey = new Map<string, StoryPrCandidate[]>();
  const uniqueCandidates = new Map<string, StoryPrCandidate>();

  for (const [key, directIds] of prWorkItemPairs) {
    const storyIds = resolveStoryIds(directIds, metaMap);
    const seen = new Set<string>();
    const candidates: StoryPrCandidate[] = [];

    for (const storyId of storyIds) {
      for (const candidate of collectStoryArtifactPrs(storyId, metaMap, targetReposById)) {
        const candidateKey = candidatePrKey(candidate.repo, candidate.pullRequestId);
        if (seen.has(candidateKey)) continue;
        seen.add(candidateKey);
        candidates.push(candidate);
        if (!uniqueCandidates.has(candidateKey)) {
          uniqueCandidates.set(candidateKey, candidate);
        }
      }
    }

    candidatesByPrKey.set(key, candidates);
  }

  if (uniqueCandidates.size === 0) return result;

  const loadedDetails = new Map<string, MatchedTestPr>();
  await mapWithConcurrency(
    Array.from(uniqueCandidates.entries()),
    REQUEST_CONCURRENCY,
    async ([candidateKey, candidate]) => {
      const details = await getMatchedPrDetailsCached(collection, candidate);
      if (details) loadedDetails.set(candidateKey, details);
    },
  );

  for (const pr of minePrs) {
    const key = prUrlKey(pr);
    const candidates = candidatesByPrKey.get(key) ?? [];
    const matched: MatchedTestPr[] = [];

    for (const candidate of candidates) {
      const candidateKey = candidatePrKey(candidate.repo, candidate.pullRequestId);
      const details = loadedDetails.get(candidateKey);
      if (!details) continue;
      if (
        isSameRepo({ project: pr.project, repository: pr.repository }, candidate.repo) &&
        String(details.pullRequestId) === pr.pullRequestId
      ) {
        continue;
      }
      matched.push({ ...details, sharedWorkItemId: candidate.sharedWorkItemId });
    }

    result.set(key, sortMatchedTestPrs(matched));
  }

  return result;
}
