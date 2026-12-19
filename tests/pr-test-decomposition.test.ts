import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  formatRelativeTime,
  getIdentityAvatarUrl,
  getReviewerVoteMeta,
  loadCollapsedState,
  saveCollapsedState,
  stripRefsPrefix,
} from '../src/features/pr-test-decomposition/utils';
import { fetchAssignedPullRequests, fetchPrThreadsSummary } from '../src/tfs/api';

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
    expect(getReviewerVoteMeta(-5)?.label).toBe('Waiting for author');
    expect(getReviewerVoteMeta(0)).toBeNull();
  });

  it('extracts identity avatar url from imageUrl or _links', () => {
    expect(getIdentityAvatarUrl({ imageUrl: 'https://tfs/a.png' })).toBe('https://tfs/a.png');
    expect(getIdentityAvatarUrl({ _links: { avatar: { href: 'https://tfs/b.png' } } })).toBe(
      'https://tfs/b.png',
    );
    expect(getIdentityAvatarUrl(undefined)).toBeUndefined();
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
});
