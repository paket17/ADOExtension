import type { ChecklistBadgeItem } from '../../tfs/dom-adapters';
import type { TfsIdentity } from '../../tfs/types';
import { assigneeKey, assigneeLabel, avatarUrl } from './identity';
import type { AssigneeStore } from './state';

export const BADGE_AVATARS_CLASS = 'ado-badge-avatars';
export const BADGE_AVATAR_CLASS = 'ado-badge-avatar';

function showBadgeAvatars(badge: HTMLElement, assignees: readonly TfsIdentity[]): void {
  let container = badge.querySelector<HTMLSpanElement>(`:scope > .${BADGE_AVATARS_CLASS}`);
  if (!assignees.length) {
    container?.remove();
    return;
  }

  if (!container) {
    container = document.createElement('span');
    container.className = BADGE_AVATARS_CLASS;
    badge.appendChild(container);
  }

  const urls = assignees.map((a) => avatarUrl(a)).filter((u): u is string => Boolean(u));
  const currentUrls = Array.from(container.children).map((img) => img.getAttribute('src'));
  if (urls.length === currentUrls.length && urls.every((u, i) => u === currentUrls[i])) {
    return;
  }

  container.replaceChildren();
  for (const assignee of assignees) {
    const url = avatarUrl(assignee);
    if (!url) continue;

    const img = document.createElement('img');
    img.className = BADGE_AVATAR_CLASS;
    img.src = url;
    img.title = assigneeLabel(assignee);
    img.alt = assignee.displayName || '';
    container.appendChild(img);
  }
}

export function renderChecklistBadges(
  badges: readonly ChecklistBadgeItem[],
  store: AssigneeStore,
  onTaskChanged: () => void,
): number[] {
  const incompleteIds: number[] = [];

  for (const { badge, children } of badges) {
    const uniqueAssignees: TfsIdentity[] = [];
    const seen = new Set<string>();

    for (const task of children) {
      store.watchTaskChanges(task, onTaskChanged);
      const assignee = store.currentAssignee(task);
      if (store.needsAvatarSync(task)) {
        incompleteIds.push(task.id());
      } else if (assignee && avatarUrl(assignee)) {
        const key = assigneeKey(assignee);
        if (!seen.has(key)) {
          seen.add(key);
          uniqueAssignees.push(assignee);
        }
      }
    }

    showBadgeAvatars(badge, uniqueAssignees);
  }

  return incompleteIds;
}
