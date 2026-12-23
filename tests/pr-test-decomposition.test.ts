import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatPrStatUpdates,
  formatRelativeTime,
  getIdentityAvatarUrl,
  getReviewerVoteMeta,
  loadCollapsedState,
  saveCollapsedState,
  stripRefsPrefix,
} from '../src/features/pr-test-decomposition/utils';
import {
  fetchAssignedPullRequests,
  fetchPrArtifactStats,
  fetchPrThreadsSummary,
  parseTfsJsonDate,
} from '../src/tfs/api';

describe('pr-test-decomposition/utils', () => {
  it('strips refs/heads/ prefix from branch names', () => {
    expect(stripRefsPrefix('refs/heads/main')).toBe('main');
    expect(stripRefsPrefix('refs/heads/feat/test-cases')).toBe('feat/test-cases');
    expect(stripRefsPrefix('develop')).toBe('develop');
    expect(stripRefsPrefix(undefined)).toBe('');
  });

  it('formats relative time cleanly', () => {
    const now = Date.parse('2026-12-18T12:00:00.000Z');
    expect(formatRelativeTime('2026-12-18T11:59:40.000Z', now)).toBe('just now');
    expect(formatRelativeTime('2026-12-18T11:45:00.000Z', now)).toBe('15m ago');
    expect(formatRelativeTime('2026-12-18T07:00:00.000Z', now)).toBe('5h ago');
    expect(formatRelativeTime('2026-12-17T12:00:00.000Z', now)).toBe('Yesterday');
    expect(formatRelativeTime('2026-12-15T12:00:00.000Z', now)).toBe('3d ago');
    expect(formatRelativeTime('invalid-date', now)).toBe('');
  });

  it('maps reviewer vote to native icon metadata', () => {
    expect(getReviewerVoteMeta(10)).toEqual({
      label: 'Approved',
      iconClass: 'approved ms-Icon--CompletedSolid',
    });
    expect(getReviewerVoteMeta(-5)).toEqual({
      label: 'Waiting for author',
      iconClass: 'waiting ms-Icon--AwayStatus',
    });
    expect(getReviewerVoteMeta(-10)).toEqual({
      label: 'Rejected',
      iconClass: 'rejected ms-Icon--StatusErrorFull',
    });
    expect(getReviewerVoteMeta(0)).toBeNull();
  });

  it('extracts identity avatar url from imageUrl or _links', () => {
    expect(getIdentityAvatarUrl({ imageUrl: 'https://tfs/a.png' })).toBe('https://tfs/a.png');
    expect(getIdentityAvatarUrl({ _links: { avatar: { href: 'https://tfs/b.png' } } })).toBe(
      'https://tfs/b.png',
    );
    expect(getIdentityAvatarUrl(undefined)).toBeUndefined();
  });

  it('formats PR stat updates matching native ADO labels', () => {
    expect(formatPrStatUpdates(undefined)).toBeNull();
    expect(formatPrStatUpdates(null)).toBeNull();
    expect(formatPrStatUpdates({ '0': 0, '2': 0, '5': 0, '6': 0 })).toBeNull();
    expect(formatPrStatUpdates({ '0': 2, '2': 2, '5': 0, '6': 0 })).toBe('2 new comments');
    expect(formatPrStatUpdates({ '0': 1, '2': 1, '5': 0, '6': 0 })).toBe('1 new comment');
    expect(formatPrStatUpdates({ '0': 3, '2': 2, '5': 1, '6': 0 })).toBe(
      '2 new comments, 1 new push',
    );
    expect(formatPrStatUpdates({ '0': 2, '2': 0, '5': 0, '6': 2 })).toBe('2 new votes');
    expect(formatPrStatUpdates({ '0': 3, '2': 1, '5': 0, '6': 0 })).toBe(
      '1 new comment, 2 other changes',
    );
    expect(formatPrStatUpdates({ '0': 1, '2': 0, '5': 0, '6': 0 })).toBe('1 change');
  });

  it('persists and restores collapsed state via localStorage', () => {
    const store = new Map<string, string>();
    vi.stubGlobal('window', {
      localStorage: {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val);
        },
      },
    });

    const key = 'ado-ext:test-collapsed';
    expect(loadCollapsedState(key)).toBe(false);
    saveCollapsedState(key, true);
    expect(loadCollapsedState(key)).toBe(true);
    saveCollapsedState(key, false);
    expect(loadCollapsedState(key)).toBe(false);
    vi.unstubAllGlobals();
  });
});

describe('tfs/api fetchAssignedPullRequests', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('requests active PRs for reviewer and excludes drafts', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        value: [
          { pullRequestId: 101, title: 'Add smoke tests', isDraft: false },
          { pullRequestId: 102, title: 'WIP draft', isDraft: true },
          { pullRequestId: 103, title: 'Update regression suite' },
        ],
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const prs = await fetchAssignedPullRequests(
      'DefaultCollection',
      'Tools',
      'app-repo',
      'user-1',
    );

    expect(fetchMock).toHaveBeenCalledWith(
      '/DefaultCollection/Tools/_apis/git/repositories/app-repo/pullrequests?searchCriteria.status=active&searchCriteria.reviewerId=user-1&api-version=6.0',
    );
    expect(prs.map((p) => p.pullRequestId)).toEqual([101, 103]);
  });

  it('throws on non-OK HTTP response', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: false,
        status: 403,
      }),
    );

    await expect(
      fetchAssignedPullRequests('DefaultCollection', 'Tools', 'app-repo', 'user-1'),
    ).rejects.toThrow('HTTP 403');
  });

  it('summarizes non-deleted text comments and latest thread update date', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue({
        ok: true,
        json: async () => ({
          value: [
            {
              isDeleted: false,
              lastUpdatedDate: '2026-12-18T08:00:00.000Z',
              comments: [
                { isDeleted: false, commentType: 'system' },
                { isDeleted: false, commentType: 'text' },
                { isDeleted: true, commentType: 'text' },
              ],
            },
            {
              isDeleted: false,
              lastUpdatedDate: '2026-12-18T10:30:00.000Z',
              comments: [{ isDeleted: false, commentType: 1 }],
            },
          ],
        }),
      }),
    );

    const summary = await fetchPrThreadsSummary('DefaultCollection', 'Tools', 'app-repo', 101);
    expect(summary).toEqual({
      commentCount: 2,
      lastUpdatedDate: '2026-12-18T10:30:00.000Z',
    });
  });

  it('parses ASP.NET /Date(ms)/ timestamps to ISO strings', () => {
    expect(parseTfsJsonDate('/Date(1797941897237)/')).toBe('2026-12-22T12:18:17.237Z');
    expect(parseTfsJsonDate('2026-12-22T12:18:17.237Z')).toBe('2026-12-22T12:18:17.237Z');
    expect(parseTfsJsonDate(undefined)).toBeUndefined();
  });

  it('fetches PR artifact stats via HierarchyQuery and maps by pullRequestId', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        dataProviders: {
          'ms.vss-code-web.pullrequests-artifact-stats-data-provider': {
            'TFS.VersionControl.PullRequestListArtifactStatsProvider.artifactStats': [
              {
                pullRequestArtifactId:
                  'vstfs:///Git/PullRequestId/proj-1%2Frepo-1%2F76905',
                lastUpdatedDate: '/Date(1797941897237)/',
                commentsCount: 10,
                threadsExist: true,
                newThreadsCount: { '0': 2, '1': 0, '2': 2, '3': 1, '4': 1, '5': 0, '6': 0 },
              },
              {
                pullRequestArtifactId:
                  'vstfs:///Git/PullRequestId/proj-1%2Frepo-1%2F76906',
                lastUpdatedDate: '/Date(1797941897237)/',
                commentsCount: 0,
                threadsExist: false,
                newThreadsCount: null,
              },
            ],
          },
        },
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const stats = await fetchPrArtifactStats('IS-Builder8', 'proj-1', [
      {
        pullRequestId: 76905,
        codeReviewId: 5001,
        supportsIterations: true,
        title: 'PR 1',
        repository: { id: 'repo-1', project: { id: 'proj-1' } },
      },
      {
        pullRequestId: 76906,
        codeReviewId: 5002,
        supportsIterations: false,
        title: 'PR 2',
        repository: { id: 'repo-1', project: { id: 'proj-1' } },
      },
    ]);

    expect(fetchMock).toHaveBeenCalledWith(
      '/IS-Builder8/_apis/Contribution/HierarchyQuery/project/proj-1?api-version=5.0-preview.1',
      expect.objectContaining({
        method: 'POST',
        body: JSON.stringify({
          contributionIds: ['ms.vss-code-web.pullrequests-artifact-stats-data-provider'],
          dataProviderContext: {
            properties: {
              artifactIds: [
                {
                  artifactId: 'vstfs:///Git/PullRequestId/proj-1%2Frepo-1%2F76905',
                  discussionArtifactId: 'vstfs:///CodeReview/ReviewId/proj-1%2F5001',
                },
                {
                  artifactId: 'vstfs:///Git/PullRequestId/proj-1%2Frepo-1%2F76906',
                  discussionArtifactId: 'vstfs:///CodeReview/CodeReviewId/proj-1%2F76906',
                },
              ],
            },
          },
        }),
      }),
    );

    expect(stats.get(76905)).toEqual({
      lastUpdatedDate: '2026-12-22T12:18:17.237Z',
      commentsCount: 10,
      threadsExist: true,
      newThreadsCount: { '0': 2, '1': 0, '2': 2, '3': 1, '4': 1, '5': 0, '6': 0 },
    });
    expect(stats.get(76906)?.newThreadsCount).toBeNull();
  });
});
