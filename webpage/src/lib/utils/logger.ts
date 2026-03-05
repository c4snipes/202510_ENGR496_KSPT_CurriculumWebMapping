/**
 * Logger Utility
 *
 * Prefixed console logging for consistent output across the application.
 */

export const logger = {
	info: (...args: unknown[]) => {
		console.info('[INFO]', ...args);
	},

	warn: (...args: unknown[]) => {
		console.warn('[WARN]', ...args);
	},

	error: (...args: unknown[]) => {
		console.error('[ERROR]', ...args);
	}
};
