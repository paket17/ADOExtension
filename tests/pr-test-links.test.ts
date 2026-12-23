import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  clearTestPrCaches,
  collectStoryArtifactPrs,
  loadMetaHierarchy,
  resolveStoryIds,
  sortMatchedTestPrs,
} from '../src/features/pr-test-decomposition/test-pr-links';
import {
  buildPullRequestArtifactUri,
  extractWorkItemIdFromUrl,
  fetchActivePullRequestsInRepo,
  fetchCollectionRepositories,
  fetchPrWorkItemIds,
  fetchPrWorkItemIdsBatch,
  fetchPullRequestById,
  fetchWorkItemsWithRelations,
  parsePullRequestArtifactUrl,
} from '../src/tfs/api';
import type { WorkItemMeta } from '../src/tfs/types';

describe('pr-test-decomposition/test-pr-links', () => {
  it('resolves direct Story, parent Story from Task/Bug, multi-level parents and cycles', () => {
    const metas = new Map<number, WorkItemMeta>([
      [1, { id: 1, type: 'User Story', parentId: 100 }],
      [2, { id: 2, type: 'Task', parentId: 1 }],
      [3, { id: 3, type: 'Subtask', parentId: 2 }],
      [4, { id: 4, type: 'Bug', parentId: null }],
      [5, { id: 5, type: 'Task', parentId: 6 }],
      [6, { id: 6, type: 'Task', parentId: 5 }],
    ]);

    expect(resolveStoryIds([1], metas)).toEqual([1]);
    expect(resolveStoryIds([2], metas)).toEqual([1]);
    expect(resolveStoryIds([3], metas)).toEqual([1]);
    expect(resolveStoryIds([4], metas)).toEqual([4]);
    expect(resolveStoryIds([5], metas)).toEqual([5]);
    expect(resolveStoryIds([999], metas)).toEqual([999]);
  });

  it('sorts active test PRs before completed and newest id first', () => {
    const matches = sortMatchedTestPrs([
      {
        collection: 'DefaultCollection',
        project: 'Tools',
        repository: 'test-decomposition',
        pullRequestId: 10,
        title: 'Old completed',
        status: 'completed',
        isDraft: false,
      },
      {
        collection: 'DefaultCollection',
        project: 'Tools',
        repository: 'test-decomposition',
        pullRequestId: 25,
        title: 'New active',
        status: 'active',
        isDraft: false,
      },
      {
        collection: 'DefaultCollection',
        project: 'Tools',
        repository: 'test-decomposition',
        pullRequestId: 30,
        title: 'Newest completed',
        status: 'completed',
        isDraft: false,
      },
    ]);

    expect(matches.map((m) => m.pullRequestId)).toEqual([25, 30, 10]);
  });

  it('collects matching test PR artifact links from story and child work items', () => {
    const metas = new Map<number, WorkItemMeta>([
      [
        100,
        {
          id: 100,
          type: 'User Story',
          parentId: null,
          childIds: [101, 102],
          prRefs: [
            { projectId: 'proj-1', repositoryId: 'repo-test', pullRequestId: 10 },
            { projectId: 'proj-1', repositoryId: 'repo-other', pullRequestId: 99 },
          ],
        },
      ],
      [
        101,
        {
          id: 101,
          type: 'Task',
          parentId: 100,
          childIds: [],
          prRefs: [
            { projectId: 'proj-1', repositoryId: 'REPO-TEST', pullRequestId: 20 },
            { projectId: 'proj-1', repositoryId: 'repo-test', pullRequestId: 10 },
          ],
        },
      ],
      [
        102,
        {
          id: 102,
          type: 'Bug',
          parentId: 100,
          childIds: [],
          prRefs: [],
        },
      ],
    ]);

    const targets = new Map([['repo-test', { project: 'Tools', repository: 'test-decomposition' }]]);
    const found = collectStoryArtifactPrs(100, metas, targets);
    expect(found).toEqual([
      { repo: { project: 'Tools', repository: 'test-decomposition' }, pullRequestId: 10, sharedWorkItemId: 100 },
      { repo: { project: 'Tools', repository: 'test-decomposition' }, pullRequestId: 20, sharedWorkItemId: 100 },
    ]);
  });
});

describe('tfs/api test link helpers', () => {
  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('extracts work item id from relation URL', () => {
    expect(extractWorkItemIdFromUrl('https://tfs/DefaultCollection/_apis/wit/workItems/12345')).toBe(
      12345,
    );
    expect(extractWorkItemIdFromUrl('https://tfs/DefaultCollection/_apis/wit/workitems/42?x=1')).toBe(
      42,
    );
    expect(extractWorkItemIdFromUrl(undefined)).toBeNull();
  });

  it('fetches PR work item ids and parses strings to numbers', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [{ id: '101' }, { id: 202 }, { id: 'bad' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const ids = await fetchPrWorkItemIds('DefaultCollection', 'Tools', 'tests', 55);
    expect(fetchMock).toHaveBeenCalledWith(
      '/DefaultCollection/Tools/_apis/git/repositories/tests/pullrequests/55/workitems?api-version=6.0',
    );
    expect(ids).toEqual([101, 202]);
  });

  it('parses PR artifact URLs with encoded or plain slashes', () => {
    expect(
      parsePullRequestArtifactUrl('vstfs:///Git/PullRequestId/proj-id%2Frepo-id%2F76801'),
    ).toEqual({
      projectId: 'proj-id',
      repositoryId: 'repo-id',
      pullRequestId: 76801,
    });
    expect(parsePullRequestArtifactUrl('vstfs:///Git/PullRequestId/p/r/42')).toEqual({
      projectId: 'p',
      repositoryId: 'r',
      pullRequestId: 42,
    });
    expect(parsePullRequestArtifactUrl('vstfs:///Git/Commit/p/r/abc')).toBeNull();
  });

  it('fetches single pull request by id', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ pullRequestId: 76801, title: 'Tests', status: 'active' }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const pr = await fetchPullRequestById('DefaultCollection', 'Tools', 'test-decomposition', 76801);
    expect(fetchMock).toHaveBeenCalledWith(
      '/DefaultCollection/Tools/_apis/git/repositories/test-decomposition/pullrequests/76801?api-version=6.0',
    );
    expect(pr.pullRequestId).toBe(76801);
  });

  it('fetches work item relations with errorPolicy=omit and reads Hierarchy-Reverse, Hierarchy-Forward and ArtifactLink', async () => {
    vi.stubGlobal('window', {
      location: { pathname: '/DefaultCollection/Core/_git/app/pullrequests' },
    });
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [
          {
            id: 10,
            fields: { 'System.WorkItemType': 'Task' },
            relations: [
              {
                rel: 'System.LinkTypes.Hierarchy-Reverse',
                url: 'https://tfs/DefaultCollection/_apis/wit/workItems/500',
              },
              {
                rel: 'System.LinkTypes.Hierarchy-Forward',
                url: 'https://tfs/DefaultCollection/_apis/wit/workItems/600',
              },
              {
                rel: 'Microsoft.VSTS.Common.TestedBy-Forward',
                url: 'https://tfs/DefaultCollection/_apis/wit/workItems/700',
              },
              {
                rel: 'ArtifactLink',
                url: 'vstfs:///Git/PullRequestId/p1%2Fr1%2F77',
              },
            ],
          },
          null,
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const metas = await fetchWorkItemsWithRelations([10, 11]);
    expect(fetchMock).toHaveBeenCalledWith(
      '/DefaultCollection/_apis/wit/workitemsbatch?api-version=6.0',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ ids: [10, 11], $expand: 'relations', errorPolicy: 'omit' }),
      },
    );
    expect(metas.get(10)).toEqual({
      id: 10,
      type: 'Task',
      parentId: 500,
      childIds: [600],
      prRefs: [{ projectId: 'p1', repositoryId: 'r1', pullRequestId: 77 }],
      testCaseIds: [700],
    });
    expect(metas.has(11)).toBe(false);
  });

  it('fetches PR work item ids in batch via artifacturiquery', async () => {
    const uri1 = buildPullRequestArtifactUri('proj-1', 'repo-1', 10);
    const uri2 = buildPullRequestArtifactUri('proj-1', 'repo-1', 20);
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        artifactUrisQueryResult: {
          [uri1]: [{ id: 101 }, { id: '102' }],
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const map = await fetchPrWorkItemIdsBatch('IS-Builder8', [
      { projectId: 'proj-1', repositoryId: 'repo-1', pullRequestId: 10 },
      { projectId: 'proj-1', repositoryId: 'repo-1', pullRequestId: 20 },
    ]);
    expect(fetchMock).toHaveBeenCalledWith(
      '/IS-Builder8/_apis/wit/artifacturiquery?api-version=6.0',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ artifactUris: [uri1, uri2] }),
      },
    );
    expect(map.get(uri1)).toEqual([101, 102]);
    expect(map.get(uri2)).toEqual([]);
  });

  it('fetches active pull requests for a repository', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ value: [{ pullRequestId: 76801, title: 'Active PR', status: 'active' }] }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const prs = await fetchActivePullRequestsInRepo('IS-Builder8', 'Tools', 'test-decomposition');
    expect(fetchMock).toHaveBeenCalledWith(
      '/IS-Builder8/Tools/_apis/git/repositories/test-decomposition/pullrequests?searchCriteria.status=active&api-version=6.0',
    );
    expect(prs).toHaveLength(1);
  });

  it('strips extra fields from collection repositories response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [
          {
            id: 'r1',
            name: 'Sungero',
            remoteUrl: 'https://should-be-dropped',
            size: 123456,
            project: { id: 'p1', name: 'Kotlin', url: 'https://drop-me' },
          },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const repos = await fetchCollectionRepositories('IS-Builder8');
    expect(repos).toEqual([{ id: 'r1', name: 'Sungero', project: { id: 'p1', name: 'Kotlin' } }]);
  });

  it('loads child Test Case of a Task that was already visited when walking up to Story', async () => {
    clearTestPrCaches();
    vi.stubGlobal('window', {
      location: { pathname: '/IS-Builder8/Kotlin/_git/Sungero/pullrequests' },
    });

    const items = new Map<number, Record<string, unknown>>([
      [
        578790,
        {
          id: 578790,
          fields: { 'System.WorkItemType': 'Task' },
          relations: [
            { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://tfs/IS-Builder8/_apis/wit/workItems/578505' },
            { rel: 'System.LinkTypes.Hierarchy-Forward', url: 'https://tfs/IS-Builder8/_apis/wit/workItems/579530' },
          ],
        },
      ],
      [
        578505,
        {
          id: 578505,
          fields: { 'System.WorkItemType': 'User Story' },
          relations: [
            { rel: 'System.LinkTypes.Hierarchy-Forward', url: 'https://tfs/IS-Builder8/_apis/wit/workItems/578790' },
          ],
        },
      ],
      [
        579530,
        {
          id: 579530,
          fields: { 'System.WorkItemType': 'Test Case' },
          relations: [
            { rel: 'System.LinkTypes.Hierarchy-Reverse', url: 'https://tfs/IS-Builder8/_apis/wit/workItems/578790' },
          ],
        },
      ],
    ]);

    const fetchMock = vi.fn().mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body ?? '{}')) as { ids?: number[] };
      const ids = body.ids ?? [];
      return {
        ok: true,
        json: async () => ({
          value: ids.map((id) => items.get(id) ?? null),
        }),
      };
    });
    vi.stubGlobal('fetch', fetchMock);

    const metaMap = await loadMetaHierarchy([578790]);
    expect(metaMap.get(579530)?.type).toBe('Test Case');
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });
});
