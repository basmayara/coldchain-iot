import AsyncStorage from "@react-native-async-storage/async-storage";

const PREFIX = "coldchain.cache.";

export interface CachedResult<T> {
  data: T;
  fromCache: boolean;
  savedAt: number;
}

export async function readCache<T>(key: string): Promise<{ data: T; savedAt: number } | null> {
  try {
    const raw = await AsyncStorage.getItem(PREFIX + key);
    return raw ? (JSON.parse(raw) as { data: T; savedAt: number }) : null;
  } catch {
    return null;
  }
}

export async function writeCache<T>(key: string, data: T): Promise<void> {
  await AsyncStorage.setItem(PREFIX + key, JSON.stringify({ data, savedAt: Date.now() }));
}

/**
 * Network-first loader with offline fallback: on success the result is cached;
 * on failure the last cached copy is returned (flagged `fromCache`).
 */
export async function cached<T>(key: string, loader: () => Promise<T>): Promise<CachedResult<T>> {
  try {
    const data = await loader();
    await writeCache(key, data);
    return { data, fromCache: false, savedAt: Date.now() };
  } catch (err) {
    const hit = await readCache<T>(key);
    if (hit) return { data: hit.data, fromCache: true, savedAt: hit.savedAt };
    throw err;
  }
}

export async function clearCache(): Promise<void> {
  const keys = await AsyncStorage.getAllKeys();
  await AsyncStorage.multiRemove(keys.filter((k) => k.startsWith(PREFIX)));
}
