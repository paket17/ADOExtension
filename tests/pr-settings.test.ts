import { describe, expect, it } from 'vitest';
import {
  DEFAULT_PR_EXTRA_SETTINGS,
  getSourcesForRepo,
  getTestLinkReposForRepo,
  getTestPlanProjectsForRepo,
  getVisibleSourceRepos,
  getVisibleTestLinkRepos,
  loadPrExtraSettings,
  parseRepoInput,
  PR_SETTINGS_STORAGE_KEY,
  savePrExtraSettings,
  withRepoSources,
  withRepoTestLinks,
  withRepoTestPlanProjects,
} from '../src/features/pr-test-decomposition/settings';

function createMemoryStorage(): Storage {
  const map = new Map<string, string>();
  return {
    get length() {
      return map.size;
    },
    clear() {
      map.clear();
    },
    getItem(key: string) {
      return map.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(map.keys())[index] ?? null;
    },
    removeItem(key: string) {
      map.delete(key);
    },
    setItem(key: string, value: string) {
      map.set(key, value);
    },
  };
}

describe('pr-test-decomposition/settings', () => {
  it('parses Project/Repo and full TFS URLs', () => {
    expect(parseRepoInput('Tools/app-repo')).toEqual({
      project: 'Tools',
      repository: 'app-repo',
    });

    expect(parseRepoInput(' /Backend/api-service/ ')).toEqual({
      project: 'Backend',
      repository: 'api-service',
    });

    expect(
      parseRepoInput(
        'https://tfs.example.com/DefaultCollection/Tools/_git/app-repo/pullrequests?_a=mine',
      ),
    ).toEqual({
      project: 'Tools',
      repository: 'app-repo',
    });

    expect(parseRepoInput('invalid')).toBeNull();
    expect(parseRepoInput('a/b/c')).toBeNull();
    expect(parseRepoInput('')).toBeNull();
  });

  it('returns empty default settings (hidden everywhere by default)', () => {
    const storage = createMemoryStorage();
    expect(loadPrExtraSettings(storage)).toEqual(DEFAULT_PR_EXTRA_SETTINGS);
  });

  it('stores independent source lists per target repository', () => {
    const storage = createMemoryStorage();
    let settings = DEFAULT_PR_EXTRA_SETTINGS;

    settings = withRepoSources(settings, { project: 'Web', repository: 'frontend' }, [
      { project: 'Tools', repository: 'app-repo' },
      { project: 'tools', repository: 'APP-REPO' },
      { project: 'Web', repository: 'frontend' },
      { project: 'Backend', repository: 'api-service' },
    ]);

    settings = withRepoSources(settings, { project: 'Backend', repository: 'api-service' }, [
      { project: 'Tools', repository: 'app-repo' },
    ]);

    savePrExtraSettings(settings, storage);
    const loaded = loadPrExtraSettings(storage);

    expect(getSourcesForRepo({ project: 'web', repository: 'FRONTEND' }, loaded)).toEqual([
      { project: 'Tools', repository: 'app-repo' },
      { project: 'Backend', repository: 'api-service' },
    ]);

    expect(getSourcesForRepo({ project: 'Backend', repository: 'api-service' }, loaded)).toEqual([
      { project: 'Tools', repository: 'app-repo' },
    ]);

    expect(getVisibleSourceRepos({ project: 'Other', repository: 'repo' }, loaded)).toEqual([]);
  });

  it('removes target rule when its source list becomes empty', () => {
    let settings = withRepoSources(
      DEFAULT_PR_EXTRA_SETTINGS,
      { project: 'Web', repository: 'frontend' },
      [{ project: 'Tools', repository: 'app-repo' }],
    );
    settings = withRepoSources(settings, { project: 'Web', repository: 'frontend' }, []);

    expect(settings).toEqual({ rules: {}, testLinkRules: {}, testPlanProjects: {} });
  });

  it('stores testLinkRules independently and stays backward compatible with legacy JSON', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      PR_SETTINGS_STORAGE_KEY,
      JSON.stringify({ rules: { 'Web/frontend': [{ project: 'Tools', repository: 'extra' }] } }),
    );

    const legacyLoaded = loadPrExtraSettings(storage);
    expect(legacyLoaded.testLinkRules).toEqual({});

    const updated = withRepoTestLinks(legacyLoaded, { project: 'Web', repository: 'frontend' }, [
      { project: 'Tools', repository: 'test-decomposition' },
      { project: 'Web', repository: 'frontend' },
      { project: 'tools', repository: 'TEST-DECOMPOSITION' },
    ]);
    savePrExtraSettings(updated, storage);

    const reloaded = loadPrExtraSettings(storage);
    expect(getTestLinkReposForRepo({ project: 'web', repository: 'FRONTEND' }, reloaded)).toEqual([
      { project: 'Tools', repository: 'test-decomposition' },
    ]);
    expect(getVisibleTestLinkRepos({ project: 'Other', repository: 'repo' }, reloaded)).toEqual([]);
  });

  it('stores testPlanProjects independently and keeps only string project names', () => {
    const storage = createMemoryStorage();
    storage.setItem(
      PR_SETTINGS_STORAGE_KEY,
      JSON.stringify({
        rules: { 'Web/frontend': [{ project: 'Tools', repository: 'extra' }] },
        testPlanProjects: { 'Web/frontend': ['Kotlin', { project: 'Legacy' }, '  '] },
      }),
    );

    const loaded = loadPrExtraSettings(storage);
    expect(getTestPlanProjectsForRepo({ project: 'web', repository: 'FRONTEND' }, loaded)).toEqual([
      'Kotlin',
    ]);

    const updated = withRepoTestPlanProjects(
      loaded,
      { project: 'Web', repository: 'frontend' },
      ['Kotlin', 'kotlin', '  Sungero  ', ''],
    );
    savePrExtraSettings(updated, storage);

    const reloaded = loadPrExtraSettings(storage);
    expect(getTestPlanProjectsForRepo({ project: 'web', repository: 'FRONTEND' }, reloaded)).toEqual([
      'Kotlin',
      'Sungero',
    ]);
    expect(getTestPlanProjectsForRepo({ project: 'Other', repository: 'repo' }, reloaded)).toEqual([]);

    const cleared = withRepoTestPlanProjects(
      reloaded,
      { project: 'Web', repository: 'frontend' },
      [],
    );
    expect(cleared.testPlanProjects).toEqual({});
  });
});
