import { parsePrUrl } from '../../tfs/context';
import type { PrUrlParams } from '../../tfs/types';
import type { RepoRef } from './settings';
import {
  dedupeAndSortMatchedSuites,
  prefetchLatestPlanRequirementSuites,
  resolveMinePrRequirementSuites,
  resolveMinePrTestCaseSuites,
  type MatchedTestSuite,
} from './test-plan-links';
import {
  getCollectionRepositoriesCached,
  loadMinePrContext,
  prUrlKey,
  resolveMinePrTestBadges,
  type MatchedTestPr,
} from './test-pr-links';

export const TEST_LINK_GROUP_CLASS = 'cc-pr-test-link-group';
export const TEST_LINK_BADGE_CLASS = 'cc-pr-test-link-badge';

const MAX_VISIBLE_BADGES = 2;
let syncVersion = 0;
let activeSyncKey: string | null = null;
let latestPrBadges = new Map<string, MatchedTestPr[]>();
let latestTestCaseSuites = new Map<string, MatchedTestSuite[]>();
let latestRequirementSuites = new Map<string, MatchedTestSuite[]>();

function buildPrHref(pr: MatchedTestPr): string {
  return `/${encodeURIComponent(pr.collection)}/${encodeURIComponent(pr.project)}/_git/${encodeURIComponent(pr.repository)}/pullrequest/${pr.pullRequestId}`;
}

function buildSuiteHref(suite: MatchedTestSuite): string {
  return `/${encodeURIComponent(suite.collection)}/${encodeURIComponent(suite.project)}/_testPlans/define?planId=${suite.planId}&suiteId=${suite.suiteId}`;
}

function buildBadgeTitle(pr: MatchedTestPr): string {
  const statusLabel = pr.isDraft ? 'draft' : pr.status;
  const storyPart = pr.sharedWorkItemId ? `, #${pr.sharedWorkItemId}` : '';
  return `Тесты: ${pr.repository} !${pr.pullRequestId} «${pr.title}» (${statusLabel}${storyPart})`;
}

function buildSuiteBadgeTitle(suite: MatchedTestSuite): string {
  const planLabel = suite.planName || `TP #${suite.planId}`;
  return `Test Plan ${planLabel} → ${suite.suiteName} (suite #${suite.suiteId}, Story #${suite.sharedWorkItemId})`;
}

function openBadgeUrl(event: MouseEvent, href: string): void {
  event.preventDefault();
  event.stopPropagation();

  if (event.ctrlKey || event.metaKey || event.button === 1) {
    window.open(href, '_blank', 'noopener');
    return;
  }

  window.location.href = href;
}

function createTestBadge(pr: MatchedTestPr): HTMLButtonElement {
  const href = buildPrHref(pr);
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = `${TEST_LINK_BADGE_CLASS} is-${pr.status}${pr.isDraft ? ' is-draft' : ''}`;
  badge.title = buildBadgeTitle(pr);

  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.className = `fabric-icon ${
    pr.status === 'completed' ? 'ms-Icon--Completed' : 'ms-Icon--TestBeaker'
  }`;

  const text = document.createElement('span');
  text.textContent = `!${pr.pullRequestId}`;

  badge.append(icon, text);
  badge.addEventListener('click', (e) => openBadgeUrl(e, href));
  badge.addEventListener('auxclick', (e) => {
    if (e.button === 1) openBadgeUrl(e, href);
  });

  return badge;
}

function createSuiteBadge(suite: MatchedTestSuite): HTMLButtonElement {
  const href = buildSuiteHref(suite);
  const badge = document.createElement('button');
  badge.type = 'button';
  badge.className = `${TEST_LINK_BADGE_CLASS} is-plan`;
  badge.title = buildSuiteBadgeTitle(suite);

  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.className = 'fabric-icon ms-Icon--TestPlan';

  const text = document.createElement('span');
  text.textContent = suite.planName || `TP #${suite.planId}`;

  badge.append(icon, text);
  badge.addEventListener('click', (e) => openBadgeUrl(e, href));
  badge.addEventListener('auxclick', (e) => {
    if (e.button === 1) openBadgeUrl(e, href);
  });

  return badge;
}

function appendMoreBadge(group: HTMLElement, hiddenCount: number, tooltip: string): void {
  const more = document.createElement('span');
  more.className = `${TEST_LINK_BADGE_CLASS} is-more`;
  more.textContent = `+${hiddenCount}`;
  more.title = tooltip;
  more.addEventListener('click', (e) => {
    e.preventDefault();
    e.stopPropagation();
  });
  group.appendChild(more);
}

function updateRowBadges(
  row: HTMLAnchorElement,
  prMatches: readonly MatchedTestPr[],
  suiteMatches: readonly MatchedTestSuite[],
): void {
  const host = row.querySelector('.bolt-table-two-line-cell-item');
  if (!host) return;

  const existing = host.querySelector<HTMLElement>(`:scope > .${TEST_LINK_GROUP_CLASS}`);
  if (prMatches.length === 0 && suiteMatches.length === 0) {
    existing?.remove();
    return;
  }

  const signature = [
    ...prMatches.map(
      (m) =>
        `pr:${m.project}/${m.repository}#${m.pullRequestId}:${m.status}:${m.isDraft}:${m.sharedWorkItemId ?? ''}:${m.title}`,
    ),
    ...suiteMatches.map(
      (s) =>
        `tp:${s.project}/${s.planId}/${s.suiteId}:${s.planName}:${s.suiteName}:${s.sharedWorkItemId}`,
    ),
  ].join('|');

  if (existing?.dataset.testLinksSig === signature) return;

  existing?.remove();

  const group = document.createElement('span');
  group.className = TEST_LINK_GROUP_CLASS;
  group.dataset.testLinksSig = signature;

  const visiblePrs = prMatches.slice(0, MAX_VISIBLE_BADGES);
  for (const pr of visiblePrs) {
    group.appendChild(createTestBadge(pr));
  }
  if (prMatches.length > visiblePrs.length) {
    appendMoreBadge(group, prMatches.length - visiblePrs.length, prMatches.map(buildBadgeTitle).join('\n'));
  }

  const visibleSuites = suiteMatches.slice(0, MAX_VISIBLE_BADGES);
  for (const suite of visibleSuites) {
    group.appendChild(createSuiteBadge(suite));
  }
  if (suiteMatches.length > visibleSuites.length) {
    appendMoreBadge(
      group,
      suiteMatches.length - visibleSuites.length,
      suiteMatches.map(buildSuiteBadgeTitle).join('\n'),
    );
  }

  host.appendChild(group);
}

export function removeTestLinkBadges(): void {
  syncVersion += 1;
  activeSyncKey = null;
  latestPrBadges = new Map();
  latestTestCaseSuites = new Map();
  latestRequirementSuites = new Map();
  for (const el of document.querySelectorAll(`.${TEST_LINK_GROUP_CLASS}`)) {
    el.remove();
  }
}

interface RowEntry {
  row: HTMLAnchorElement;
  params: PrUrlParams;
}

function collectMinePrRows(): RowEntry[] {
  const entries: RowEntry[] = [];
  for (const row of document.querySelectorAll<HTMLAnchorElement>('a[role="row"][href*="/pullrequest/"]')) {
    const params = parsePrUrl(new URL(row.href, window.location.origin).pathname);
    if (params) {
      entries.push({ row, params });
    }
  }
  return entries;
}

export async function syncTestLinkBadges(
  collection: string,
  testRepos: readonly RepoRef[],
  testPlanProjects: readonly string[] = [],
): Promise<void> {
  if (testRepos.length === 0 && testPlanProjects.length === 0) {
    removeTestLinkBadges();
    return;
  }

  const rows = collectMinePrRows();
  if (rows.length === 0) return;

  const minePrs = rows.map((item) => item.params);
  const configKey = [
    collection.toLowerCase(),
    ...testRepos.map((r) => `r:${r.project}/${r.repository}`.toLowerCase()).sort(),
    ...testPlanProjects.map((p) => `p:${p.trim().toLowerCase()}`).sort(),
  ].join('|');
  const syncKey = `${configKey}#${minePrs.map(prUrlKey).sort().join(',')}`;

  const version = syncKey === activeSyncKey ? syncVersion : ++syncVersion;
  if (syncKey !== activeSyncKey) {
    latestPrBadges = new Map();
    latestTestCaseSuites = new Map();
    latestRequirementSuites = new Map();
  }
  activeSyncKey = syncKey;

  const renderRows = () => {
    if (version !== syncVersion) return;
    for (const { row, params } of rows) {
      if (!row.isConnected) continue;
      const key = prUrlKey(params);
      const suites = dedupeAndSortMatchedSuites([
        ...(latestTestCaseSuites.get(key) ?? []),
        ...(latestRequirementSuites.get(key) ?? []),
      ]);
      updateRowBadges(row, latestPrBadges.get(key) ?? [], suites);
    }
  };

  try {
    // Независимые от списка PR данные (репозитории, планы и сьюты) прогреваем сразу параллельно с loadMinePrContext
    const reposPrefetch =
      testRepos.length > 0 ? getCollectionRepositoriesCached(collection).catch(() => []) : null;
    const suitesPrefetch =
      testPlanProjects.length > 0
        ? prefetchLatestPlanRequirementSuites(collection, testPlanProjects).catch(() => [])
        : null;

    const sharedContext = await loadMinePrContext(minePrs);
    if (version !== syncVersion) return;

    const prTask =
      testRepos.length > 0
        ? (reposPrefetch ?? Promise.resolve([]))
            .then((repos) =>
              resolveMinePrTestBadges(collection, testRepos, minePrs, sharedContext, repos),
            )
            .then((map) => {
              if (version !== syncVersion) return;
              latestPrBadges = map;
              renderRows();
            })
            .catch((err) => {
              console.warn('[ado-ext:pr-test-links]', err);
            })
        : Promise.resolve();

    const tcSuitesTask =
      testPlanProjects.length > 0
        ? resolveMinePrTestCaseSuites(collection, testPlanProjects, minePrs, sharedContext)
            .then((map) => {
              if (version !== syncVersion) return;
              latestTestCaseSuites = map;
              renderRows();
            })
            .catch((err) => {
              console.warn('[ado-ext:pr-test-plans]', err);
            })
        : Promise.resolve();

    const reqSuitesTask =
      testPlanProjects.length > 0
        ? (suitesPrefetch ?? Promise.resolve([]))
            .then((suites) =>
              resolveMinePrRequirementSuites(
                collection,
                testPlanProjects,
                minePrs,
                sharedContext,
                suites,
              ),
            )
            .then((map) => {
              if (version !== syncVersion) return;
              latestRequirementSuites = map;
              renderRows();
            })
            .catch((err) => {
              console.warn('[ado-ext:pr-test-plans]', err);
            })
        : Promise.resolve();

    await Promise.all([prTask, tcSuitesTask, reqSuitesTask]);
  } catch (err) {
    console.warn('[ado-ext:pr-test-links]', err);
  }
}
