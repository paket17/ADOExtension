import type { TfsIdentity } from '../../tfs/types';

export interface ReviewerVoteMeta {
  label: string;
  iconClass: string;
}

const REVIEWER_VOTE_META: Record<number, ReviewerVoteMeta> = {
  10: { label: 'Approved', iconClass: 'approved ms-Icon--CompletedSolid' },
  5: { label: 'Approved with suggestions', iconClass: 'approved ms-Icon--CompletedSolid' },
  [-5]: { label: 'Waiting for author', iconClass: 'waiting ms-Icon--AwayStatus' },
  [-10]: { label: 'Rejected', iconClass: 'rejected ms-Icon--StatusErrorFull' },
};

export function stripRefsPrefix(refName?: string): string {
  if (!refName) return '';
  return refName.replace(/^refs\/heads\//i, '');
}

export function getIdentityAvatarUrl(identity?: TfsIdentity): string | undefined {
  return identity?.imageUrl ?? identity?._links?.avatar?.href;
}

export function getReviewerVoteMeta(vote?: number): ReviewerVoteMeta | null {
  if (vote === undefined || vote === 0) return null;
  return REVIEWER_VOTE_META[vote] ?? null;
}

export function formatPrStatUpdates(newThreadsCount?: Record<string, number> | null): string | null {
  if (!newThreadsCount) return null;

  // Ключи newThreadsCount в TFS/ADO: '0' — всего, '2' — комментарии, '5' — пуши, '6' — голоса
  const total = newThreadsCount['0'] ?? 0;
  if (total <= 0) return null;

  const newComments = newThreadsCount['2'] ?? 0;
  const newPushes = newThreadsCount['5'] ?? 0;
  const newVotes = newThreadsCount['6'] ?? 0;
  const otherChanges = Math.max(0, total - newComments - newPushes - newVotes);

  const parts: string[] = [];
  if (newComments > 0) {
    parts.push(`${newComments} new ${newComments === 1 ? 'comment' : 'comments'}`);
  }
  if (newPushes > 0) {
    parts.push(`${newPushes} new ${newPushes === 1 ? 'push' : 'pushes'}`);
  }
  if (newVotes > 0) {
    parts.push(`${newVotes} new ${newVotes === 1 ? 'vote' : 'votes'}`);
  }
  if (otherChanges > 0) {
    parts.push(
      parts.length > 0
        ? `${otherChanges} other ${otherChanges === 1 ? 'change' : 'changes'}`
        : `${otherChanges} ${otherChanges === 1 ? 'change' : 'changes'}`,
    );
  }

  return parts.length > 0 ? parts.join(', ') : null;
}

export function formatRelativeTime(isoDate?: string, nowMs = Date.now()): string {
  if (!isoDate) return '';

  const timestamp = Date.parse(isoDate);
  if (Number.isNaN(timestamp)) return '';

  const diffMinutes = Math.max(0, Math.floor((nowMs - timestamp) / 60_000));
  if (diffMinutes < 1) return 'just now';
  if (diffMinutes < 60) return `${diffMinutes}m ago`;

  const diffHours = Math.floor(diffMinutes / 60);
  if (diffHours < 24) return `${diffHours}h ago`;

  const diffDays = Math.floor(diffHours / 24);
  if (diffDays === 1) return 'Yesterday';
  if (diffDays < 30) return `${diffDays}d ago`;

  return new Date(timestamp).toLocaleDateString();
}

export function loadCollapsedState(storageKey: string): boolean {
  try {
    return window.localStorage.getItem(storageKey) === 'true';
  } catch {
    return false;
  }
}

export function saveCollapsedState(storageKey: string, collapsed: boolean): void {
  try {
    window.localStorage.setItem(storageKey, String(collapsed));
  } catch {
    // Игнорируем ошибки доступа к localStorage (private mode / квота)
  }
}

export async function mapWithConcurrency<T, R>(
  items: readonly T[],
  limit: number,
  mapper: (item: T) => Promise<R>,
): Promise<R[]> {
  const results = new Array<R>(items.length);
  let nextIndex = 0;

  async function worker() {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await mapper(items[current]!);
    }
  }

  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return results;
}
