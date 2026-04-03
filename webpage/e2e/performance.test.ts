import { test, expect } from '@playwright/test';

test.describe('Performance', () => {
	test('homepage loads within 5 seconds', async ({ page }) => {
		const start = Date.now();
		await page.goto('/');
		await page.waitForLoadState('domcontentloaded');
		const loadTime = Date.now() - start;
		console.log(`Homepage DOMContentLoaded: ${loadTime}ms`);
		expect(loadTime).toBeLessThan(5000);
	});

	test('admin page loads within 5 seconds', async ({ page }) => {
		const start = Date.now();
		await page.goto('/admin');
		await page.waitForLoadState('domcontentloaded');
		const loadTime = Date.now() - start;
		console.log(`Admin DOMContentLoaded: ${loadTime}ms`);
		expect(loadTime).toBeLessThan(5000);
	});

	test('admin page renders content after hydration', async ({ page }) => {
		const start = Date.now();
		await page.goto('/admin');
		await page.waitForLoadState('networkidle');
		// SPA should have hydrated and rendered the auth gate
		const bodyText = await page.locator('body').textContent();
		const renderTime = Date.now() - start;
		console.log(`Admin render: ${renderTime}ms`);
		expect(bodyText!.length).toBeGreaterThan(20);
		expect(renderTime).toBeLessThan(10000);
	});

	test('homepage reaches networkidle within 10 seconds', async ({ page }) => {
		const start = Date.now();
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		const idleTime = Date.now() - start;
		console.log(`Homepage networkidle: ${idleTime}ms`);
		expect(idleTime).toBeLessThan(10000);
	});

	test('no images fail to load on homepage', async ({ page }) => {
		const failedImages: string[] = [];
		page.on('response', (response) => {
			if (response.request().resourceType() === 'image' && !response.ok()) {
				failedImages.push(response.url());
			}
		});
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		expect(failedImages).toHaveLength(0);
	});

	test('no console errors on homepage load', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (err) => errors.push(err.message));
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		expect(errors).toHaveLength(0);
	});

	test('no console errors on admin page load', async ({ page }) => {
		const errors: string[] = [];
		page.on('pageerror', (err) => errors.push(err.message));
		await page.goto('/admin');
		await page.waitForLoadState('networkidle');
		// Filter expected Firebase errors (no emulator running) — case-insensitive
		const unexpected = errors.filter(
			(e) => !/auth|firebase|emulator/i.test(e)
		);
		expect(unexpected).toHaveLength(0);
	});
});
