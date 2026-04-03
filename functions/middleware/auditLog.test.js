import { describe, test, expect, vi, beforeEach } from 'vitest';

const mockAdd = vi.fn();

vi.mock('firebase-admin', () => ({
	default: {
		firestore: Object.assign(
			vi.fn(() => ({ collection: vi.fn(() => ({ add: mockAdd })) })),
			{ FieldValue: { serverTimestamp: vi.fn(() => 'TIMESTAMP') } }
		),
	},
}));

import { auditLog } from './auditLog.js';

function mockReqResNext(overrides = {}) {
	const req = {
		params: {},
		user: { uid: 'u1', email: 'admin@test.com' },
		...overrides,
	};
	const originalJson = vi.fn();
	const res = { statusCode: 200, json: originalJson };
	const next = vi.fn();
	return { req, res, next, originalJson };
}

beforeEach(() => {
	vi.clearAllMocks();
});

describe('auditLog middleware', () => {
	test('calls next() to pass through to the route handler', async () => {
		const { req, res, next } = mockReqResNext();
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		expect(next).toHaveBeenCalled();
	});

	test('logs successful 200 response to Firestore audit_log collection', async () => {
		const { req, res, next } = mockReqResNext();
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		await res.json({ id: 'c1', name: 'Course 1' });
		expect(mockAdd).toHaveBeenCalledTimes(1);
	});

	test('includes correct fields: timestamp, userId, userEmail, action, collection, documentId, changes', async () => {
		const { req, res, next } = mockReqResNext({ params: { id: 'doc123' }, originalDocument: { name: 'Old' } });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('update', 'courses');
		await middleware(req, res, next);
		await res.json({ data: { name: 'New' } });
		expect(mockAdd).toHaveBeenCalledWith({
			timestamp: 'TIMESTAMP',
			userId: 'u1',
			userEmail: 'admin@test.com',
			action: 'update',
			collection: 'courses',
			documentId: 'doc123',
			changes: {
				before: { name: 'Old' },
				after: { name: 'New' },
			},
		});
	});

	test('extracts documentId from req.params.id', async () => {
		const { req, res, next } = mockReqResNext({ params: { id: 'from-id' } });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('update', 'courses');
		await middleware(req, res, next);
		await res.json({ some: 'body' });
		expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'from-id' }));
	});

	test('extracts documentId from req.params.uid when no id param', async () => {
		const { req, res, next } = mockReqResNext({ params: { uid: 'from-uid' } });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('update', 'users');
		await middleware(req, res, next);
		await res.json({ some: 'body' });
		expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'from-uid' }));
	});

	test('extracts documentId from response body.id when no params', async () => {
		const { req, res, next } = mockReqResNext({ params: {} });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		await res.json({ id: 'body-id', name: 'Test' });
		expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'body-id' }));
	});

	test('falls back to unknown when no documentId found', async () => {
		const { req, res, next } = mockReqResNext({ params: {} });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		await res.json({ name: 'no id here' });
		expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({ documentId: 'unknown' }));
	});

	test('sets changes.after to null for delete actions', async () => {
		const { req, res, next } = mockReqResNext({ params: { id: 'd1' } });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('delete', 'courses');
		await middleware(req, res, next);
		await res.json({ id: 'd1' });
		expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({
			changes: expect.objectContaining({ after: null }),
		}));
	});

	test('sets changes.before from req.originalDocument', async () => {
		const original = { name: 'Before', credits: 3 };
		const { req, res, next } = mockReqResNext({ params: { id: 'x1' }, originalDocument: original });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('update', 'courses');
		await middleware(req, res, next);
		await res.json({ data: { name: 'After', credits: 4 } });
		expect(mockAdd).toHaveBeenCalledWith(expect.objectContaining({
			changes: expect.objectContaining({ before: original }),
		}));
	});

	test('does NOT log when status code is 400', async () => {
		const { req, res, next } = mockReqResNext();
		res.statusCode = 400;
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		await res.json({ error: 'Bad request' });
		expect(mockAdd).not.toHaveBeenCalled();
	});

	test('does NOT log when status code is 500', async () => {
		const { req, res, next } = mockReqResNext();
		res.statusCode = 500;
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		await res.json({ error: 'Internal server error' });
		expect(mockAdd).not.toHaveBeenCalled();
	});

	test('Firestore write failure does NOT prevent res.json from returning the original body', async () => {
		const { req, res, next, originalJson } = mockReqResNext({ params: { id: 'f1' } });
		mockAdd.mockRejectedValue(new Error('Firestore down'));
		const middleware = auditLog('create', 'courses');
		await middleware(req, res, next);
		const body = { id: 'f1', name: 'Test' };
		await res.json(body);
		expect(originalJson).toHaveBeenCalledWith(body);
	});

	test('still calls originalJson(body) even after logging', async () => {
		const { req, res, next, originalJson } = mockReqResNext({ params: { id: 's1' } });
		mockAdd.mockResolvedValue({});
		const middleware = auditLog('update', 'courses');
		await middleware(req, res, next);
		const body = { data: { name: 'Updated' } };
		await res.json(body);
		expect(mockAdd).toHaveBeenCalledTimes(1);
		expect(originalJson).toHaveBeenCalledWith(body);
	});
});
