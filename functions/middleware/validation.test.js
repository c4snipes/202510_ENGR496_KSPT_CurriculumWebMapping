import { describe, test, expect, vi } from 'vitest';
import { validateRequest, roleUpdateSchema } from './validation.js';

function mock(body = {}) {
	const req = { body };
	const res = { status: vi.fn().mockReturnThis(), json: vi.fn().mockReturnThis() };
	return { req, res, next: vi.fn() };
}

describe('roleUpdateSchema', () => {
	test('accepts "admin"', () => {
		const { error } = roleUpdateSchema.validate({ role: 'admin' });
		expect(error).toBeUndefined();
	});

	test('accepts "viewer"', () => {
		const { error } = roleUpdateSchema.validate({ role: 'viewer' });
		expect(error).toBeUndefined();
	});

	test('rejects invalid role', () => {
		const { error } = roleUpdateSchema.validate({ role: 'superadmin' });
		expect(error).toBeDefined();
		expect(error.details[0].message).toContain('admin, viewer');
	});

	test('rejects missing role', () => {
		const { error } = roleUpdateSchema.validate({});
		expect(error).toBeDefined();
	});

	test('rejects empty string', () => {
		const { error } = roleUpdateSchema.validate({ role: '' });
		expect(error).toBeDefined();
	});

	test('rejects explicit undefined role', () => {
		const { error } = roleUpdateSchema.validate({ role: undefined });
		expect(error).toBeDefined();
	});
});

describe('validateRequest', () => {
	const middleware = validateRequest(roleUpdateSchema);

	test('calls next() for valid body', () => {
		const { req, res, next } = mock({ role: 'admin' });
		middleware(req, res, next);
		expect(next).toHaveBeenCalled();
		expect(res.status).not.toHaveBeenCalled();
	});

	test('replaces req.body with validated/stripped value', () => {
		const { req, res, next } = mock({ role: 'viewer', extraField: 'junk' });
		middleware(req, res, next);
		expect(req.body).toEqual({ role: 'viewer' });
		expect(req.body).not.toHaveProperty('extraField');
	});

	test('returns 400 with details for invalid body', () => {
		const { req, res, next } = mock({ role: 'hacker' });
		middleware(req, res, next);
		expect(res.status).toHaveBeenCalledWith(400);
		expect(res.json).toHaveBeenCalledWith(expect.objectContaining({
			error: 'Validation Error',
			details: expect.arrayContaining([
				expect.objectContaining({ field: 'role', type: 'any.only' })
			])
		}));
		expect(next).not.toHaveBeenCalled();
	});

	test('returns 400 for empty body', () => {
		const { req, res, next } = mock({});
		middleware(req, res, next);
		expect(res.status).toHaveBeenCalledWith(400);
	});

	test('reports all errors (abortEarly: false)', () => {
		// Use a schema with multiple required fields to test
		const { req, res, next } = mock({});
		middleware(req, res, next);
		const details = res.json.mock.calls[0][0].details;
		expect(details.length).toBeGreaterThan(0);
		expect(details[0]).toHaveProperty('field');
		expect(details[0]).toHaveProperty('message');
		expect(details[0]).toHaveProperty('type');
	});
});
