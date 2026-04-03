import { defineConfig, devices } from '@playwright/test';

declare const process: any;

export default defineConfig({
	testDir: 'e2e',
	fullyParallel: true,
	forbidOnly: !!process.env.CI,
	retries: process.env.CI ? 2 : 0,
	workers: process.env.CI ? 1 : undefined,
	reporter: [['html', { outputFolder: '../playwright-report' }]],
	outputDir: 'test-results',
	use: {
		baseURL: 'http://localhost:4173',
		trace: 'on-first-retry',
		screenshot: 'only-on-failure'
	},
	projects: [
		{ name: 'chromium', use: { ...devices['Desktop Chrome'] } },
		{ name: 'firefox', use: { ...devices['Desktop Firefox'] } }
	],
	webServer: {
		command: `${
			process.env.EMULATORS_RUNNING === '1'
				? 'node ../scripts/start-e2e-server.mjs --wait-only && '
				: ''
		}node ../scripts/build-if-needed.mjs && node ../scripts/start-e2e-server.mjs`,
		url: 'http://localhost:4173',
		reuseExistingServer: !process.env.CI,
		timeout: 180_000
	}
});
