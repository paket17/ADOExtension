export interface RepoRef {
  project: string;
  repository: string;
}

export interface PrExtraSectionsSettings {
  rules: Record<string, RepoRef[]>;
  testLinkRules: Record<string, RepoRef[]>;
  testPlanProjects: Record<string, string[]>;
}

export const PR_SETTINGS_STORAGE_KEY = 'ado-ext:pr-extra-sections:v2';
export const PR_SETTINGS_CHANGED_EVENT = 'ado-ext:pr-settings-changed';

export const DEFAULT_PR_EXTRA_SETTINGS: PrExtraSectionsSettings = {
  rules: {},
  testLinkRules: {},
  testPlanProjects: {},
};

const GIT_URL_PATH_REGEX = /\/[^/]+\/([^/]+)\/_git\/([^/?#]+)/i;

export function repoKey(repo: RepoRef): string {
  return `${repo.project.trim().toLowerCase()}/${repo.repository.trim().toLowerCase()}`;
}

export function formatRepoRef(repo: RepoRef): string {
  return `${repo.project}/${repo.repository}`;
}

export function isSameRepo(a: RepoRef, b: RepoRef): boolean {
  return repoKey(a) === repoKey(b);
}

export function dedupeRepos(repos: readonly RepoRef[]): RepoRef[] {
  const seen = new Set<string>();
  const result: RepoRef[] = [];

  for (const repo of repos) {
    const project = repo.project.trim();
    const repository = repo.repository.trim();
    if (!project || !repository) continue;

    const normalized = { project, repository };
    const key = repoKey(normalized);
    if (seen.has(key)) continue;

    seen.add(key);
    result.push(normalized);
  }

  return result;
}

export function parseRepoInput(raw: string): RepoRef | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      const match = url.pathname.match(GIT_URL_PATH_REGEX);
      if (!match?.[1] || !match[2]) return null;
      return {
        project: decodeURIComponent(match[1]),
        repository: decodeURIComponent(match[2]),
      };
    } catch {
      return null;
    }
  }

  const parts = trimmed.replace(/^\/+|\/+$/g, '').split('/');
  if (parts.length !== 2) return null;

  const [project, repository] = parts;
  if (!project || !repository) return null;

  return { project: project.trim(), repository: repository.trim() };
}

export function dedupeProjects(projects: readonly string[]): string[] {
  const seen = new Set<string>();
  const result: string[] = [];

  for (const raw of projects) {
    const project = raw.trim();
    if (!project) continue;
    const key = project.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(project);
  }

  return result;
}

function isRepoRefLike(value: unknown): value is RepoRef {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Record<string, unknown>;
  return typeof candidate.project === 'string' && typeof candidate.repository === 'string';
}

function getStorage(storage?: Storage): Storage | null {
  if (storage) return storage;
  try {
    return window.localStorage;
  } catch {
    return null;
  }
}

function normalizeRules(rawRules: unknown): Record<string, RepoRef[]> {
  if (!rawRules || typeof rawRules !== 'object') return {};

  const result: Record<string, RepoRef[]> = {};
  for (const [key, value] of Object.entries(rawRules as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const parsedTarget = parseRepoInput(key);
    if (!parsedTarget) continue;

    const sources = dedupeRepos(value.filter(isRepoRefLike));
    if (sources.length > 0) {
      result[repoKey(parsedTarget)] = sources;
    }
  }

  return result;
}

function normalizeTestPlanProjects(rawRules: unknown): Record<string, string[]> {
  if (!rawRules || typeof rawRules !== 'object') return {};

  const result: Record<string, string[]> = {};
  for (const [key, value] of Object.entries(rawRules as Record<string, unknown>)) {
    if (!Array.isArray(value)) continue;
    const parsedTarget = parseRepoInput(key);
    if (!parsedTarget) continue;

    const projects = dedupeProjects(value.filter((item): item is string => typeof item === 'string'));
    if (projects.length > 0) {
      result[repoKey(parsedTarget)] = projects;
    }
  }

  return result;
}

export function loadPrExtraSettings(storage?: Storage): PrExtraSectionsSettings {
  const target = getStorage(storage);
  if (!target) return DEFAULT_PR_EXTRA_SETTINGS;

  try {
    const raw = target.getItem(PR_SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_PR_EXTRA_SETTINGS;

    const parsed = JSON.parse(raw) as Partial<PrExtraSectionsSettings>;
    return {
      rules: normalizeRules(parsed.rules),
      testLinkRules: normalizeRules(parsed.testLinkRules),
      testPlanProjects: normalizeTestPlanProjects(parsed.testPlanProjects),
    };
  } catch {
    return DEFAULT_PR_EXTRA_SETTINGS;
  }
}

export function savePrExtraSettings(
  settings: PrExtraSectionsSettings,
  storage?: Storage,
): PrExtraSectionsSettings {
  const normalized: PrExtraSectionsSettings = {
    rules: normalizeRules(settings.rules),
    testLinkRules: normalizeRules(settings.testLinkRules),
    testPlanProjects: normalizeTestPlanProjects(settings.testPlanProjects),
  };

  const target = getStorage(storage);
  if (target) {
    try {
      target.setItem(PR_SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    } catch {
      // Игнорируем ошибки доступа к localStorage (private mode / квота)
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PR_SETTINGS_CHANGED_EVENT, { detail: normalized }));
  }

  return normalized;
}

function updateRuleMap(
  map: Record<string, RepoRef[]>,
  targetRepo: RepoRef,
  repos: readonly RepoRef[],
): Record<string, RepoRef[]> {
  const key = repoKey(targetRepo);
  const cleaned = dedupeRepos(repos).filter((repo) => !isSameRepo(repo, targetRepo));
  const next = { ...map };

  if (cleaned.length === 0) {
    delete next[key];
  } else {
    next[key] = cleaned;
  }

  return next;
}

export function getSourcesForRepo(
  targetRepo: RepoRef,
  settings: PrExtraSectionsSettings,
): RepoRef[] {
  return settings.rules[repoKey(targetRepo)] ?? [];
}

export function withRepoSources(
  settings: PrExtraSectionsSettings,
  targetRepo: RepoRef,
  sources: readonly RepoRef[],
): PrExtraSectionsSettings {
  return {
    ...settings,
    rules: updateRuleMap(settings.rules, targetRepo, sources),
  };
}

export function getVisibleSourceRepos(
  currentRepo: RepoRef,
  settings: PrExtraSectionsSettings,
): RepoRef[] {
  return getSourcesForRepo(currentRepo, settings).filter((repo) => !isSameRepo(repo, currentRepo));
}

export function getTestLinkReposForRepo(
  targetRepo: RepoRef,
  settings: PrExtraSectionsSettings,
): RepoRef[] {
  return settings.testLinkRules[repoKey(targetRepo)] ?? [];
}

export function withRepoTestLinks(
  settings: PrExtraSectionsSettings,
  targetRepo: RepoRef,
  testRepos: readonly RepoRef[],
): PrExtraSectionsSettings {
  return {
    ...settings,
    testLinkRules: updateRuleMap(settings.testLinkRules, targetRepo, testRepos),
  };
}

export function getVisibleTestLinkRepos(
  currentRepo: RepoRef,
  settings: PrExtraSectionsSettings,
): RepoRef[] {
  return getTestLinkReposForRepo(currentRepo, settings).filter(
    (repo) => !isSameRepo(repo, currentRepo),
  );
}

export function getTestPlanProjectsForRepo(
  targetRepo: RepoRef,
  settings: PrExtraSectionsSettings,
): string[] {
  return settings.testPlanProjects[repoKey(targetRepo)] ?? [];
}

export function withRepoTestPlanProjects(
  settings: PrExtraSectionsSettings,
  targetRepo: RepoRef,
  projects: readonly string[],
): PrExtraSectionsSettings {
  const key = repoKey(targetRepo);
  const cleaned = dedupeProjects(projects);
  const next = { ...settings.testPlanProjects };

  if (cleaned.length === 0) {
    delete next[key];
  } else {
    next[key] = cleaned;
  }

  return {
    ...settings,
    testPlanProjects: next,
  };
}
