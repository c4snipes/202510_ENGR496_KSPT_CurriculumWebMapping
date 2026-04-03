import { beforeEach, describe, expect, test, vi } from 'vitest';

vi.mock('svelte/store', () => ({
	get: vi.fn(() => ({})),
	writable: vi.fn()
}));
vi.mock('$env/dynamic/public', () => ({ env: { PUBLIC_API_BASE: 'http://test-api.local' } }));
vi.mock('$lib/stores/auth', () => ({ authStore: {} }));

const mockFetch = vi.fn();
vi.stubGlobal('fetch', mockFetch);

import { demoteToViewer, getAdmins, getAllUsers, promoteToAdmin } from './adminService';

const mockUsers = [
	{
		uid: 'u1',
		email: 'admin@uindy.edu',
		role: 'admin',
		status: 'active',
		emailVerified: true,
		disabled: false,
		createdAt: '2026-01-01',
		lastSignIn: '2026-03-17'
	},
	{
		uid: 'u2',
		email: 'viewer@uindy.edu',
		role: 'viewer',
		status: 'active',
		emailVerified: true,
		disabled: false,
		createdAt: '2026-01-01',
		lastSignIn: '2026-03-17'
	},
	{
		uid: null,
		email: 'preprovisioned@uindy.edu',
		role: 'viewer',
		status: 'active',
		emailVerified: false,
		disabled: false,
		createdAt: null,
		lastSignIn: null
	}
];

beforeEach(() => vi.clearAllMocks());

describe('getAdmins', () => {
	test.each([
		[
			'filters admins',
			{ success: true, count: 3, users: mockUsers },
			(admins: any[]) => {
				expect(admins).toHaveLength(1);
				expect(admins[0].email).toBe('admin@uindy.edu');
			}
		],
		[
			'returns empty when none',
			{ success: true, count: 1, users: [mockUsers[1]] },
			(admins: any[]) => expect(admins).toHaveLength(0)
		]
	])('%s', async (_, payload, assertFn) => {
		mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(payload) });
		const admins = await getAdmins();
		assertFn(admins);
	});

	test('throws when success is false', async () => {
		mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: false }) });
		await expect(getAdmins()).rejects.toThrow('Failed to fetch users');
	});
});

describe('getAllUsers', () => {
	test('returns all users including null uid', async () => {
		mockFetch.mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ success: true, count: 3, users: mockUsers })
		});
		const users = await getAllUsers();
		expect(users).toHaveLength(3);
		expect(users[2].uid).toBeNull();
		expect(users[2].lastSignIn).toBeNull();
	});

	test('calls correct endpoint', async () => {
		mockFetch.mockResolvedValue({
			ok: true,
			json: () => Promise.resolve({ success: true, count: 0, users: [] })
		});
		await getAllUsers();
		const [url] = mockFetch.mock.calls[0];
		expect(url).toBe('http://test-api.local/admin/users');
	});

	test('throws when success is false', async () => {
		mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve({ success: false }) });
		await expect(getAllUsers()).rejects.toThrow('Failed to fetch users');
	});
});

describe('promoteToAdmin', () => {
	test('sends PUT with admin role', async () => {
		mockFetch.mockResolvedValue({
			ok: true,
			json: () =>
				Promise.resolve({
					success: true,
					message: 'Role updated',
					user: { uid: 'u2', email: 'viewer@uindy.edu', oldRole: 'viewer', newRole: 'admin' }
				})
		});
		const result = await promoteToAdmin('u2');
		expect(result.user.newRole).toBe('admin');
		const [url, opts] = mockFetch.mock.calls[0];
		expect(url).toBe('http://test-api.local/users/u2/role');
		expect(opts.method).toBe('PUT');
		expect(JSON.parse(opts.body)).toEqual({ role: 'admin' });
	});

	test.each([
		[
			'bubbles API message',
			{ success: false, message: 'Cannot promote self' },
			'Cannot promote self'
		],
		['falls back to generic', { success: false }, 'Failed to promote user']
	])('%s', async (_, payload, expected) => {
		mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(payload) });
		await expect(promoteToAdmin('u1')).rejects.toThrow(expected);
	});
});

describe('demoteToViewer', () => {
	test('sends PUT with viewer role', async () => {
		mockFetch.mockResolvedValue({
			ok: true,
			json: () =>
				Promise.resolve({
					success: true,
					message: 'Role updated',
					user: { uid: 'u1', email: 'admin@uindy.edu', oldRole: 'admin', newRole: 'viewer' }
				})
		});
		const result = await demoteToViewer('u1');
		expect(result.user.newRole).toBe('viewer');
		expect(JSON.parse(mockFetch.mock.calls[0][1].body)).toEqual({ role: 'viewer' });
	});

	test.each([
		[
			'returns API message',
			{ success: false, message: 'Last admin cannot be demoted' },
			'Last admin cannot be demoted'
		],
		['generic when no message', { success: false }, 'Failed to demote user']
	])('%s', async (_, payload, expected) => {
		mockFetch.mockResolvedValue({ ok: true, json: () => Promise.resolve(payload) });
		await expect(demoteToViewer('u1')).rejects.toThrow(expected);
	});
});
