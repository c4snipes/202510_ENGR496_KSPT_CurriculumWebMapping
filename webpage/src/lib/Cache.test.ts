import { describe, test, expect, vi, beforeEach } from 'vitest';
import { readCache, writeCache, isStale, swrFetch, clearAllCache } from './Cache';

beforeEach(() => {
	localStorage.clear();
});

describe('readCache / writeCache', () => {
	test.each([
		['missing key', () => expect(readCache('nope')).toBeNull()],
		[
			'corrupted JSON',
			() => {
				localStorage.setItem('kspt_cache_v1:bad', '{broken');
				expect(readCache('bad')).toBeNull();
			}
		],
		[
			'round-trips data with savedAt',
			() => {
				writeCache('k', { a: 1 });
				const entry = readCache('k');
				expect(entry?.data).toEqual({ a: 1 });
				expect(entry?.savedAt).toBeGreaterThan(0);
			}
		],
		[
			'handles localStorage quota error silently',
			() => {
				const orig = localStorage.setItem;
				localStorage.setItem = () => {
					throw new Error('quota');
				};
				expect(() => writeCache('x', 'data')).not.toThrow();
				localStorage.setItem = orig;
			}
		]
	])('%s', (_, run) => run());
});

describe('isStale', () => {
	const now = Date.now();

	test.each([
		['null entry is stale', null, 1000, true],
		['entry without savedAt is stale', { data: 1 } as any, 1000, true],
		['old entry is stale', { data: 1, savedAt: now - 5000 }, 1000, true],
		['fresh entry is not stale', { data: 1, savedAt: now }, 60000, false]
	])('%s', (_, entry, ttl, expected) => {
		expect(isStale(entry, ttl)).toBe(expected);
	});
});

describe('swrFetch', () => {
	test.each([
		[
			'no cache fetches from network',
			() => {},
			vi.fn(async () => 'fresh'),
			60000,
			({ setData, setStatus, fetcher }: any) => {
				expect(setData).toHaveBeenCalledWith('fresh');
				expect(setStatus).toHaveBeenCalledWith({ source: 'network', refreshing: false });
				expect(fetcher).toHaveBeenCalled();
			}
		],
		[
			'fresh cache returns cached without fetch',
			() => writeCache('k', 'cached'),
			vi.fn(async () => 'should-not'),
			60000,
			({ setData, fetcher }: any) => {
				expect(setData).toHaveBeenCalledWith('cached');
				expect(fetcher).not.toHaveBeenCalled();
			}
		],
		[
			'stale cache returns stale on fetch error',
			() => {
				writeCache('k', 'stale');
				const raw = JSON.parse(localStorage.getItem('kspt_cache_v1:k')!);
				raw.savedAt = 0;
				localStorage.setItem('kspt_cache_v1:k', JSON.stringify(raw));
			},
			vi.fn(async () => {
				throw new Error('net');
			}),
			1,
			({ setData, setStatus }: any) => {
				expect(setData).toHaveBeenCalledWith('stale');
				expect(setStatus).toHaveBeenLastCalledWith(expect.any(Function));
			}
		]
	])('%s', async (_, setup, fetcher, ttlMs, expectations: any) => {
		setup();
		const setData = vi.fn();
		const setStatus = vi.fn();
		await swrFetch({ key: 'k', fetcher, ttlMs, setData, setStatus });
		expectations({ setData, setStatus, fetcher });
	});
});

describe('clearAllCache', () => {
	test('removes KSPT entries, keeps others', () => {
		writeCache('a', 1);
		writeCache('b', 2);
		localStorage.setItem('other_key', 'keep');
		clearAllCache();
		expect(readCache('a')).toBeNull();
		expect(readCache('b')).toBeNull();
		expect(localStorage.getItem('other_key')).toBe('keep');
	});
});
