import { parsePrUrl } from '../../tfs/context';
import type { PrUrlParams } from '../../tfs/types';
import type { RepoRef } from './settings';
import {
  prUrlKey,
  resolveMinePrTestBadges,
  type MatchedTestPr,
} from './test-pr-links';

export const TEST_LINK_GROUP_CLASS = 'cc-pr-test-link-group';
export const TEST_LINK_BADGE_CLASS = 'cc-pr-test-link-badge';

const MAX_VISIBLE_BADGES = 2;
let syncVersion = 0;
let activeSyncKey: string | null = null;

function buildPrHref(pr: MatchedTestPr): string {
  return `/${encodeURIComponent(pr.collection)}/${encodeURIComponent(pr.project)}/_git/${encodeURIComponent(pr.repository)}/pullrequest/${pr.pullRequestId}`;
}

function buildBadgeTitle(pr: MatchedTestPr): string {
  const statusLabel = pr.isDraft ? 'draft' : pr.status;
  const storyPart = pr.sharedWorkItemId ? `, #${pr.sharedWorkItemId}` : '';
  return `Тесты: ${pr.repository} !${pr.pullRequestId} «${pr.title}» (${statusLabel}${storyPart})`;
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

function updateRowBadges(row: HTMLAnchorElement, matches: readonly MatchedTestPr[]): void {
  const host = row.querySelector('.bolt-table-two-line-cell-item');
  if (!host) return;

  const existing = host.querySelector<HTMLElement>(`:scope > .${TEST_LINK_GROUP_CLASS}`);
  if (matches.length === 0) {
    existing?.remove();
    return;
  }

  const signature = matches
    .map(
      (m) =>
        `${m.project}/${m.repository}#${m.pullRequestId}:${m.status}:${m.isDraft}:${m.sharedWorkItemId ?? ''}:${m.title}`,
    )
    .join('|');

  if (existing?.dataset.testLinksSig === signature) return;

  existing?.remove();

  const group = document.createElement('span');
  group.className = TEST_LINK_GROUP_CLASS;
  group.dataset.testLinksSig = signature;

  const visible = matches.slice(0, MAX_VISIBLE_BADGES);
  for (const pr of visible) {
    group.appendChild(createTestBadge(pr));
  }

  const hiddenCount = matches.length - visible.length;
  if (hiddenCount > 0) {
    const more = document.createElement('span');
    more.className = `${TEST_LINK_BADGE_CLASS} is-more`;
    more.textContent = `+${hiddenCount}`;
    more.title = matches.map(buildBadgeTitle).join('\n');
    more.addEventListener('click', (e) => {
      e.preventDefault();
      e.stopPropagation();
    });
    group.appendChild(more);
  }

  host.appendChild(group);
}

export function removeTestLinkBadges(): void {
  syncVersion += 1;
  activeSyncKey = null;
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
): Promise<void> {
  if (testRepos.length === 0) {
    removeTestLinkBadges();
    return;
  }

  const rows = collectMinePrRows();
  if (rows.length === 0) return;

  const configKey = [
    collection.toLowerCase(),
    ...testRepos.map((r) => `${r.project}/${r.repository}`.toLowerCase()).sort(),
  ].join('|');

  const version = configKey === activeSyncKey ? syncVersion : ++syncVersion;
  activeSyncKey = configKey;

  try {
    const badgesByPr = await resolveMinePrTestBadges(
      collection,
      testRepos,
      rows.map((item) => item.params),
    );

    if (version !== syncVersion) return;

    for (const { row, params } of rows) {
      if (!row.isConnected) continue;
      updateRowBadges(row, badgesByPr.get(prUrlKey(params)) ?? []);
    }
  } catch (err) {
    console.warn('[ado-ext:pr-test-links]', err);
  }
}
