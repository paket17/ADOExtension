import type { FeatureContext, FeaturePlugin } from '../../core/feature';
import { fetchWorkItemStepsXml } from '../../tfs/api';
import { isTestPlansDefinePage } from '../../tfs/context';
import type { TestCaseStep } from '../../tfs/types';
import { parseTestCaseStepsXml } from './steps-parser';
import styles from './styles.css';

const STEPS_LIST_CLASS = 'cc-tc-steps-list';
const ROW_WITH_STEPS_CLASS = 'cc-tc-row-with-steps';
const TITLE_CONTENT_CLASS = 'cc-tc-title-cell-content';
const BATCH_SIZE = 200;
const RETRY_COOLDOWN_MS = 30_000;

const stepsCache = new Map<number, TestCaseStep[]>();
const inFlightIds = new Set<number>();
const failedAt = new Map<number, number>();

function findColumnIndex(
  table: HTMLTableElement,
  headerLabels: readonly string[],
  fallback: string,
): string {
  for (const label of headerLabels) {
    const th = table.querySelector(`thead th[aria-label="${label}"]`);
    const colIndex = th?.getAttribute('data-column-index');
    if (colIndex) return colIndex;
  }
  return fallback;
}

function createStepsListElement(
  testCaseId: number,
  steps: readonly TestCaseStep[],
): HTMLOListElement {
  const list = document.createElement('ol');
  list.className = STEPS_LIST_CLASS;
  list.dataset.ccTcStepsId = String(testCaseId);

  for (const step of steps) {
    const li = document.createElement('li');
    li.className = 'cc-tc-step-item';

    const actionSpan = document.createElement('span');
    actionSpan.textContent = step.action || '—';
    li.appendChild(actionSpan);

    if (step.expected) {
      const sep = document.createTextNode(' → ');
      const expectedSpan = document.createElement('span');
      expectedSpan.className = 'cc-tc-step-expected';
      expectedSpan.textContent = step.expected;
      li.appendChild(sep);
      li.appendChild(expectedSpan);
    }

    list.appendChild(li);
  }

  return list;
}

async function loadMissingSteps(ids: readonly number[], ctx: FeatureContext): Promise<void> {
  for (const id of ids) {
    inFlightIds.add(id);
  }

  let hasNewSteps = false;

  try {
    for (let i = 0; i < ids.length; i += BATCH_SIZE) {
      const chunk = ids.slice(i, i + BATCH_SIZE);
      const xmlById = await fetchWorkItemStepsXml(chunk);

      for (const id of chunk) {
        const xml = xmlById.get(id) ?? '';
        stepsCache.set(id, parseTestCaseStepsXml(xml));
        failedAt.delete(id);
      }
      hasNewSteps = true;
    }
  } catch (err) {
    console.warn('[cc-test-case-steps]', err);
    const now = Date.now();
    for (const id of ids) {
      if (!stepsCache.has(id)) {
        failedAt.set(id, now);
      }
    }
  } finally {
    for (const id of ids) {
      inFlightIds.delete(id);
    }
    if (hasNewSteps) {
      ctx.scheduleRender();
    }
  }
}

export const testCaseStepsFeature: FeaturePlugin = {
  id: 'test-case-steps',
  ownClasses: [STEPS_LIST_CLASS],
  styles,
  match: isTestPlansDefinePage,
  render(ctx) {
    const table = document.querySelector<HTMLTableElement>(
      'table.testplans-hub-author-tab-testcase-table',
    );
    if (!table) return;

    const titleColIndex = findColumnIndex(table, ['Title', 'Название'], '1');
    const idColIndex = findColumnIndex(
      table,
      ['Test Case Id', 'ИД тестового случая', 'ID тестового случая'],
      '4',
    );
    const missingIds: number[] = [];

    for (const row of table.querySelectorAll<HTMLTableRowElement>('tbody tr.bolt-table-row')) {
      const idText = row
        .querySelector(`td[data-column-index="${idColIndex}"] .bolt-list-cell-text`)
        ?.textContent?.trim();
      if (!idText) continue;

      const testCaseId = Number.parseInt(idText, 10);
      if (Number.isNaN(testCaseId)) continue;

      const titleContent = row.querySelector<HTMLElement>(
        `td[data-column-index="${titleColIndex}"] .bolt-table-cell-content`,
      );
      if (!titleContent) continue;

      const cachedSteps = stepsCache.get(testCaseId);
      if (!cachedSteps) {
        const failedTime = failedAt.get(testCaseId);
        const isCooldownActive =
          failedTime !== undefined && Date.now() - failedTime < RETRY_COOLDOWN_MS;
        if (!inFlightIds.has(testCaseId) && !isCooldownActive) {
          missingIds.push(testCaseId);
        }
        continue;
      }

      const existingList = titleContent.querySelector<HTMLElement>(`.${STEPS_LIST_CLASS}`);
      if (existingList) {
        if (existingList.dataset.ccTcStepsId === String(testCaseId)) continue;
        existingList.remove();
      }

      if (cachedSteps.length === 0) {
        row.classList.remove(ROW_WITH_STEPS_CLASS);
        titleContent.classList.remove(TITLE_CONTENT_CLASS);
        continue;
      }

      row.classList.add(ROW_WITH_STEPS_CLASS);
      titleContent.classList.add(TITLE_CONTENT_CLASS);
      titleContent.appendChild(createStepsListElement(testCaseId, cachedSteps));
    }

    if (missingIds.length > 0) {
      void loadMissingSteps(missingIds, ctx);
    }
  },
};
