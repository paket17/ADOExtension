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
