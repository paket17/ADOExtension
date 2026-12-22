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

const REQUEST_CONCURRENCY = 5;
const WORK_ITEM_BATCH_SIZE = 200;
const MAX_PARENT_DEPTH = 3;
const MAX_CHILD_DEPTH = 2;
const REPOS_STALE_TIME_MS = 10 * 60_000;
const ACTIVE_PR_STALE_TIME_MS = 60_000;
const ERROR_COOLDOWN_MS = 30_000;

interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

function createTtlCache<T>() {
  const entries = new Map<string, CacheEntry<T>>();
  const inFlight = new Map<string, Promise<T>>();

  return {
    get(key: string): T | undefined {
      const entry = entries.get(key);
      if (!entry) return undefined;
      if (Date.now() >= entry.expiresAt) {
        entries.delete(key);
        return undefined;
      }
      return entry.value;
    },
    set(key: string, value: T, ttlMs: number): void {
      entries.set(key, { value, expiresAt: Date.now() + ttlMs });
    },
    async load(
      key: string,
      loader: () => Promise<T>,
      getTtlMs: (value: T) => number,
      fallback: T,
    ): Promise<T> {
      const cached = this.get(key);
      if (cached !== undefined) return cached;

      const existing = inFlight.get(key);
      if (existing) return existing;

      const promise = loader()
        .then((value) => {
          this.set(key, value, getTtlMs(value));
          return value;
        })
        .catch(() => {
          this.set(key, fallback, ERROR_COOLDOWN_MS);
          return fallback;
        })
        .finally(() => {
          inFlight.delete(key);
        });

      inFlight.set(key, promise);
      return promise;
    },
    clear(): void {
      entries.clear();
      inFlight.clear();
    },
  };
}

const reposCache = createTtlCache<GitRepositoryInfo[]>();
const reposErrors = new Map<string, { error: unknown; expiresAt: number }>();
const reposInFlight = new Map<string, Promise<GitRepositoryInfo[]>>();
const prWorkItemsCache = createTtlCache<number[]>();
const workItemMetaCache = createTtlCache<WorkItemMeta>();
const prDetailsCache = createTtlCache<GitPullRequest | null>();
let metaRetryAfter = 0;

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

export function collectStoryArtifactPrs(
  storyId: number,
  metaMap: ReadonlyMap<number, WorkItemMeta>,
  targetReposById: ReadonlyMap<string, RepoRef>,
  maxDepth = MAX_CHILD_DEPTH,
): StoryPrCandidate[] {
  const results: StoryPrCandidate[] = [];
  const seenPrs = new Set<string>();
  const visitedItems = new Set<number>();
  let frontier = [storyId];

  for (let depth = 0; depth <= maxDepth && frontier.length > 0; depth += 1) {
    const nextFrontier: number[] = [];

    for (const itemId of frontier) {
      if (visitedItems.has(itemId)) continue;
      visitedItems.add(itemId);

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

      if (depth < maxDepth) {
        for (const childId of meta.childIds ?? []) {
          if (!visitedItems.has(childId)) nextFrontier.push(childId);
        }
      }
    }

    frontier = nextFrontier;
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
  prWorkItemsCache.clear();
  workItemMetaCache.clear();
  prDetailsCache.clear();
  reposErrors.clear();
  metaRetryAfter = 0;
}

async function fetchMissingWorkItemMetas(
  ids: readonly number[],
  metaMap: Map<number, WorkItemMeta>,
): Promise<void> {
  const pending: number[] = [];

  for (const id of new Set(ids)) {
    if (metaMap.has(id)) continue;
    const cached = workItemMetaCache.get(String(id));
    if (cached) {
      metaMap.set(id, cached);
    } else {
      pending.push(id);
    }
  }

  if (pending.length === 0 || Date.now() < metaRetryAfter) return;

  for (let i = 0; i < pending.length; i += WORK_ITEM_BATCH_SIZE) {
    const chunk = pending.slice(i, i + WORK_ITEM_BATCH_SIZE);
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
      };
      metaMap.set(id, meta);
      workItemMetaCache.set(String(id), meta, ACTIVE_PR_STALE_TIME_MS);
    }
  }
}

async function loadMetaHierarchy(directIds: readonly number[]): Promise<Map<number, WorkItemMeta>> {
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

  // Шаг 2: от найденных Story идём вниз по дочерним задачам/багам (обычно 1 batch-запрос)
  let downFrontier = resolveStoryIds(directIds, metaMap);
  for (let depth = 0; depth < MAX_CHILD_DEPTH && downFrontier.length > 0; depth += 1) {
    await fetchMissingWorkItemMetas(downFrontier, metaMap);

    const nextChildren: number[] = [];
    for (const id of downFrontier) {
      const meta = metaMap.get(id);
      for (const childId of meta?.childIds ?? []) {
        if (!metaMap.has(childId)) nextChildren.push(childId);
      }
    }
    downFrontier = Array.from(new Set(nextChildren));
  }

  if (downFrontier.length > 0) {
    await fetchMissingWorkItemMetas(downFrontier, metaMap);
  }

  return metaMap;
}

export async function getCollectionRepositoriesCached(
  collection: string,
): Promise<GitRepositoryInfo[]> {
  const key = collection.toLowerCase();
  const cached = reposCache.get(key);
  if (cached) return cached;

  const recentError = reposErrors.get(key);
  if (recentError && Date.now() < recentError.expiresAt) {
    throw recentError.error;
  }

  const existing = reposInFlight.get(key);
  if (existing) return existing;

  const promise = fetchCollectionRepositories(collection)
    .then((repos) => {
      reposErrors.delete(key);
      reposCache.set(key, repos, REPOS_STALE_TIME_MS);
      return repos;
    })
    .catch((error: unknown) => {
      reposErrors.set(key, { error, expiresAt: Date.now() + ERROR_COOLDOWN_MS });
      throw error;
    })
    .finally(() => {
      reposInFlight.delete(key);
    });

  reposInFlight.set(key, promise);
  return promise;
}

async function getPrWorkItemIdsCached(pr: PrUrlParams): Promise<number[]> {
  const prId = Number.parseInt(pr.pullRequestId, 10);
  if (Number.isNaN(prId)) return [];

  return prWorkItemsCache.load(
    prUrlKey(pr),
    () => fetchPrWorkItemIds(pr.collection, pr.project, pr.repository, prId),
    () => ACTIVE_PR_STALE_TIME_MS,
    [],
  );
}

async function getMatchedPrDetailsCached(
  collection: string,
  candidate: StoryPrCandidate,
): Promise<MatchedTestPr | null> {
  const key = `${collection}/${candidatePrKey(candidate.repo, candidate.pullRequestId)}`.toLowerCase();

  const pr = await prDetailsCache.load(
    key,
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

export async function resolveMinePrTestBadges(
  collection: string,
  testRepos: readonly RepoRef[],
  minePrs: readonly PrUrlParams[],
): Promise<Map<string, MatchedTestPr[]>> {
  const result = new Map<string, MatchedTestPr[]>();
  if (testRepos.length === 0 || minePrs.length === 0) return result;

  const [allRepos, prWorkItemPairs] = await Promise.all([
    getCollectionRepositoriesCached(collection),
    mapWithConcurrency(minePrs, REQUEST_CONCURRENCY, async (pr) => {
      try {
        const ids = await getPrWorkItemIdsCached(pr);
        return [prUrlKey(pr), ids] as const;
      } catch {
        return [prUrlKey(pr), [] as number[]] as const;
      }
    }),
  ]);

  const targetReposById = new Map<string, RepoRef>();
  for (const repo of allRepos) {
    const project = repo.project?.name;
    if (!project) continue;
    const ref: RepoRef = { project, repository: repo.name };
    if (testRepos.some((target) => isSameRepo(target, ref))) {
      targetReposById.set(repo.id.toLowerCase(), ref);
    }
  }

  if (targetReposById.size === 0) return result;

  const allDirectIds = prWorkItemPairs.flatMap(([, ids]) => ids);
  if (allDirectIds.length === 0) return result;

  const metaMap = await loadMetaHierarchy(allDirectIds);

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
