import type { FeaturePlugin } from '../../core/feature';
import { isPrPage } from '../../tfs/context';
import {
  type ChecklistBadgeItem,
  type ChecklistRowItem,
  getChecklistBadges,
  getChecklistRows,
} from '../../tfs/dom-adapters';
import type { WorkItemModel } from '../../tfs/types';
import {
  BADGE_AVATAR_CLASS,
  BADGE_AVATARS_CLASS,
  renderChecklistBadges,
} from './card-badges';
import {
  AVATAR_CLASS,
  CHECKLIST_ROW_SELECTOR,
  renderChecklistRows,
} from './checklist-rows';
import { extendRowTooltip } from './row-tooltip';
import { createAssigneeStore } from './state';
import styles from './styles.css';

const SYNC_INTERVAL_MS = 15 * 60 * 1000;
const VISIBILITY_STALE_MS = 5 * 60 * 1000;

function collectKnownTasks(
  rows: readonly ChecklistRowItem[] = getChecklistRows(CHECKLIST_ROW_SELECTOR),
  badges: readonly ChecklistBadgeItem[] = getChecklistBadges(),
): Map<number, WorkItemModel> {
  const map = new Map<number, WorkItemModel>();
  for (const { task } of rows) {
    map.set(task.id(), task);
  }
  for (const { children } of badges) {
    for (const child of children) {
      map.set(child.id(), child);
    }
  }
  return map;
}

function isChecklistDomNode(node: Node): boolean {
  if (!(node instanceof Element)) return false;
  return (
    node.matches('.work-item') ||
    Boolean(node.querySelector('.work-item')) ||
    node.classList.contains('work-item-list-container')
  );
}

const store = createAssigneeStore();
const matchBoard = (url: Location): boolean => !isPrPage(url);

export const boardAvatarsFeature: FeaturePlugin = {
  id: 'board-avatars',
  ownClasses: [AVATAR_CLASS, BADGE_AVATARS_CLASS, BADGE_AVATAR_CLASS],
  styles,
  match: matchBoard,
  hasUrgentMutations: (addedNodes) => addedNodes.some(isChecklistDomNode),
  init({ renderNow }) {
    let lastSyncAt = 0;

    const syncAll = (minAgeMs: number) => {
      if (document.hidden || !matchBoard(window.location)) return;
      const now = Date.now();
      if (now - lastSyncAt < minAgeMs) return;

      const known = collectKnownTasks();
      const ids = [...known.keys()];
      if (ids.length === 0) return;

      lastSyncAt = now;
      void store.syncWithServer(ids, known, renderNow);
    };

    setInterval(() => syncAll(SYNC_INTERVAL_MS), SYNC_INTERVAL_MS);
    document.addEventListener('visibilitychange', () => syncAll(VISIBILITY_STALE_MS));
  },
  render({ scheduleRender, renderNow }) {
    extendRowTooltip(CHECKLIST_ROW_SELECTOR, store);

    const rows = getChecklistRows(CHECKLIST_ROW_SELECTOR);
    const badges = getChecklistBadges();
    const incompleteIds = [
      ...renderChecklistRows(rows, store, scheduleRender),
      ...renderChecklistBadges(badges, store, scheduleRender),
    ];

    if (incompleteIds.length > 0) {
      void store.syncWithServer(incompleteIds, collectKnownTasks(rows, badges), renderNow);
    }
  },
};
