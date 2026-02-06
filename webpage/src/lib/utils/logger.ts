/**
 * Logger Utility
 *
 * Simple console logging utility with different log levels.
 * Provides consistent logging interface across the application.
 */

type LogLevel = 'debug' | 'info' | 'warn' | 'error';

interface LoggerConfig {
	enabled: boolean;
	level: LogLevel;
}

const config: LoggerConfig = {
	enabled: true,
	level: 'info'
};

const logLevels: Record<LogLevel, number> = {
	debug: 0,
	info: 1,
	warn: 2,
	error: 3
};

function shouldLog(level: LogLevel): boolean {
	return config.enabled && logLevels[level] >= logLevels[config.level];
}

export const logger = {
	debug: (...args: unknown[]) => {
		if (shouldLog('debug')) {
			console.debug('[DEBUG]', ...args);
		}
	},

	info: (...args: unknown[]) => {
		if (shouldLog('info')) {
			console.info('[INFO]', ...args);
		}
	},

	warn: (...args: unknown[]) => {
		if (shouldLog('warn')) {
			console.warn('[WARN]', ...args);
		}
	},

	error: (...args: unknown[]) => {
		if (shouldLog('error')) {
			console.error('[ERROR]', ...args);
		}
	},

	// Configure logger
	setEnabled: (enabled: boolean) => {
		config.enabled = enabled;
	},

	setLevel: (level: LogLevel) => {
		config.level = level;
	}
};
