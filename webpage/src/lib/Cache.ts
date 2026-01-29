const PREFIX = "kspt_cache_v1:";

type CacheEntry<T = any> = {
  data: T;
  savedAt: number;
};

type Status = {
  source: "cache" | "network";
  refreshing: boolean;
  error?: string;
};

function now(): number {
  return Date.now();
}

function safeParse(json: string): any | null {
  try {
    return JSON.parse(json);
  } catch {
    return null;
  }
}

export function readCache<T = any>(key: string): CacheEntry<T> | null {
  if (typeof window === "undefined") return null;
  const raw = localStorage.getItem(PREFIX + key);
  if (!raw) return null;

  const parsed = safeParse(raw);
  if (!parsed || typeof parsed !== "object") return null;

  return parsed as CacheEntry<T>;
}

export function writeCache<T = any>(key: string, data: T): void {
  if (typeof window === "undefined") return;
  try {
    localStorage.setItem(
      PREFIX + key,
      JSON.stringify({ data, savedAt: now() })
    );
  } catch {
    // ignore quota errors
  }
}

export function isStale(entry: CacheEntry | null, ttlMs: number): boolean {
  if (!entry || !entry.savedAt) return true;
  return now() - entry.savedAt > ttlMs;
}

export async function swrFetch<T = any>({
  key,
  fetcher,
  ttlMs,
  setData,
  setStatus,
  forceRefresh = false
}: {
  key: string;
  fetcher: () => Promise<T>;
  ttlMs: number;
  setData: (v: T) => void;
  setStatus: (v: Status | ((prev: Status | null) => Status)) => void;
  forceRefresh?: boolean;
}): Promise<void> {
  const cached = readCache<T>(key);

  if (cached?.data != null) {
    setData(cached.data);
    setStatus({
      source: "cache",
      refreshing: isStale(cached, ttlMs) || forceRefresh
    });
  } else {
    setStatus({ source: "network", refreshing: true });
  }

  const shouldRefresh = forceRefresh || !cached || isStale(cached, ttlMs);
  if (!shouldRefresh) return;

  try {
    const fresh = await fetcher();
    writeCache(key, fresh);
    setData(fresh);
    setStatus({ source: "network", refreshing: false });
  } catch (e: any) {
    setStatus((prev) => ({
      ...(prev ?? { source: "network", refreshing: false }),
      refreshing: false,
      error: String(e?.message ?? e)
    }));
  }
}

export function clearAllCache(): void {
  if (typeof window === "undefined") return;
  const keys: string[] = [];
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i);
    if (k && k.startsWith(PREFIX)) keys.push(k);
  }
  keys.forEach((k) => localStorage.removeItem(k));
}