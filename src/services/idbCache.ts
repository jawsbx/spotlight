/**
 * Asynchronous IndexedDB persistent cache (L2) paired with in-memory Map (L1).
 * Avoids synchronous localStorage JSON blocking on main thread and stores
 * synced lyrics, extracted album palettes, and artist portrait URLs across sessions.
 */

const DB_NAME = 'spotlight-client-cache-v1';
const DB_VERSION = 1;
const STORES = ['lyrics', 'palettes', 'artists'] as const;
export type CacheStoreName = (typeof STORES)[number];

interface CacheEntry<T> {
  key: string;
  value: T;
  updatedAt: number;
}

const memoryMaps: Record<CacheStoreName, Map<string, unknown>> = {
  lyrics: new Map(),
  palettes: new Map(),
  artists: new Map(),
};

let dbPromise: Promise<IDBDatabase | null> | null = null;

function openDb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve) => {
    try {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        for (const name of STORES) {
          if (!db.objectStoreNames.contains(name)) {
            db.createObjectStore(name, { keyPath: 'key' });
          }
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });

  return dbPromise;
}

export async function idbGet<T>(store: CacheStoreName, key: string): Promise<T | null> {
  const mem = memoryMaps[store].get(key);
  if (mem !== undefined) return mem as T;

  const db = await openDb();
  if (!db) return null;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readonly');
      const req = tx.objectStore(store).get(key);
      req.onsuccess = () => {
        const entry = req.result as CacheEntry<T> | undefined;
        if (entry) {
          memoryMaps[store].set(key, entry.value);
          resolve(entry.value);
        } else {
          resolve(null);
        }
      };
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export function idbGetSync<T>(store: CacheStoreName, key: string): T | null {
  const mem = memoryMaps[store].get(key);
  return mem !== undefined ? (mem as T) : null;
}

export async function idbSet<T>(store: CacheStoreName, key: string, value: T): Promise<void> {
  memoryMaps[store].set(key, value);
  const db = await openDb();
  if (!db) return;

  return new Promise((resolve) => {
    try {
      const tx = db.transaction(store, 'readwrite');
      tx.objectStore(store).put({
        key,
        value,
        updatedAt: Date.now(),
      } satisfies CacheEntry<T>);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}
