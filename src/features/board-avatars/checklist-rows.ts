import type { ChecklistRowItem } from '../../tfs/dom-adapters';
import type { TfsIdentity } from '../../tfs/types';
import { avatarUrl } from './identity';
import type { AssigneeStore } from './state';

export const CHECKLIST_ROW_SELECTOR = '.work-item-list-container .work-item';
export const ROW_TITLE_SELECTOR = '.work-item-title-container';
export const AVATAR_CLASS = 'ado-checklist-avatar';
export const ROW_WITH_AVATAR_CLASS = 'ado-checklist-has-avatar';

function clearRowAvatar(row: HTMLElement): void {
  row.querySelector(`:scope > .${AVATAR_CLASS}`)?.remove();
  row.classList.remove(ROW_WITH_AVATAR_CLASS);
}

function syncRowAvatar(row: HTMLElement, assignee: TfsIdentity | null): void {
  const url = assignee ? avatarUrl(assignee) : null;
  if (!assignee || !url) {
    clearRowAvatar(row);
    return;
  }

  let img = row.querySelector<HTMLImageElement>(`:scope > .${AVATAR_CLASS}`);
  if (!img) {
    img = document.createElement('img');
    img.className = AVATAR_CLASS;
    row.insertBefore(img, row.querySelector(ROW_TITLE_SELECTOR));
    row.classList.add(ROW_WITH_AVATAR_CLASS);
  }

  if (img.getAttribute('src') !== url) {
    img.src = url;
  }

  const label = assignee.displayName || '';
  img.title = label;
  img.alt = label;
}

export function renderChecklistRows(
  rows: readonly ChecklistRowItem[],
  store: AssigneeStore,
  onTaskChanged: () => void,
): number[] {
  const missingAvatarIds: number[] = [];

  for (const { row, task } of rows) {
    store.watchTaskChanges(task, onTaskChanged);
    if (store.needsAvatarSync(task)) {
      missingAvatarIds.push(task.id());
    } else {
      syncRowAvatar(row, store.currentAssignee(task));
    }
  }

  return missingAvatarIds;
}
