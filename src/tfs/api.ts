import { collectionUrl } from './context';
import type {
  GitPullRequest,
  GitRepositoryInfo,
  PolicyEvaluationDto,
  PrArtifactRef,
  PrArtifactStats,
  PrReviewer,
  PrThreadsSummary,
  PrUrlParams,
  TestPlanSummary,
  TestSuiteInfo,
  TfsIdentity,
  WorkItemMeta,
} from './types';

interface WorkItemsResponse {
  value?: Array<{
    id: number;
    fields?: {
      'System.AssignedTo'?: TfsIdentity | null;
    };
  } | null>;
}

interface WorkItemsBatchBody {
  ids: readonly number[];
  fields?: readonly string[];
  $expand?: 'relations';
  errorPolicy: 'omit';
}

async function fetchWorkItemsBatch<T>(
  body: WorkItemsBatchBody,
  errorLabel: string,
): Promise<T> {
  const res = await fetch(`${collectionUrl()}/_apis/wit/workitemsbatch?api-version=6.0`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} при запросе ${errorLabel}`);
  return (await res.json()) as T;
}

export async function fetchWorkItemAssignees(
  ids: readonly number[],
): Promise<Map<number, TfsIdentity | null>> {
  const result = new Map<number, TfsIdentity | null>();
  if (ids.length === 0) return result;

  const data = await fetchWorkItemsBatch<WorkItemsResponse>(
    { ids, fields: ['System.AssignedTo'], errorPolicy: 'omit' },
    'workitems',
  );

  for (const item of data.value ?? []) {
    // errorPolicy=omit: удалённые и недоступные задачи приходят как null
    if (!item) continue;
    result.set(item.id, item.fields?.['System.AssignedTo'] ?? null);
  }

  return result;
}

function prReviewersBaseUrl(pr: PrUrlParams): string {
  return `/${pr.collection}/${pr.project}/_apis/git/repositories/${pr.repository}/pullrequests/${pr.pullRequestId}/reviewers`;
}

export async function getPrReviewers(pr: PrUrlParams): Promise<PrReviewer[]> {
  const res = await fetch(`${prReviewersBaseUrl(pr)}?api-version=6.0`);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении ревьюверов`);

  const data = (await res.json()) as { value?: PrReviewer[] };
  return data.value ?? [];
}

export async function addOptionalReviewer(pr: PrUrlParams, userId: string): Promise<void> {
  const res = await fetch(`${prReviewersBaseUrl(pr)}/${userId}?api-version=6.0`, {
    method: 'PUT',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ vote: 0, isRequired: false }),
  });

  if (!res.ok) throw new Error(`HTTP ${res.status}`);
}

export async function fetchAssignedPullRequests(
  collection: string,
  project: string,
  repository: string,
  reviewerId: string,
): Promise<GitPullRequest[]> {
  const params = new URLSearchParams({
    'searchCriteria.status': 'active',
    'searchCriteria.reviewerId': reviewerId,
    'api-version': '6.0',
  });
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repository)}/pullrequests?${params.toString()}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении списка PR`);

  const data = (await res.json()) as { value?: GitPullRequest[] };
  return (data.value ?? []).filter((pr) => pr.isDraft !== true);
}

export async function fetchPrBuildEvaluations(
  collection: string,
  project: string,
  projectId: string,
  pullRequestId: number,
): Promise<PolicyEvaluationDto[]> {
  const artifactId = `vstfs:///CodeReview/CodeReviewId/${projectId}/${pullRequestId}`;
  const params = new URLSearchParams({
    artifactId,
    'api-version': '6.0-preview.1',
  });
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/policy/evaluations?${params.toString()}`;
  const res = await fetch(url);
  if (!res.ok) {
    throw new Error(`HTTP ${res.status} при получении политик PR #${pullRequestId}`);
  }

  const data = (await res.json()) as { value?: PolicyEvaluationDto[] };
  return data.value ?? [];
}

export async function fetchActivePullRequestsInRepo(
  collection: string,
  project: string,
  repository: string,
): Promise<GitPullRequest[]> {
  const params = new URLSearchParams({
    'searchCriteria.status': 'active',
    'api-version': '6.0',
  });
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repository)}/pullrequests?${params.toString()}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении активных PR`);

  const data = (await res.json()) as { value?: GitPullRequest[] };
  return data.value ?? [];
}

export async function fetchCollectionRepositories(
  collection: string,
): Promise<GitRepositoryInfo[]> {
  const url = `/${encodeURIComponent(collection)}/_apis/git/repositories?api-version=6.0`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении списка репозиториев`);

  const data = (await res.json()) as { value?: GitRepositoryInfo[] };
  return (data.value ?? [])
    .filter((repo) => Boolean(repo.name && repo.project?.name))
    // Сохраняем только нужные поля — иначе кеш коллекции раздувается до ~500 KB в localStorage
    .map((repo) => ({
      id: repo.id,
      name: repo.name,
      project: {
        ...(repo.project?.id ? { id: repo.project.id } : {}),
        ...(repo.project?.name ? { name: repo.project.name } : {}),
      },
    }))
    .sort((a, b) => {
      const aKey = `${a.project?.name ?? ''}/${a.name}`;
      const bKey = `${b.project?.name ?? ''}/${b.name}`;
      return aKey.localeCompare(bKey);
    });
}

interface PrThreadDto {
  isDeleted?: boolean;
  lastUpdatedDate?: string;
  publishedDate?: string;
  comments?: Array<{
    isDeleted?: boolean;
    commentType?: 'text' | 'codeChange' | 'system' | 'unknown' | number;
    lastUpdatedDate?: string;
  }>;
}

export async function fetchPrThreadsSummary(
  collection: string,
  project: string,
  repository: string,
  pullRequestId: number,
): Promise<PrThreadsSummary> {
  const url = `/${collection}/${project}/_apis/git/repositories/${repository}/pullrequests/${pullRequestId}/threads?api-version=6.0`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении тредов PR #${pullRequestId}`);

  const data = (await res.json()) as { value?: PrThreadDto[] };
  let commentCount = 0;
  let latestMs = 0;
  let lastUpdatedDate: string | undefined;

  for (const thread of data.value ?? []) {
    if (thread.isDeleted) continue;

    const threadDate = thread.lastUpdatedDate ?? thread.publishedDate;
    if (threadDate) {
      const ms = Date.parse(threadDate);
      if (!Number.isNaN(ms) && ms > latestMs) {
        latestMs = ms;
        lastUpdatedDate = threadDate;
      }
    }

    for (const comment of thread.comments ?? []) {
      if (comment.isDeleted) continue;
      // В TFS commentType приходит как 'text' или 1 для пользовательских комментариев
      if (comment.commentType === 'text' || comment.commentType === 1) {
        commentCount += 1;
      }
    }
  }

  return { commentCount, lastUpdatedDate };
}

export function parseTfsJsonDate(value?: string): string | undefined {
  if (!value) return undefined;
  const match = value.match(/^\/Date\((-?\d+)\)\/$/);
  if (match?.[1]) {
    const ms = Number.parseInt(match[1], 10);
    if (Number.isFinite(ms)) {
      return new Date(ms).toISOString();
    }
  }
  return value;
}

const ARTIFACT_STATS_PROVIDER_ID = 'ms.vss-code-web.pullrequests-artifact-stats-data-provider';
const ARTIFACT_STATS_KEY = 'TFS.VersionControl.PullRequestListArtifactStatsProvider.artifactStats';

interface RawPrArtifactStat {
  pullRequestArtifactId?: string;
  lastUpdatedDate?: string;
  commentsCount?: number;
  threadsExist?: boolean;
  newThreadsCount?: Record<string, number> | null;
}

interface HierarchyQueryResponse {
  dataProviders?: {
    [ARTIFACT_STATS_PROVIDER_ID]?: {
      [ARTIFACT_STATS_KEY]?: RawPrArtifactStat[];
    };
  };
}

export async function fetchPrArtifactStats(
  collection: string,
  projectId: string,
  prs: readonly GitPullRequest[],
): Promise<Map<number, PrArtifactStats>> {
  const result = new Map<number, PrArtifactStats>();
  const artifactIds = prs.flatMap((pr) => {
    const prProjectId = pr.repository?.project?.id;
    const repoId = pr.repository?.id;
    if (!prProjectId || !repoId) return [];

    // В TFS/ADO для PR с итерациями используется ReviewId + codeReviewId, для старых — CodeReviewId + pullRequestId
    const useReviewId = pr.supportsIterations !== false && Boolean(pr.codeReviewId);
    const discussionArtifactId = useReviewId
      ? `vstfs:///CodeReview/ReviewId/${prProjectId}%2F${pr.codeReviewId}`
      : `vstfs:///CodeReview/CodeReviewId/${prProjectId}%2F${pr.pullRequestId}`;

    return [
      {
        artifactId: `vstfs:///Git/PullRequestId/${prProjectId}%2F${repoId}%2F${pr.pullRequestId}`,
        discussionArtifactId,
      },
    ];
  });

  if (artifactIds.length === 0) return result;

  const url = `/${encodeURIComponent(collection)}/_apis/Contribution/HierarchyQuery/project/${encodeURIComponent(projectId)}?api-version=5.0-preview.1`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contributionIds: [ARTIFACT_STATS_PROVIDER_ID],
      dataProviderContext: {
        properties: { artifactIds },
      },
    }),
  });

  if (!res.ok) throw new Error(`HTTP ${res.status} при получении статистики изменений PR`);

  const data = (await res.json()) as HierarchyQueryResponse;
  const stats = data.dataProviders?.[ARTIFACT_STATS_PROVIDER_ID]?.[ARTIFACT_STATS_KEY] ?? [];

  for (const item of stats) {
    const ref = parsePullRequestArtifactUrl(item.pullRequestArtifactId);
    if (!ref) continue;

    result.set(ref.pullRequestId, {
      lastUpdatedDate: parseTfsJsonDate(item.lastUpdatedDate),
      commentsCount: item.commentsCount ?? 0,
      threadsExist: item.threadsExist ?? false,
      newThreadsCount: item.newThreadsCount ?? null,
    });
  }

  return result;
}

interface WorkItemStepsResponse {
  value?: Array<{
    id: number;
    fields?: {
      'Microsoft.VSTS.TCM.Steps'?: string | null;
    };
  } | null>;
}

export async function fetchWorkItemStepsXml(
  ids: readonly number[],
): Promise<Map<number, string>> {
  const result = new Map<number, string>();
  if (ids.length === 0) return result;

  const data = await fetchWorkItemsBatch<WorkItemStepsResponse>(
    { ids, fields: ['Microsoft.VSTS.TCM.Steps'], errorPolicy: 'omit' },
    'шагов тест-кейсов',
  );
  for (const item of data.value ?? []) {
    if (!item) continue;
    const xml = item.fields?.['Microsoft.VSTS.TCM.Steps'];
    if (xml) {
      result.set(item.id, xml);
    }
  }

  return result;
}

export function buildPullRequestArtifactUri(
  projectId: string,
  repositoryId: string,
  pullRequestId: number,
): string {
  return `vstfs:///Git/PullRequestId/${projectId}%2F${repositoryId}%2F${pullRequestId}`;
}

interface ArtifactUriQueryResponse {
  artifactUrisQueryResult?: Record<string, Array<{ id?: number | string }>>;
}

export async function fetchPrWorkItemIdsBatch(
  collection: string,
  items: readonly PrArtifactRef[],
): Promise<Map<string, number[]>> {
  const result = new Map<string, number[]>();
  if (items.length === 0) return result;

  const artifactUris = items.map((item) =>
    buildPullRequestArtifactUri(item.projectId, item.repositoryId, item.pullRequestId),
  );
  const url = `/${encodeURIComponent(collection)}/_apis/wit/artifacturiquery?api-version=6.0`;
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ artifactUris }),
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} при батч-запросе задач PR`);

  const data = (await res.json()) as ArtifactUriQueryResponse;
  const queryResult = data.artifactUrisQueryResult ?? {};

  for (const uri of artifactUris) {
    const rawItems = queryResult[uri] ?? [];
    const ids = rawItems
      .map((entry) => Number.parseInt(String(entry.id ?? ''), 10))
      .filter((id) => Number.isInteger(id) && id > 0);
    result.set(uri, ids);
  }

  return result;
}

export async function fetchPrWorkItemIds(
  collection: string,
  project: string,
  repository: string,
  pullRequestId: number,
): Promise<number[]> {
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repository)}/pullrequests/${pullRequestId}/workitems?api-version=6.0`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении задач PR #${pullRequestId}`);

  const data = (await res.json()) as { value?: Array<{ id?: string | number }> };
  return (data.value ?? [])
    .map((item) => Number.parseInt(String(item.id ?? ''), 10))
    .filter((id) => Number.isInteger(id) && id > 0);
}

interface WorkItemsRelationsResponse {
  value?: Array<{
    id: number;
    fields?: {
      'System.WorkItemType'?: string;
    };
    relations?: Array<{
      rel?: string;
      url?: string;
    }>;
  } | null>;
}

export function extractWorkItemIdFromUrl(url?: string): number | null {
  if (!url) return null;
  const match = url.match(/\/workitems\/(\d+)(?:[/?#]|$)/i);
  if (!match?.[1]) return null;
  const id = Number.parseInt(match[1], 10);
  return Number.isInteger(id) && id > 0 ? id : null;
}

export function parsePullRequestArtifactUrl(url?: string): PrArtifactRef | null {
  if (!url) return null;
  const decoded = (() => {
    try {
      return decodeURIComponent(url);
    } catch {
      return url;
    }
  })();
  const match = decoded.match(/^vstfs:\/\/\/Git\/PullRequestId\/([^/]+)\/([^/]+)\/(\d+)$/i);
  if (!match?.[1] || !match[2] || !match[3]) return null;
  const pullRequestId = Number.parseInt(match[3], 10);
  if (!Number.isInteger(pullRequestId) || pullRequestId <= 0) return null;
  return {
    projectId: match[1],
    repositoryId: match[2],
    pullRequestId,
  };
}

export async function fetchPullRequestById(
  collection: string,
  project: string,
  repository: string,
  pullRequestId: number,
): Promise<GitPullRequest> {
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/git/repositories/${encodeURIComponent(repository)}/pullrequests/${pullRequestId}?api-version=6.0`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении PR #${pullRequestId}`);
  return (await res.json()) as GitPullRequest;
}

export async function fetchWorkItemsWithRelations(
  ids: readonly number[],
): Promise<Map<number, WorkItemMeta>> {
  const result = new Map<number, WorkItemMeta>();
  if (ids.length === 0) return result;

  // В ADO API 6.0 нельзя сочетать fields и $expand=relations (возвращает 400 ConflictingParametersException)
  const data = await fetchWorkItemsBatch<WorkItemsRelationsResponse>(
    { ids, $expand: 'relations', errorPolicy: 'omit' },
    'связей workitems',
  );
  for (const item of data.value ?? []) {
    if (!item) continue;
    const relations = item.relations ?? [];
    const parentRel = relations.find((r) => r.rel === 'System.LinkTypes.Hierarchy-Reverse');
    const childIds: number[] = [];
    const prRefs: PrArtifactRef[] = [];
    const testCaseIds: number[] = [];

    for (const rel of relations) {
      if (rel.rel === 'System.LinkTypes.Hierarchy-Forward') {
        const childId = extractWorkItemIdFromUrl(rel.url);
        if (childId !== null) childIds.push(childId);
      } else if (rel.rel === 'Microsoft.VSTS.Common.TestedBy-Forward') {
        const tcId = extractWorkItemIdFromUrl(rel.url);
        if (tcId !== null) testCaseIds.push(tcId);
      } else if (rel.rel === 'ArtifactLink') {
        const prRef = parsePullRequestArtifactUrl(rel.url);
        if (prRef) prRefs.push(prRef);
      }
    }

    result.set(item.id, {
      id: item.id,
      type: item.fields?.['System.WorkItemType'] ?? '',
      parentId: extractWorkItemIdFromUrl(parentRel?.url),
      childIds,
      prRefs,
      testCaseIds,
    });
  }

  return result;
}

interface RawTestPlanItem {
  id?: number;
  name?: string;
  state?: string;
}

interface TestPlansResponse {
  value?: RawTestPlanItem[];
}

export async function fetchProjectPlans(
  collection: string,
  project: string,
): Promise<TestPlanSummary[]> {
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/testplan/plans?api-version=6.0-preview.1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении тест-планов проекта ${project}`);

  const data = (await res.json()) as TestPlansResponse;
  const result: TestPlanSummary[] = [];
  for (const item of data.value ?? []) {
    if (typeof item.id !== 'number' || item.id <= 0) continue;
    result.push({
      id: item.id,
      name: item.name ?? '',
      state: item.state ?? '',
    });
  }
  return result;
}

interface RawTestSuiteItem {
  id?: number;
  name?: string;
  suiteType?: string;
  requirementId?: number;
  plan?: {
    id?: number | string;
    name?: string;
  };
  project?: {
    name?: string;
  };
}

interface TestSuitesResponse {
  value?: RawTestSuiteItem[];
}

function mapTestSuiteItem(
  raw: RawTestSuiteItem,
  fallbackProject: string,
  fallbackPlanId = 0,
): TestSuiteInfo | null {
  const id = raw.id;
  if (typeof id !== 'number' || id <= 0) return null;

  const parsedPlanId =
    typeof raw.plan?.id === 'number'
      ? raw.plan.id
      : typeof raw.plan?.id === 'string'
        ? Number.parseInt(raw.plan.id, 10)
        : 0;
  const planId = Number.isInteger(parsedPlanId) && parsedPlanId > 0 ? parsedPlanId : fallbackPlanId;
  if (planId <= 0) return null;

  const requirementId =
    typeof raw.requirementId === 'number' && raw.requirementId > 0 ? raw.requirementId : null;

  return {
    id,
    name: raw.name ?? '',
    planId,
    planName: raw.plan?.name ?? '',
    projectName: raw.project?.name ?? fallbackProject,
    suiteType: raw.suiteType ?? '',
    requirementId,
  };
}

export async function fetchPlanSuites(
  collection: string,
  project: string,
  planId: number,
): Promise<TestSuiteInfo[]> {
  // В ADO Server endpoint /_apis/test/Plans/{id}/suites?api-version=5.0 возвращает все сьюты одним запросом (в отличие от постраничного testplan 6.0-preview.1).
  const url = `/${encodeURIComponent(collection)}/${encodeURIComponent(project)}/_apis/test/Plans/${planId}/suites?api-version=5.0`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении сьютов плана #${planId}`);

  const data = (await res.json()) as TestSuitesResponse;
  const result: TestSuiteInfo[] = [];
  for (const item of data.value ?? []) {
    const mapped = mapTestSuiteItem(item, project, planId);
    if (mapped) result.push(mapped);
  }

  return result;
}

export async function fetchSuitesByTestCaseId(
  collection: string,
  testCaseId: number,
): Promise<TestSuiteInfo[]> {
  // По документации ADO 6.0 (Get Suites By Test Case Id) запрос выполняется на уровне коллекции.
  const url = `/${encodeURIComponent(collection)}/_apis/testplan/suites?testCaseId=${testCaseId}&api-version=6.0-preview.1`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при поиске сьютов для Test Case #${testCaseId}`);

  const data = (await res.json()) as TestSuitesResponse;
  const result: TestSuiteInfo[] = [];
  for (const item of data.value ?? []) {
    const mapped = mapTestSuiteItem(item, '');
    if (mapped) result.push(mapped);
  }
  return result;
}
