import { getKnockout, getRichContentTooltip } from '../../tfs/dom-adapters';
import type { TfsIdentity, WorkItemModel } from '../../tfs/types';
import { assigneeLabel } from './identity';
import type { AssigneeStore } from './state';

export const TOOLTIP_ASSIGNEE_CLASS = 'ado-tooltip-assignee';

let tooltipPatched = false;

function buildTooltipNode(titleText: string, assignee: TfsIdentity): HTMLElement {
  const wrapper = document.createElement('div');
  wrapper.append(titleText);

  const assigneeRow = document.createElement('div');
  assigneeRow.className = TOOLTIP_ASSIGNEE_CLASS;
  assigneeRow.textContent = assigneeLabel(assignee);
  wrapper.append(assigneeRow);

  return wrapper;
}

function resolveTaskFromRow(row: Element | undefined, rowSelector: string): WorkItemModel | undefined {
  if (!row?.matches?.(rowSelector)) return undefined;
  return getKnockout()?.dataFor(row)?.item;
}

export function extendRowTooltip(rowSelector: string, store: AssigneeStore): void {
  if (tooltipPatched) return;

  const Tooltip = getRichContentTooltip();
  if (typeof Tooltip?.prototype._initializeContent !== 'function') return;

  tooltipPatched = true;
  const originalInit = Tooltip.prototype._initializeContent;

  Tooltip.prototype._initializeContent = function (...args: unknown[]) {
    const task = resolveTaskFromRow(this._$dropElement?.[0], rowSelector);
    const assignee = task ? store.currentAssignee(task) : null;

    if (!task || !assignee) {
      return originalInit.apply(this, args);
    }

    const titleText =
      typeof this._options.text === 'string'
        ? this._options.text
        : String(task.fieldValue('System.Title') ?? '');

    this._setContent(buildTooltipNode(titleText, assignee));
  };
}
