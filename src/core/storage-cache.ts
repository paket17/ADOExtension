interface StoredEntry<T> {
  updatedAt: number;
  data: T;
}

export function readStorageCache<T>(key: string, maxAgeMs: number): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredEntry<T>>;
    if (typeof parsed.updatedAt !== 'number' || !('data' in parsed)) return null;
    if (Date.now() - parsed.updatedAt > maxAgeMs) return null;
    return parsed.data as T;
  } catch {
    return null;
  }
}

export function writeStorageCache<T>(key: string, data: T): void {
  try {
    const entry: StoredEntry<T> = { updatedAt: Date.now(), data };
    window.localStorage.setItem(key, JSON.stringify(entry));
  } catch {
    // Игнорируем переполнение или запрет localStorage
  }
}

export function removeStorageCacheByPrefix(prefix: string): void {
  try {
    const keys: string[] = [];
    for (let i = 0; i < window.localStorage.length; i += 1) {
      const key = window.localStorage.key(i);
      if (key?.startsWith(prefix)) keys.push(key);
    }
    for (const key of keys) {
      window.localStorage.removeItem(key);
    }
  } catch {
    // Игнорируем ошибки доступа к localStorage
  }
}
