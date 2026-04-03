import { describe, test, expect, vi, beforeEach } from 'vitest';

vi.mock('svelte/store', () => ({
	get: vi.fn(() => ({})),
	writable: vi.fn()
}));
vi.mock('$env/dynamic/public', () => ({ env: { PUBLIC_API_BASE: 'http://test-api.local' } }));
vi.mock('$lib/stores/auth', () => ({ authStore: {} }));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import { fetchFromAPI, API_BASE } from './api';

describe('fetchFromAPI', () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mockFetch.mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ data: 'test' }),
			status: 200
		});
	});

	test('constructs URL and sets content type', async () => {
		await fetchFromAPI('/courses');
		const [url, opts] = mockFetch.mock.calls[0];
		expect(url).toBe(`${API_BASE}/courses`);
		expect(opts.headers.get('Content-Type')).toBe('application/json');
	});

	test('passes method/body through', async () => {
		await fetchFromAPI('/client_mappings', { method: 'POST', body: '{"CourseID":"PT601"}' });
		const opts = mockFetch.mock.calls[0][1];
		expect(opts.method).toBe('POST');
		expect(opts.body).toBe('{"CourseID":"PT601"}');
	});

	test('returns parsed JSON on success', async () => {
		mockFetch.mockResolvedValue({
			ok: true,
			json: () => Promise.resolve([{ id: '1' }]),
			status: 200
		});
		expect(await fetchFromAPI('/courses')).toEqual([{ id: '1' }]);
	});

	test.each([
		[404, 'HTTP 404'],
		[401, 'HTTP 401'],
		[403, 'HTTP 403']
	])('does not retry on %s', async (status, message) => {
		mockFetch.mockResolvedValue({ ok: false, status });
		await expect(fetchFromAPI('/admin/users')).rejects.toThrow(message);
		expect(mockFetch).toHaveBeenCalledTimes(1);
	});

	test.each([[429], [500], [502], [503]])('retries on %s then succeeds', async (status) => {
		mockFetch
			.mockResolvedValueOnce({ ok: false, status })
			.mockResolvedValue({ ok: true, json: () => Promise.resolve({ ok: true }), status: 200 });
		expect(await fetchFromAPI('/courses')).toEqual({ ok: true });
		expect(mockFetch).toHaveBeenCalledTimes(2);
	});

	test.each([['Failed to fetch'], ['network timeout']])(
		'retries on network error: %s',
		async (msg) => {
			mockFetch
				.mockRejectedValueOnce(new Error(msg))
				.mockResolvedValue({ ok: true, json: () => Promise.resolve({ ok: true }), status: 200 });
			expect(await fetchFromAPI('/courses')).toEqual({ ok: true });
			expect(mockFetch).toHaveBeenCalledTimes(2);
		}
	);

	test('handles non-Error throw from fetch (string)', async () => {
		mockFetch.mockRejectedValue('something broke');
		await expect(fetchFromAPI('/courses')).rejects.toThrow(
			'Failed to fetch from API: something broke'
		);
	});

	test('custom headers override Content-Type', async () => {
		await fetchFromAPI('/courses', { headers: { 'Content-Type': 'text/plain' } });
		expect(mockFetch.mock.calls[0][1].headers.get('Content-Type')).toBe('text/plain');
	});

	test('empty endpoint works', async () => {
		await fetchFromAPI('');
		expect(mockFetch.mock.calls[0][0]).toBe(API_BASE);
	});
});
