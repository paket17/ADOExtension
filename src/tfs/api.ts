import { collectionUrl } from './context';
import type {
  GitPullRequest,
  GitRepositoryInfo,
  PrReviewer,
  PrThreadsSummary,
  PrUrlParams,
  TfsIdentity,
} from './types';

interface WorkItemsResponse {
  value?: Array<{
    id: number;
    fields?: {
      'System.AssignedTo'?: TfsIdentity | null;
    };
  } | null>;
}

export async function fetchWorkItemAssignees(
  ids: readonly number[],
): Promise<Map<number, TfsIdentity | null>> {
  const url =
    `${collectionUrl()}/_apis/wit/workitems?ids=${ids.join(',')}` +
    '&fields=System.AssignedTo&errorPolicy=omit&api-version=6.0';

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при запросе workitems`);

  const data = (await res.json()) as WorkItemsResponse;
  const result = new Map<number, TfsIdentity | null>();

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
  const url = `/${collection}/${project}/_apis/git/repositories/${repository}/pullrequests?${params.toString()}`;

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при получении списка PR`);

  const data = (await res.json()) as { value?: GitPullRequest[] };
  return (data.value ?? []).filter((pr) => pr.isDraft !== true);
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

  const url =
    `${collectionUrl()}/_apis/wit/workitems?ids=${ids.join(',')}` +
    '&fields=Microsoft.VSTS.TCM.Steps&errorPolicy=omit&api-version=6.0';

  const res = await fetch(url);
  if (!res.ok) throw new Error(`HTTP ${res.status} при запросе шагов тест-кейсов`);

  const data = (await res.json()) as WorkItemStepsResponse;
  for (const item of data.value ?? []) {
    if (!item) continue;
    const xml = item.fields?.['Microsoft.VSTS.TCM.Steps'];
    if (xml) {
      result.set(item.id, xml);
    }
  }

  return result;
}
