import { test, expect } from '@playwright/test';

test.describe('Navigation between pages', () => {
	test('direct URL to /admin works', async ({ page }) => {
		await page.goto('/admin');
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('Admin Sign In Required')).toBeVisible();
	});

	test('unknown route falls back to app (SPA fallback)', async ({ page }) => {
		const response = await page.goto('/nonexistent-page');
		// adapter-static with fallback: 'index.html' serves 200 for all routes
		expect(response!.status()).toBe(200);
		const bodyText = await page.locator('body').textContent();
		expect(bodyText!.length).toBeGreaterThan(20);
	});


});

test.describe('Responsive viewports', () => {
	test('mobile: homepage renders core content', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('CAPTE Accreditation Standards')).toBeVisible();
	});

	test('mobile: admin gate renders', async ({ page }) => {
		await page.setViewportSize({ width: 375, height: 812 });
		await page.goto('/admin');
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('Admin Sign In Required')).toBeVisible();
	});

	test('tablet: homepage alert cards visible', async ({ page }) => {
		await page.setViewportSize({ width: 768, height: 1024 });
		await page.goto('/');
		await page.waitForLoadState('networkidle');
		await expect(page.getByText('Unlinked Courses')).toBeVisible();
	});
});
