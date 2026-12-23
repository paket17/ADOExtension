import { isNonMinePrListTabId, isPrListPage } from './context';
import type {
  JQueryLike,
  KnockoutLike,
  PopupContentModule,
  RichContentTooltipClass,
  WorkItemModel,
} from './types';

function safeRequire<T>(moduleName: string): T | null {
  try {
    return window.require ? window.require<T>(moduleName) : null;
  } catch {
    return null;
  }
}

export function getKnockout(): KnockoutLike | null {
  return safeRequire<KnockoutLike>('knockout');
}

export function getJQuery(): JQueryLike | null {
  if (window.jQuery) return window.jQuery;
  if (window.$) return window.$;
  return safeRequire<JQueryLike>('jquery');
}

export function getRichContentTooltip(): RichContentTooltipClass | null {
  const mod = safeRequire<PopupContentModule>('VSS/Controls/PopupContent');
  return mod?.RichContentTooltip ?? null;
}

export interface ChecklistRowItem {
  row: HTMLElement;
  task: WorkItemModel;
}

export interface ChecklistBadgeItem {
  badge: HTMLElement;
  children: WorkItemModel[];
}

export function getChecklistRows(rowSelector: string): ChecklistRowItem[] {
  const ko = getKnockout();
  if (!ko) return [];

  const rows: ChecklistRowItem[] = [];
  for (const row of document.querySelectorAll<HTMLElement>(rowSelector)) {
    const task = ko.dataFor(row)?.item;
    if (task && task.id() > 0) {
      rows.push({ row, task });
    }
  }
  return rows;
}

export function getChecklistBadges(): ChecklistBadgeItem[] {
  const $ = getJQuery();
  if (!$) return [];

  const results: ChecklistBadgeItem[] = [];
  for (const card of document.querySelectorAll<HTMLElement>('.board-tile')) {
    const children = $(card).data('tfsEnhancements')?.[0]?._item?.children?.();
    if (!children?.length) continue;

    for (const badge of card.querySelectorAll<HTMLElement>('.checklist-badge')) {
      const summary = badge.querySelector('.child-work-items-summary');
      if (!summary) continue;

      const iconType = summary.querySelector('.work-item-type-icon')?.getAttribute('aria-label');
      const matching = iconType
        ? children.filter((c) => (typeof c.type === 'function' ? c.type() : c.type) === iconType)
        : children;

      if (matching.length > 0) {
        results.push({ badge, children: matching });
      }
    }
  }

  return results;
}

const PR_ROW_SELECTOR = 'a[role="row"][href*="/pullrequest/"]';

export function hasPrRowsMutation(addedNodes: readonly Node[]): boolean {
  return addedNodes.some(
    (node) =>
      node instanceof Element &&
      !node.classList.contains('cc-pr-test-decomposition-card') &&
      (node.matches(`${PR_ROW_SELECTOR}, table.repos-pr-list`) ||
        node.querySelector(PR_ROW_SELECTOR) !== null),
  );
}

// Срабатывает в capture-фазе при клике на верхнюю вкладку списка PR, не задевая вложенные вкладки секций
export function onLeaveMinePrTab(callback: () => void): void {
  document.addEventListener(
    'click',
    (event) => {
      if (!isPrListPage()) return;
      const tab = (event.target as Element | null)?.closest('.bolt-tabbar [role="tab"]');
      if (tab && isNonMinePrListTabId(tab.id)) {
        callback();
      }
    },
    true,
  );
}
