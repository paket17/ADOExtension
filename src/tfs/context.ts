import type { PrListUrlParams, PrUrlParams } from './types';

const PR_PATH_REGEX = /^\/([^/]+)\/([^/]+)\/_git\/([^/]+)\/pullrequest\/(\d+)/i;
const PR_LIST_PATH_REGEX = /^\/([^/]+)\/([^/]+)\/_git\/([^/]+)\/pullrequests\/?$/i;
const TEST_PLANS_DEFINE_REGEX = /^\/([^/]+)\/([^/]+)\/_testPlans\/define\/?$/i;
const ADO_PATH_SEGMENT_REGEX =
  /(?:^|\/)_(?:boards|git|testPlans|workitems|build|release|dashboards|backlogs|sprints)(?:\/|$)/i;
const ADO_HOST_REGEX = /^(?:.+\.)?(?:visualstudio\.com|dev\.azure\.com)$/i;

export function isAzureDevOpsPage(
  doc: Pick<Document, 'querySelector'> = document,
  win: Pick<Window, 'dataProviders' | 'location'> = window,
): boolean {
  if (win.dataProviders?.data?.['ms.vss-web.page-data']) return true;
  if (doc.querySelector('meta[name="tfs-navigation"], script[data-vss-web], .vss-web-page')) {
    return true;
  }
  if (ADO_HOST_REGEX.test(win.location.hostname)) return true;
  return ADO_PATH_SEGMENT_REGEX.test(win.location.pathname);
}

export function collectionUrl(pathname = window.location.pathname): string {
  const segment = pathname.split('/')[1] ?? '';
  return `/${segment}`;
}

export function parsePrUrl(pathname = window.location.pathname): PrUrlParams | null {
  const match = pathname.match(PR_PATH_REGEX);
  if (!match) return null;

  const [, collection, project, repository, pullRequestId] = match;
  if (!collection || !project || !repository || !pullRequestId) return null;

  return { collection, project, repository, pullRequestId };
}

export function isPrPage(url: Location = window.location): boolean {
  return parsePrUrl(url.pathname) !== null;
}

export function parsePrListUrl(pathname = window.location.pathname): PrListUrlParams | null {
  const match = pathname.match(PR_LIST_PATH_REGEX);
  if (!match) return null;

  const [, collection, project, repository] = match;
  if (!collection || !project || !repository) return null;

  return { collection, project, repository };
}

export function isPrListPage(url: Location = window.location): boolean {
  return parsePrListUrl(url.pathname) !== null;
}

export function isPrMineTabActive(
  url: Pick<Location, 'search'> = window.location,
  doc: Pick<Document, 'querySelector'> = document,
): boolean {
  const tab = new URLSearchParams(url.search).get('_a')?.toLowerCase();
  if (tab && tab !== 'mine') return false;
  return doc.querySelector('#__bolt-tab-mine[aria-selected="true"]') !== null;
}

const NON_MINE_PR_LIST_TABS = new Set([
  '__bolt-tab-active',
  '__bolt-tab-completed',
  '__bolt-tab-abandoned',
]);

export function isNonMinePrListTabId(tabId: string): boolean {
  return NON_MINE_PR_LIST_TABS.has(tabId);
}

export function isTestPlansDefinePage(url: Location = window.location): boolean {
  return TEST_PLANS_DEFINE_REGEX.test(url.pathname);
}

let cachedUserIdPromise: Promise<string> | null = null;

export function getCurrentUserId(): Promise<string> {
  const fromPage = window.dataProviders?.data?.['ms.vss-web.page-data']?.user?.id;
  if (fromPage) return Promise.resolve(fromPage);

  if (cachedUserIdPromise) return cachedUserIdPromise;

  cachedUserIdPromise = (async () => {
    const res = await fetch(`${collectionUrl()}/_apis/connectionData`);
    if (!res.ok) throw new Error(`HTTP ${res.status} при запросе connectionData`);

    const data = (await res.json()) as { authenticatedUser?: { id?: string } };
    const userId = data.authenticatedUser?.id;
    if (!userId) throw new Error('Не удалось определить id пользователя');

    return userId;
  })().catch((err) => {
    cachedUserIdPromise = null;
    throw err;
  });

  return cachedUserIdPromise;
}
