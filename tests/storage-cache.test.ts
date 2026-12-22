import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  readStorageCache,
  removeStorageCacheByPrefix,
  writeStorageCache,
} from '../src/core/storage-cache';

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

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('core/storage-cache', () => {
  it('stores and reads data within TTL, returns null after expiration', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-22T10:00:00Z'));
    vi.stubGlobal('window', { localStorage: createMemoryStorage() });

    writeStorageCache('ado-ext:cache:test', [{ id: 1 }]);
    expect(readStorageCache<Array<{ id: number }>>('ado-ext:cache:test', 1000)).toEqual([{ id: 1 }]);

    vi.advanceTimersByTime(1001);
    expect(readStorageCache<Array<{ id: number }>>('ado-ext:cache:test', 1000)).toBeNull();
  });

  it('removes entries matching prefix only', () => {
    const storage = createMemoryStorage();
    vi.stubGlobal('window', { localStorage: storage });

    writeStorageCache('ado-ext:cache:test-plan:a', 1);
    writeStorageCache('ado-ext:cache:test-plan:b', 2);
    writeStorageCache('ado-ext:cache:repos:c', 3);

    removeStorageCacheByPrefix('ado-ext:cache:test-plan:');
    expect(readStorageCache('ado-ext:cache:test-plan:a', 60_000)).toBeNull();
    expect(readStorageCache('ado-ext:cache:test-plan:b', 60_000)).toBeNull();
    expect(readStorageCache('ado-ext:cache:repos:c', 60_000)).toBe(3);
  });
});
