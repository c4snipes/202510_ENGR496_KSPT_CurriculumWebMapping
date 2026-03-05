/**
 * SWR (Stale-While-Revalidate) Cache Layer
 *
 * Provides localStorage-backed caching with automatic background revalidation.
 * All API data (courses, standards, client_mappings) flows through this layer
 * so the UI renders instantly from cache while fresh data loads in the background.
 *
 * Cache keys are prefixed with `kspt_cache_v1:` to avoid collisions and allow
 * version bumps when the data shape changes.
 *
 * @module Cache
 */

/** localStorage key prefix — bump the version number to invalidate all caches */
const PREFIX = 'kspt_cache_v1:';

/** A cached value with its storage timestamp (epoch ms) */
type CacheEntry<T = any> = {
	data: T;
	savedAt: number;
};

/** Tracks whether the UI is showing cached or fresh data, and any fetch errors */
type Status = {
	source: 'cache' | 'network';
	refreshing: boolean;
	error?: string;
};

function now(): number {
	return Date.now();
}

function safeParse(json: string): unknown {
	try {
		return JSON.parse(json);
	} catch {
		return null;
	}
}

/** Reads a cached entry from localStorage, returning null if missing or corrupted */
export function readCache<T = any>(key: string): CacheEntry<T> | null {
	if (typeof window === 'undefined') return null;
	const raw = localStorage.getItem(PREFIX + key);
	if (!raw) return null;

	const parsed = safeParse(raw);
	if (!parsed || typeof parsed !== 'object') return null;

	return parsed as CacheEntry<T>;
}

/** Writes data to localStorage cache with the current timestamp. Silently ignores quota errors. */
export function writeCache<T = any>(key: string, data: T): void {
	if (typeof window === 'undefined') return;
	try {
		localStorage.setItem(PREFIX + key, JSON.stringify({ data, savedAt: now() }));
	} catch {
		// ignore quota errors
	}
}

/** Returns true if the cache entry is missing or older than `ttlMs` milliseconds */
export function isStale(entry: CacheEntry | null, ttlMs: number): boolean {
	if (!entry || !entry.savedAt) return true;
	return now() - entry.savedAt > ttlMs;
}

/**
 * Stale-While-Revalidate fetch pattern.
 *
 * 1. If cached data exists, immediately calls `setData` so the UI renders instantly.
 * 2. If the cache is stale (or `forceRefresh` is true), calls `fetcher` in the background.
 * 3. On success, writes fresh data to cache and updates the UI via `setData`.
 * 4. On failure, preserves the stale data and reports the error via `setStatus`.
 */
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
			source: 'cache',
			refreshing: isStale(cached, ttlMs) || forceRefresh
		});
	} else {
		setStatus({ source: 'network', refreshing: true });
	}

	const shouldRefresh = forceRefresh || !cached || isStale(cached, ttlMs);
	if (!shouldRefresh) return;

	try {
		const fresh = await fetcher();
		writeCache(key, fresh);
		setData(fresh);
		setStatus({ source: 'network', refreshing: false });
	} catch (e: unknown) {
		const message = e instanceof Error ? e.message : String(e);
		setStatus((prev) => ({
			...(prev ?? { source: 'network', refreshing: false }),
			refreshing: false,
			error: message
		}));
	}
}

/** Removes all KSPT cache entries from localStorage (triggered by admin "Clear Cache" button) */
export function clearAllCache(): void {
	if (typeof window === 'undefined') return;
	const keys: string[] = [];
	for (let i = 0; i < localStorage.length; i++) {
		const k = localStorage.key(i);
		if (k && k.startsWith(PREFIX)) keys.push(k);
	}
	keys.forEach((k) => localStorage.removeItem(k));
}
