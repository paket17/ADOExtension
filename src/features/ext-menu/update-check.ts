import { readStorageCache, writeStorageCache } from '../../core/storage-cache';

export const UPDATE_CHECK_CACHE_KEY = 'ado-ext:update-check:v1';
export const UPDATE_DISMISSED_KEY = 'ado-ext:update-dismissed:v1';
export const UPDATE_CHECK_TTL_MS = 24 * 60 * 60 * 1000;
export const UPDATE_ERROR_TTL_MS = 6 * 60 * 60 * 1000;
const REQUEST_TIMEOUT_MS = 5000;

export interface UpdateCheckCacheEntry {
  status: 'ok' | 'error';
  latestVersion?: string;
  releaseUrl?: string;
  checkedAt: number;
}

export interface UpdateCheckState {
  status: 'up-to-date' | 'update-available' | 'error';
  currentVersion: string;
  latestVersion?: string;
  releaseUrl?: string;
  checkedAt: number;
}

interface GitHubReleaseDto {
  tag_name?: string;
  html_url?: string;
}

export function getExtensionVersion(): string {
  return typeof __ADO_EXT_VERSION__ === 'string' ? __ADO_EXT_VERSION__ : '0.0';
}

export function getExtensionRepo(): string {
  return typeof __ADO_EXT_REPO__ === 'string' ? __ADO_EXT_REPO__ : '';
}

export function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '');
}

export function formatVersionTag(raw: string): string {
  const normalized = normalizeVersion(raw);
  return normalized ? `v${normalized}` : raw;
}

function parseVersionParts(raw: string): number[] | null {
  const normalized = normalizeVersion(raw);
  if (!normalized) return null;
  const parts = normalized.split('.');
  const numbers: number[] = [];
  for (const part of parts) {
    if (!/^\d+$/.test(part)) return null;
    numbers.push(Number(part));
  }
  return numbers;
}

export function compareVersions(current: string, latest: string): number {
  const curParts = parseVersionParts(current);
  const latParts = parseVersionParts(latest);
  if (!curParts || !latParts) return 0;

  const len = Math.max(curParts.length, latParts.length);
  for (let i = 0; i < len; i += 1) {
    const a = curParts[i] ?? 0;
    const b = latParts[i] ?? 0;
    if (a < b) return -1;
    if (a > b) return 1;
  }
  return 0;
}

export function getDismissedVersion(): string | null {
  try {
    return window.localStorage.getItem(UPDATE_DISMISSED_KEY);
  } catch {
    return null;
  }
}

export function dismissUpdateVersion(version: string): void {
  try {
    window.localStorage.setItem(UPDATE_DISMISSED_KEY, normalizeVersion(version));
  } catch {
    // Игнорируем недоступность localStorage
  }
}

export function isUpdateDismissed(latestVersion?: string): boolean {
  if (!latestVersion) return false;
  const dismissed = getDismissedVersion();
  if (!dismissed) return false;
  return compareVersions(latestVersion, dismissed) <= 0;
}

function entryToState(entry: UpdateCheckCacheEntry, currentVersion: string): UpdateCheckState {
  if (entry.status !== 'ok' || !entry.latestVersion) {
    return {
      status: 'error',
      currentVersion,
      checkedAt: entry.checkedAt,
    };
  }

  const hasUpdate = compareVersions(currentVersion, entry.latestVersion) < 0;
  return {
    status: hasUpdate ? 'update-available' : 'up-to-date',
    currentVersion,
    latestVersion: entry.latestVersion,
    releaseUrl: entry.releaseUrl,
    checkedAt: entry.checkedAt,
  };
}

function readCachedEntry(): UpdateCheckCacheEntry | null {
  const raw = readStorageCache<UpdateCheckCacheEntry>(UPDATE_CHECK_CACHE_KEY, UPDATE_CHECK_TTL_MS);
  if (!raw) return null;
  if (raw.status === 'error' && Date.now() - raw.checkedAt > UPDATE_ERROR_TTL_MS) {
    return null;
  }
  return raw;
}

export async function checkForUpdate(options: {
  force?: boolean;
  currentVersion?: string;
  repo?: string;
} = {}): Promise<UpdateCheckState> {
  const currentVersion = options.currentVersion ?? getExtensionVersion();
  const repo = options.repo ?? getExtensionRepo();

  if (!options.force) {
    const cached = readCachedEntry();
    if (cached) return entryToState(cached, currentVersion);
  }

  const checkedAt = Date.now();
  if (!repo) {
    return { status: 'error', currentVersion, checkedAt };
  }

  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  try {
    const res = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
      headers: { Accept: 'application/vnd.github+json' },
      signal: controller.signal,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = (await res.json()) as GitHubReleaseDto;
    if (!data.tag_name) throw new Error('Отсутствует tag_name');

    const entry: UpdateCheckCacheEntry = {
      status: 'ok',
      latestVersion: normalizeVersion(data.tag_name),
      releaseUrl: data.html_url || `https://github.com/${repo}/releases/latest`,
      checkedAt,
    };
    writeStorageCache(UPDATE_CHECK_CACHE_KEY, entry);
    return entryToState(entry, currentVersion);
  } catch {
    const entry: UpdateCheckCacheEntry = { status: 'error', checkedAt };
    writeStorageCache(UPDATE_CHECK_CACHE_KEY, entry);
    return entryToState(entry, currentVersion);
  } finally {
    clearTimeout(timeoutId);
  }
}
