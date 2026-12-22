import { fetchWithFallback, queryClient } from '../../core/query-client';
import {
  readStorageCache,
  removeStorageCacheByPrefix,
  writeStorageCache,
} from '../../core/storage-cache';
import {
  fetchPlanSuites,
  fetchProjectPlans,
  fetchSuitesByTestCaseId,
} from '../../tfs/api';
import type {
  PrUrlParams,
  TestPlanSummary,
  TestSuiteInfo,
  WorkItemMeta,
} from '../../tfs/types';
import {
  collectStoryTreeIds,
  loadMinePrContext,
  REQUEST_CONCURRENCY,
  resolveStoryIds,
  type MinePrContext,
} from './test-pr-links';
import { mapWithConcurrency } from './utils';

export interface MatchedTestSuite {
  collection: string;
  project: string;
  planId: number;
  planName: string;
  suiteId: number;
  suiteName: string;
  sharedWorkItemId: number;
}

const PROJECT_PLANS_KEY = 'test-project-plans';
const PLAN_SUITES_KEY = 'test-plan-suites';
const TEST_CASE_SUITES_KEY = 'test-case-suites';
const TEST_PLAN_STORAGE_PREFIX = 'ado-ext:cache:test-plan:';
const TEST_PLANS_STALE_TIME_MS = 15 * 60_000;
const MAX_CHILD_DEPTH = 2;

const TEST_CASE_TYPES = new Set(['test case', 'тест-кейс']);

export function isTestCaseType(type: string): boolean {
  return TEST_CASE_TYPES.has(type.trim().toLowerCase());
}

function isRequirementSuite(suite: TestSuiteInfo): suite is TestSuiteInfo & { requirementId: number } {
  return suite.suiteType.toLowerCase() === 'requirementtestsuite' && suite.requirementId !== null;
}

export function clearTestPlanCaches(): void {
  queryClient.removeQueries({ queryKey: [PROJECT_PLANS_KEY] });
  queryClient.removeQueries({ queryKey: [PLAN_SUITES_KEY] });
  queryClient.removeQueries({ queryKey: [TEST_CASE_SUITES_KEY] });
  removeStorageCacheByPrefix(TEST_PLAN_STORAGE_PREFIX);
}

export function pickLatestActivePlan(
  plans: readonly TestPlanSummary[],
): TestPlanSummary | null {
  if (plans.length === 0) return null;
  const active = plans.filter((plan) => plan.state.trim().toLowerCase() === 'active');
  const pool = active.length > 0 ? active : plans;
  return pool.reduce((latest, plan) => (plan.id > latest.id ? plan : latest));
}

export function collectStoryTestCaseIds(
  storyId: number,
  metaMap: ReadonlyMap<number, WorkItemMeta>,
  maxDepth = MAX_CHILD_DEPTH,
): number[] {
  const result = new Set<number>();

  for (const itemId of collectStoryTreeIds(storyId, metaMap, maxDepth)) {
    const meta = metaMap.get(itemId);
    if (!meta) continue;

    // Тест-кейс может быть привязан как Child (Parent -> Task/Story)
    if (isTestCaseType(meta.type)) {
      result.add(meta.id);
    }

    // Или через стандартную связь Tested By / Tests
    for (const tcId of meta.testCaseIds ?? []) {
      result.add(tcId);
    }
  }

  return Array.from(result);
}

export function buildRequirementSuiteIndex(
  collection: string,
  suites: readonly TestSuiteInfo[],
): Map<number, MatchedTestSuite[]> {
  const index = new Map<number, MatchedTestSuite[]>();

  for (const suite of suites) {
    if (!isRequirementSuite(suite)) continue;

    const list = index.get(suite.requirementId) ?? [];
    list.push({
      collection,
      project: suite.projectName,
      planId: suite.planId,
      planName: suite.planName,
      suiteId: suite.id,
      suiteName: suite.name,
      sharedWorkItemId: suite.requirementId,
    });
    index.set(suite.requirementId, list);
  }

  return index;
}

export function dedupeAndSortMatchedSuites(
  suites: readonly MatchedTestSuite[],
): MatchedTestSuite[] {
  const seen = new Set<string>();
  const unique: MatchedTestSuite[] = [];

  for (const suite of suites) {
    const key = `${suite.project.toLowerCase()}/${suite.planId}/${suite.suiteId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(suite);
  }

  return unique.sort((a, b) => b.planId - a.planId || a.suiteId - b.suiteId);
}

async function getProjectPlansCached(
  collection: string,
  project: string,
): Promise<TestPlanSummary[]> {
  const storageKey = `${TEST_PLAN_STORAGE_PREFIX}plans:${collection.toLowerCase()}:${project.toLowerCase()}`;
  return fetchWithFallback(
    [PROJECT_PLANS_KEY, collection.toLowerCase(), project.toLowerCase()],
    async () => {
      const stored = readStorageCache<TestPlanSummary[]>(storageKey, TEST_PLANS_STALE_TIME_MS);
      if (stored) return stored;
      const fetched = await fetchProjectPlans(collection, project);
      writeStorageCache(storageKey, fetched);
      return fetched;
    },
    TEST_PLANS_STALE_TIME_MS,
    [],
  );
}

async function getLatestPlanSuitesCached(
  collection: string,
  project: string,
): Promise<TestSuiteInfo[]> {
  const plans = await getProjectPlansCached(collection, project);
  const latestPlan = pickLatestActivePlan(plans);
  if (!latestPlan) return [];

  const storageKey = `${TEST_PLAN_STORAGE_PREFIX}req-suites:${collection.toLowerCase()}:${project.toLowerCase()}:${latestPlan.id}`;
  return fetchWithFallback(
    [PLAN_SUITES_KEY, collection.toLowerCase(), project.toLowerCase(), latestPlan.id],
    async () => {
      const stored = readStorageCache<TestSuiteInfo[]>(storageKey, TEST_PLANS_STALE_TIME_MS);
      if (stored) return stored;
      const fetched = await fetchPlanSuites(collection, project, latestPlan.id);
      // Сохраняем только RequirementTestSuite (~40 записей вместо тысяч)
      const requirementSuites = fetched.filter(isRequirementSuite);
      writeStorageCache(storageKey, requirementSuites);
      return requirementSuites;
    },
    TEST_PLANS_STALE_TIME_MS,
    [],
  );
}

export async function prefetchLatestPlanRequirementSuites(
  collection: string,
  projects: readonly string[],
): Promise<TestSuiteInfo[]> {
  if (projects.length === 0) return [];
  const planSuiteLists = await mapWithConcurrency(projects, REQUEST_CONCURRENCY, (project) =>
    getLatestPlanSuitesCached(collection, project),
  );
  return planSuiteLists.flat();
}

async function getSuitesByTestCaseCached(
  collection: string,
  testCaseId: number,
): Promise<TestSuiteInfo[]> {
  const storageKey = `${TEST_PLAN_STORAGE_PREFIX}tc-suites:${collection.toLowerCase()}:${testCaseId}`;
  return fetchWithFallback(
    [TEST_CASE_SUITES_KEY, collection.toLowerCase(), testCaseId],
    async () => {
      const stored = readStorageCache<TestSuiteInfo[]>(storageKey, TEST_PLANS_STALE_TIME_MS);
      if (stored) return stored;
      const fetched = await fetchSuitesByTestCaseId(collection, testCaseId);
      writeStorageCache(storageKey, fetched);
      return fetched;
    },
    TEST_PLANS_STALE_TIME_MS,
    [],
  );
}

export async function resolveMinePrTestCaseSuites(
  collection: string,
  projects: readonly string[],
  minePrs: readonly PrUrlParams[],
  sharedContext?: MinePrContext,
): Promise<Map<string, MatchedTestSuite[]>> {
  const result = new Map<string, MatchedTestSuite[]>();
  if (projects.length === 0 || minePrs.length === 0) return result;

  const { prWorkItemPairs, metaMap: prMetaMap } =
    sharedContext ?? (await loadMinePrContext(minePrs));

  if (prMetaMap.size === 0) return result;

  const allowedProjects = new Set(projects.map((p) => p.trim().toLowerCase()));
  const testCasesByPrKey = new Map<string, Array<{ tcId: number; storyId: number }>>();
  const uniqueTestCaseIds = new Set<number>();

  for (const [key, directIds] of prWorkItemPairs) {
    const storyIds = resolveStoryIds(directIds, prMetaMap);
    const tcPairs: Array<{ tcId: number; storyId: number }> = [];

    for (const storyId of storyIds) {
      for (const tcId of collectStoryTestCaseIds(storyId, prMetaMap)) {
        tcPairs.push({ tcId, storyId });
        uniqueTestCaseIds.add(tcId);
      }
    }

    testCasesByPrKey.set(key, tcPairs);
  }

  if (uniqueTestCaseIds.size === 0) return result;

  const testCaseEntries = await mapWithConcurrency(
    Array.from(uniqueTestCaseIds),
    REQUEST_CONCURRENCY,
    async (tcId) => {
      const suites = await getSuitesByTestCaseCached(collection, tcId);
      return [
        tcId,
        suites.filter((s) => allowedProjects.has(s.projectName.toLowerCase())),
      ] as const;
    },
  );
  const suitesByTestCase = new Map<number, TestSuiteInfo[]>(testCaseEntries);

  for (const [key] of prWorkItemPairs) {
    const matches: MatchedTestSuite[] = [];

    for (const { tcId, storyId } of testCasesByPrKey.get(key) ?? []) {
      for (const suite of suitesByTestCase.get(tcId) ?? []) {
        matches.push({
          collection,
          project: suite.projectName,
          planId: suite.planId,
          planName: suite.planName,
          suiteId: suite.id,
          suiteName: suite.name,
          sharedWorkItemId: storyId,
        });
      }
    }

    result.set(key, dedupeAndSortMatchedSuites(matches));
  }

  return result;
}

export async function resolveMinePrRequirementSuites(
  collection: string,
  projects: readonly string[],
  minePrs: readonly PrUrlParams[],
  sharedContext?: MinePrContext,
  prefetchedSuites?: readonly TestSuiteInfo[],
): Promise<Map<string, MatchedTestSuite[]>> {
  const result = new Map<string, MatchedTestSuite[]>();
  if (projects.length === 0 || minePrs.length === 0) return result;

  const [context, suites] = await Promise.all([
    sharedContext ? Promise.resolve(sharedContext) : loadMinePrContext(minePrs),
    prefetchedSuites
      ? Promise.resolve(prefetchedSuites)
      : prefetchLatestPlanRequirementSuites(collection, projects),
  ]);
  const { prWorkItemPairs, metaMap: prMetaMap } = context;

  if (prMetaMap.size === 0) return result;

  // Сопоставляем requirementId сразу с ID задач в уже загруженных деревьях Story (без доп. batch-запросов)
  const reqIndex = buildRequirementSuiteIndex(collection, suites);

  for (const [key, directIds] of prWorkItemPairs) {
    const storyIds = resolveStoryIds(directIds, prMetaMap);
    const matches: MatchedTestSuite[] = [];

    for (const storyId of storyIds) {
      for (const id of collectStoryTreeIds(storyId, prMetaMap)) {
        for (const suite of reqIndex.get(id) ?? []) {
          matches.push({ ...suite, sharedWorkItemId: storyId });
        }
      }
    }

    result.set(key, dedupeAndSortMatchedSuites(matches));
  }

  return result;
}
