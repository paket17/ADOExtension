import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  checkForUpdate,
  compareVersions,
  dismissUpdateVersion,
  formatVersionTag,
  isUpdateDismissed,
  normalizeVersion,
  UPDATE_CHECK_CACHE_KEY,
  UPDATE_CHECK_TTL_MS,
  UPDATE_ERROR_TTL_MS,
} from '../src/features/ext-menu/update-check';

function createMemoryStorage(): Storage {
  const store = new Map<string, string>();
  return {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.get(key) ?? null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, value);
    },
  };
}

let mockStorage: Storage;

beforeEach(() => {
  mockStorage = createMemoryStorage();
  vi.stubGlobal('window', { localStorage: mockStorage });
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-23T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('update-check version helpers', () => {
  it('normalizes and formats version tags', () => {
    expect(normalizeVersion('v1.4.0')).toBe('1.4.0');
    expect(normalizeVersion(' V1.3 ')).toBe('1.3');
    expect(formatVersionTag('1.4')).toBe('v1.4');
    expect(formatVersionTag('v1.4.0')).toBe('v1.4.0');
  });

  it('compares numeric version segments properly', () => {
    expect(compareVersions('1.3', '1.3.0')).toBe(0);
    expect(compareVersions('1.3', '1.4')).toBe(-1);
    expect(compareVersions('1.9', '1.10')).toBe(-1);
    expect(compareVersions('1.3', 'v1.4.0')).toBe(-1);
    expect(compareVersions('2.0', '1.9.9')).toBe(1);
    expect(compareVersions('1.3', 'invalid')).toBe(0);
  });

  it('tracks dismissed versions until a newer release appears', () => {
    expect(isUpdateDismissed('1.4')).toBe(false);
    dismissUpdateVersion('v1.4');
    expect(isUpdateDismissed('1.4')).toBe(true);
    expect(isUpdateDismissed('1.3')).toBe(true);
    expect(isUpdateDismissed('1.5')).toBe(false);
  });
});

describe('checkForUpdate caching', () => {
  it('caches successful responses for 24 hours and allows force refresh', async () => {
    const fetchMock = vi.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        tag_name: 'v1.4',
        html_url: 'https://github.com/paket17/ADOExtension/releases/tag/v1.4',
      }),
    });
    vi.stubGlobal('fetch', fetchMock);

    const first = await checkForUpdate({ currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(first.status).toBe('update-available');
    expect(first.latestVersion).toBe('1.4');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within 24h TTL -> cached
    vi.advanceTimersByTime(UPDATE_CHECK_TTL_MS - 1000);
    const second = await checkForUpdate({ currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(second.status).toBe('update-available');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Force bypasses cache
    await checkForUpdate({ force: true, currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(mockStorage.getItem(UPDATE_CHECK_CACHE_KEY)).toBeTruthy();

    // After 24h TTL -> refetches
    vi.advanceTimersByTime(UPDATE_CHECK_TTL_MS + 1000);
    await checkForUpdate({ currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(fetchMock).toHaveBeenCalledTimes(3);
  });

  it('caches errors for 6 hours before retrying', async () => {
    const fetchMock = vi
      .fn()
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ tag_name: 'v1.3' }),
      });
    vi.stubGlobal('fetch', fetchMock);

    const errState = await checkForUpdate({ currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(errState.status).toBe('error');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // Within 6h error TTL -> stays cached
    vi.advanceTimersByTime(UPDATE_ERROR_TTL_MS - 1000);
    const cachedErr = await checkForUpdate({ currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(cachedErr.status).toBe('error');
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // After 6h error TTL -> retries
    vi.advanceTimersByTime(2000);
    const recovered = await checkForUpdate({ currentVersion: '1.3', repo: 'paket17/ADOExtension' });
    expect(recovered.status).toBe('up-to-date');
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });
});
