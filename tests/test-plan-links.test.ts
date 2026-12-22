import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildRequirementSuiteIndex,
  clearTestPlanCaches,
  collectStoryTestCaseIds,
  dedupeAndSortMatchedSuites,
  pickLatestActivePlan,
  resolveMinePrTestCaseSuites,
} from '../src/features/pr-test-decomposition/test-plan-links';
import { prUrlKey, type MinePrContext } from '../src/features/pr-test-decomposition/test-pr-links';
import {
  fetchPlanSuites,
  fetchProjectPlans,
  fetchSuitesByTestCaseId,
} from '../src/tfs/api';
import type { PrUrlParams, TestSuiteInfo, WorkItemMeta } from '../src/tfs/types';

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('pr-test-decomposition/test-plan-links', () => {
  it('picks the latest active plan by highest id', () => {
    expect(
      pickLatestActivePlan([
        { id: 494974, name: 'Old', state: 'Active' },
        { id: 499230, name: 'Общий реестр', state: 'Active' },
        { id: 542512, name: 'RX27.1', state: 'Active' },
        { id: 550000, name: 'Draft', state: 'Inactive' },
      ]),
    ).toEqual({ id: 542512, name: 'RX27.1', state: 'Active' });

    expect(pickLatestActivePlan([{ id: 10, name: 'Only Inactive', state: 'Inactive' }])).toEqual({
      id: 10,
      name: 'Only Inactive',
      state: 'Inactive',
    });
    expect(pickLatestActivePlan([])).toBeNull();
  });

  it('fetches project plans', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          value: [
            { id: 542512, name: 'RX27.1', state: 'Active' },
            { id: 0, name: 'Invalid', state: 'Active' },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const plans = await fetchProjectPlans('IS-Builder8', 'Kotlin');
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/IS-Builder8/Kotlin/_apis/testplan/plans?api-version=6.0-preview.1',
    );
    expect(plans).toEqual([{ id: 542512, name: 'RX27.1', state: 'Active' }]);
  });

  it('collects Test Case IDs from both TestedBy links and Child Test Case work items', () => {
    const metaMap = new Map<number, WorkItemMeta>([
      [100, { id: 100, type: 'User Story', parentId: null, childIds: [101], testCaseIds: [200] }],
      [101, { id: 101, type: 'Task', parentId: 100, childIds: [102, 579530], testCaseIds: [201, 200] }],
      [102, { id: 102, type: 'Bug', parentId: 101, childIds: [], testCaseIds: [202] }],
      [579530, { id: 579530, type: 'Test Case', parentId: 101, childIds: [], testCaseIds: [] }],
    ]);

    expect(collectStoryTestCaseIds(100, metaMap).sort((a, b) => a - b)).toEqual([
      200, 201, 202, 579530,
    ]);
  });

  it('indexes requirementTestSuite by requirementId and ignores staticTestSuite', () => {
    const suites: TestSuiteInfo[] = [
      {
        id: 10,
        name: 'Story suite',
        planId: 500,
        planName: 'RX27.1',
        projectName: 'Kotlin',
        suiteType: 'requirementTestSuite',
        requirementId: 100,
      },
      {
        id: 11,
        name: 'Task suite',
        planId: 500,
        planName: 'RX27.1',
        projectName: 'Kotlin',
        suiteType: 'RequirementTestSuite',
        requirementId: 101,
      },
      {
        id: 12,
        name: 'User Story 100: Ignored static folder',
        planId: 500,
        planName: 'RX27.1',
        projectName: 'Kotlin',
        suiteType: 'staticTestSuite',
        requirementId: null,
      },
    ];

    const index = buildRequirementSuiteIndex('IS-Builder8', suites);
    expect(index.get(100)?.map((s) => s.suiteId)).toEqual([10]);
    expect(index.get(101)?.map((s) => s.suiteId)).toEqual([11]);
    expect(index.size).toBe(2);
  });

  it('deduplicates and sorts matched suites by newest planId then suiteId', () => {
    const sorted = dedupeAndSortMatchedSuites([
      {
        collection: 'IS-Builder8',
        project: 'Kotlin',
        planId: 600,
        planName: 'B',
        suiteId: 2,
        suiteName: 's2',
        sharedWorkItemId: 1,
      },
      {
        collection: 'IS-Builder8',
        project: 'kotlin',
        planId: 500,
        planName: 'A',
        suiteId: 9,
        suiteName: 's9',
        sharedWorkItemId: 1,
      },
      {
        collection: 'IS-Builder8',
        project: 'Kotlin',
        planId: 500,
        planName: 'A',
        suiteId: 9,
        suiteName: 's9',
        sharedWorkItemId: 1,
      },
      {
        collection: 'IS-Builder8',
        project: 'Kotlin',
        planId: 500,
        planName: 'A',
        suiteId: 3,
        suiteName: 's3',
        sharedWorkItemId: 1,
      },
    ]);

    expect(sorted.map((s) => `${s.planId}/${s.suiteId}`)).toEqual(['600/2', '500/3', '500/9']);
  });

  it('fetches all plan suites in a single request via test api 5.0', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          value: [
            {
              id: 1,
              name: 'Suite 1',
              suiteType: 'RequirementTestSuite',
              requirementId: 100,
              plan: { id: '542512', name: 'RX27.1' },
              project: { name: 'Kotlin' },
            },
            {
              id: 2,
              name: 'Suite 2',
              suiteType: 'StaticTestSuite',
              plan: { id: '542512', name: 'RX27.1' },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const suites = await fetchPlanSuites('IS-Builder8', 'Kotlin', 542512);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/IS-Builder8/Kotlin/_apis/test/Plans/542512/suites?api-version=5.0',
    );
    expect(suites).toHaveLength(2);
    expect(suites[0]?.planId).toBe(542512);
    expect(suites[0]?.projectName).toBe('Kotlin');
    expect(suites[1]?.projectName).toBe('Kotlin');
  });

  it('uses collection-level endpoint in fetchSuitesByTestCaseId', async () => {
    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          value: [
            {
              id: 577415,
              name: '574761 : Suite',
              suiteType: 'requirementTestSuite',
              requirementId: 574761,
              plan: { id: 542512, name: 'RX27.1' },
              project: { name: 'Kotlin' },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const suites = await fetchSuitesByTestCaseId('IS-Builder8', 577416);
    expect(String(fetchMock.mock.calls[0]?.[0])).toBe(
      '/IS-Builder8/_apis/testplan/suites?testCaseId=577416&api-version=6.0-preview.1',
    );
    expect(suites).toEqual([
      {
        id: 577415,
        name: '574761 : Suite',
        planId: 542512,
        planName: 'RX27.1',
        projectName: 'Kotlin',
        suiteType: 'requirementTestSuite',
        requirementId: 574761,
      },
    ]);
  });

  it('resolves PR 76921 -> Task 578790 -> Story 578505 -> Child Test Case 579530 -> Suite 579527', async () => {
    clearTestPlanCaches();
    const pr: PrUrlParams = {
      collection: 'IS-Builder8',
      project: 'Kotlin',
      repository: 'Sungero',
      pullRequestId: '76921',
    };
    const context: MinePrContext = {
      prWorkItemPairs: [[prUrlKey(pr), [578790]]],
      metaMap: new Map<number, WorkItemMeta>([
        [578505, { id: 578505, type: 'User Story', parentId: 549206, childIds: [578790] }],
        [578790, { id: 578790, type: 'Task', parentId: 578505, childIds: [579530] }],
        [579530, { id: 579530, type: 'Test Case', parentId: 578790, childIds: [] }],
      ]),
    };

    const fetchMock = vi.fn().mockResolvedValueOnce(
      new Response(
        JSON.stringify({
          value: [
            {
              id: 579527,
              name: 'TEST',
              suiteType: 'staticTestSuite',
              plan: { id: 542512, name: 'RX27.1' },
              project: { name: 'Kotlin' },
            },
          ],
        }),
        { status: 200 },
      ),
    );
    vi.stubGlobal('fetch', fetchMock);

    const map = await resolveMinePrTestCaseSuites('IS-Builder8', ['Kotlin'], [pr], context);
    expect(map.get(prUrlKey(pr))).toEqual([
      {
        collection: 'IS-Builder8',
        project: 'Kotlin',
        planId: 542512,
        planName: 'RX27.1',
        suiteId: 579527,
        suiteName: 'TEST',
        sharedWorkItemId: 578505,
      },
    ]);
  });
});
