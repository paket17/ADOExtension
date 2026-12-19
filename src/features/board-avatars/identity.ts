import { collectionUrl } from '../../tfs/context';
import type { TfsIdentity, WorkItemModel } from '../../tfs/types';

export function assigneeFromModel(task: WorkItemModel): TfsIdentity | null {
  try {
    return (task.fieldValue('System.AssignedTo') as TfsIdentity | undefined) ?? null;
  } catch {
    return null;
  }
}

export function avatarUrl(
  assignee: TfsIdentity | string | null | undefined,
  pathname?: string,
): string | null {
  if (!assignee || typeof assignee !== 'object') return null;

  // Предпочитаем endpoint GraphProfile по descriptor, чтобы URL не менялся между ответами API
  if (assignee.descriptor) {
    return `${collectionUrl(pathname)}/_apis/GraphProfile/MemberAvatars/${assignee.descriptor}`;
  }

  return assignee.imageUrl ?? assignee._links?.avatar?.href ?? null;
}

export function assigneeLabel(assignee: TfsIdentity | string | null | undefined): string {
  if (!assignee) return '';
  if (typeof assignee === 'string') return assignee;

  const displayName = assignee.displayName || '';
  const uniqueName = assignee.uniqueName || '';
  const shortLogin = uniqueName.split('\\').pop() || '';

  if (!uniqueName || (shortLogin && displayName.includes(shortLogin))) {
    return displayName;
  }

  return `${displayName} (${uniqueName})`;
}

export function assigneeKey(assignee: TfsIdentity | string): string {
  if (typeof assignee === 'string') return assignee;
  return assignee.uniqueName || assignee.displayName || '';
}
