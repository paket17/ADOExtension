import { describe, expect, it } from 'vitest';
import {
  collectionUrl,
  isAzureDevOpsPage,
  isNonMinePrListTabId,
  isPrMineTabActive,
  isTestPlansDefinePage,
  parsePrListUrl,
  parsePrUrl,
} from '../src/tfs/context';

describe('tfs/context', () => {
  it('extracts collectionUrl from pathname', () => {
    expect(collectionUrl('/DefaultCollection/MyProject/_boards')).toBe('/DefaultCollection');
    expect(collectionUrl('/')).toBe('/');
  });

  it('parses Pull Request URL parameters', () => {
    expect(parsePrUrl('/DefaultCollection/Core/_git/my-repo/pullrequest/12345')).toEqual({
      collection: 'DefaultCollection',
      project: 'Core',
      repository: 'my-repo',
      pullRequestId: '12345',
    });
  });

  it('returns null for non-PR URLs', () => {
    expect(parsePrUrl('/DefaultCollection/Core/_boards/board/t/Team/Stories')).toBeNull();
  });

  it('parses Pull Requests list URL parameters', () => {
    expect(parsePrListUrl('/DefaultCollection/Mobile/_git/sample-repo/pullrequests')).toEqual({
      collection: 'DefaultCollection',
      project: 'Mobile',
      repository: 'sample-repo',
    });
    expect(parsePrListUrl('/DefaultCollection/Mobile/_git/sample-repo/pullrequests/')).toEqual({
      collection: 'DefaultCollection',
      project: 'Mobile',
      repository: 'sample-repo',
    });
  });

  it('returns null for non-PR-list URLs', () => {
    expect(parsePrListUrl('/DefaultCollection/Core/_git/my-repo/pullrequest/12345')).toBeNull();
    expect(parsePrListUrl('/DefaultCollection/Core/_boards')).toBeNull();
  });

  it('matches Test Plans Define page URLs', () => {
    expect(
      isTestPlansDefinePage({ pathname: '/DefaultCollection/Mobile/_testPlans/define' } as Location),
    ).toBe(true);
    expect(
      isTestPlansDefinePage({ pathname: '/DefaultCollection/Mobile/_testPlans/execute' } as Location),
    ).toBe(false);
  });

  it('detects Mine tab using both URL query param and selected tab element', () => {
    const mineSelectedDoc = { querySelector: () => ({}) as Element };
    const noneSelectedDoc = { querySelector: () => null };

    expect(isPrMineTabActive({ search: '?_a=mine' }, mineSelectedDoc)).toBe(true);
    expect(isPrMineTabActive({ search: '' }, mineSelectedDoc)).toBe(true);
    expect(isPrMineTabActive({ search: '?_a=active' }, mineSelectedDoc)).toBe(false);
    expect(isPrMineTabActive({ search: '?_a=completed' }, mineSelectedDoc)).toBe(false);
    expect(isPrMineTabActive({ search: '?_a=mine' }, noneSelectedDoc)).toBe(false);

    expect(isNonMinePrListTabId('__bolt-tab-active')).toBe(true);
    expect(isNonMinePrListTabId('__bolt-tab-completed')).toBe(true);
    expect(isNonMinePrListTabId('__bolt-tab-abandoned')).toBe(true);
    expect(isNonMinePrListTabId('__bolt-tab-mine')).toBe(false);
    expect(isNonMinePrListTabId('__bolt-tab-activeMine')).toBe(false);
    expect(isNonMinePrListTabId('__bolt-tab-reviewed')).toBe(false);
  });

  it('detects TFS / Azure DevOps pages and ignores unrelated sites', () => {
    const emptyDoc = { querySelector: () => null };

    expect(
      isAzureDevOpsPage(emptyDoc, {
        dataProviders: { data: { 'ms.vss-web.page-data': { user: { id: 'u1' } } } },
        location: { hostname: 'tfs.company.local', pathname: '/DefaultCollection' } as Location,
      }),
    ).toBe(true);

    expect(
      isAzureDevOpsPage(
        { querySelector: (sel: string) => (sel.includes('tfs-navigation') ? ({} as Element) : null) },
        { location: { hostname: 'tfs.company.local', pathname: '/' } as Location },
      ),
    ).toBe(true);

    expect(
      isAzureDevOpsPage(emptyDoc, {
        location: { hostname: 'dev.azure.com', pathname: '/org/project' } as Location,
      }),
    ).toBe(true);

    expect(
      isAzureDevOpsPage(emptyDoc, {
        location: { hostname: 'tfs.company.local', pathname: '/DefaultCollection/App/_boards' } as Location,
      }),
    ).toBe(true);

    expect(
      isAzureDevOpsPage(emptyDoc, {
        location: { hostname: 'github.com', pathname: '/user/repo' } as Location,
      }),
    ).toBe(false);
  });
});
