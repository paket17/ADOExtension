import type { FeaturePlugin } from '../../core/feature';
import { queryClient } from '../../core/query-client';
import { isPrListPage, isPrMineTabActive, isPrPage, parsePrListUrl, parsePrUrl } from '../../tfs/context';
import { hasPrRowsMutation, onLeaveMinePrTab } from '../../tfs/dom-adapters';
import type { PrUrlParams } from '../../tfs/types';
import { getCollectionRepositoriesCached } from '../pr-test-decomposition/test-pr-links';
import { mapWithConcurrency } from '../pr-test-decomposition/utils';
import {
  failedBuildsSignature,
  formatFailedBuildsLabel,
  formatFailedBuildsTooltip,
  getPrFailedBuildsCached,
  hasBlockingFailedBuild,
  prFailedBuildsQueryKey,
  type FailedPrBuild,
} from './build-status';
import styles from './styles.css';

export const BUILD_STATUS_GROUP_CLASS = 'cc-pr-build-badge-group';
export const BUILD_STATUS_BADGE_CLASS = 'cc-pr-build-badge';

const REQUEST_CONCURRENCY = 5;
let syncVersion = 0;
let activeSyncKey: string | null = null;
let latestFailedBuilds = new Map<string, FailedPrBuild[]>();
let lastVisitedPr: PrUrlParams | null = null;

function invalidateLastVisitedPr(): void {
  if (!lastVisitedPr) return;

  const { collection, project, repository, pullRequestId } = lastVisitedPr;
  latestFailedBuilds.delete(prKey(lastVisitedPr));
  lastVisitedPr = null;

  const id = Number.parseInt(pullRequestId, 10);
  if (Number.isInteger(id) && id > 0) {
    // Сбрасываем кеш только для PR, из которого пользователь только что вернулся
    void queryClient.invalidateQueries({
      queryKey: prFailedBuildsQueryKey(collection, project, id),
    });
  }
  void queryClient.invalidateQueries({
    queryKey: ['pr-section', collection, project, repository],
  });
}

interface RowEntry {
  row: HTMLAnchorElement;
  params: PrUrlParams;
}

function prKey(params: PrUrlParams): string {
  return `${params.collection}/${params.project}/${params.repository}/${params.pullRequestId}`.toLowerCase();
}

function collectMinePrRows(): RowEntry[] {
  const entries: RowEntry[] = [];
  for (const row of document.querySelectorAll<HTMLAnchorElement>('a[role="row"][href*="/pullrequest/"]')) {
    const params = parsePrUrl(new URL(row.href, window.location.origin).pathname);
    if (params) entries.push({ row, params });
  }
  return entries;
}

function createFailedBadge(failed: readonly FailedPrBuild[]): HTMLSpanElement {
  const isBlocking = hasBlockingFailedBuild(failed);
  const el = document.createElement('span');
  el.className = `${BUILD_STATUS_BADGE_CLASS}${isBlocking ? '' : ' is-optional'}`;
  el.title = formatFailedBuildsTooltip(failed);

  const icon = document.createElement('span');
  icon.setAttribute('aria-hidden', 'true');
  icon.className = 'fabric-icon ms-Icon--StatusErrorFull';

  const text = document.createElement('span');
  text.textContent = formatFailedBuildsLabel(failed);

  el.append(icon, text);
  return el;
}

function updateRowBadge(row: HTMLAnchorElement, failed: readonly FailedPrBuild[]): void {
  const host = row.querySelector('.bolt-table-two-line-cell-item');
  if (!host) return;

  const existing = host.querySelector<HTMLElement>(`:scope > .${BUILD_STATUS_GROUP_CLASS}`);
  if (failed.length === 0) {
    existing?.remove();
    return;
  }

  const signature = failedBuildsSignature(failed);
  if (existing?.dataset.buildStatusSig === signature) return;

  existing?.remove();

  const group = document.createElement('span');
  group.className = BUILD_STATUS_GROUP_CLASS;
  group.dataset.buildStatusSig = signature;
  group.appendChild(createFailedBadge(failed));

  const testGroup = host.querySelector(':scope > .cc-pr-test-link-group');
  if (testGroup) {
    host.insertBefore(group, testGroup);
  } else {
    host.appendChild(group);
  }
}

function removeBuildBadges(): void {
  syncVersion += 1;
  activeSyncKey = null;
  latestFailedBuilds = new Map();
  for (const el of document.querySelectorAll(`.${BUILD_STATUS_GROUP_CLASS}`)) {
    el.remove();
  }
}

async function syncBuildBadges(): Promise<void> {
  const listParams = parsePrListUrl();
  if (!listParams || !isPrMineTabActive()) {
    removeBuildBadges();
    return;
  }

  const rows = collectMinePrRows();
  if (rows.length === 0) return;

  const currentKeys = rows.map((r) => prKey(r.params));
  const syncKey = `${listParams.collection.toLowerCase()}#${[...currentKeys].sort().join(',')}`;
  const version = syncKey === activeSyncKey ? syncVersion : ++syncVersion;
  if (syncKey !== activeSyncKey) {
    const keySet = new Set(currentKeys);
    for (const key of latestFailedBuilds.keys()) {
      if (!keySet.has(key)) latestFailedBuilds.delete(key);
    }
  }
  activeSyncKey = syncKey;

  const renderRows = () => {
    if (version !== syncVersion) return;
    for (const { row, params } of rows) {
      if (!row.isConnected) continue;
      const failed = latestFailedBuilds.get(prKey(params));
      if (failed !== undefined) {
        updateRowBadge(row, failed);
      }
    }
  };

  renderRows();

  try {
    const repos = await getCollectionRepositoriesCached(listParams.collection);
    if (version !== syncVersion) return;

    const projectIds = new Map<string, string>();
    for (const repo of repos) {
      const name = repo.project?.name?.toLowerCase();
      if (name && repo.project?.id) {
        projectIds.set(name, repo.project.id);
      }
    }

    await mapWithConcurrency(rows, REQUEST_CONCURRENCY, async ({ params }) => {
      const projectId = projectIds.get(params.project.toLowerCase());
      const pullRequestId = Number.parseInt(params.pullRequestId, 10);
      if (!projectId || !Number.isInteger(pullRequestId) || pullRequestId <= 0) return;

      const failed = await getPrFailedBuildsCached(
        params.collection,
        params.project,
        projectId,
        pullRequestId,
      );
      if (version !== syncVersion) return;
      latestFailedBuilds.set(prKey(params), failed);
    });

    renderRows();
  } catch (err) {
    console.warn('[ado-ext:pr-build-status]', err);
  }
}

export const prBuildStatusFeature: FeaturePlugin = {
  id: 'pr-build-status',
  ownClasses: [BUILD_STATUS_GROUP_CLASS, BUILD_STATUS_BADGE_CLASS],
  styles,
  match: (url) => isPrListPage(url) || isPrPage(url),
  hasUrgentMutations: hasPrRowsMutation,
  init() {
    onLeaveMinePrTab(removeBuildBadges);
  },
  render() {
    if (isPrPage()) {
      const pr = parsePrUrl();
      if (pr) lastVisitedPr = pr;
      return;
    }

    invalidateLastVisitedPr();
    void syncBuildBadges();
  },
};
