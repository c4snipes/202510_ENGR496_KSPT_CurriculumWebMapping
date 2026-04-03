import { test, expect } from '@playwright/test';

test.describe('Viewer (unauthenticated) routes', () => {
	test('homepage loads with CAPTE content', async ({ page }) => {
		const jsErrors: string[] = [];
		page.on('pageerror', (err) => jsErrors.push(err.message));

		await page.goto('/');
		await page.waitForLoadState('networkidle');

		// Page should have meaningful content (not blank)
		const bodyText = await page.locator('body').textContent();
		expect(bodyText!.length).toBeGreaterThan(50);

		// Should contain CAPTE-related content
		const hasCAPTE = bodyText!.includes('CAPTE') || bodyText!.includes('Standard');
		expect(hasCAPTE).toBe(true);

		// No JS errors on load
		expect(jsErrors).toHaveLength(0);
	});

	test('homepage renders sign-in button', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');

		// Should have a sign-in button since user is not authenticated
		const signInBtn = page.locator('button', { hasText: /sign in/i });
		await expect(signInBtn).toBeVisible();
	});

	test('/admin shows "Admin Sign In Required" when not authenticated', async ({ page }) => {
		await page.goto('/admin');
		await page.waitForLoadState('networkidle');

		// Should show the auth gate message
		const heading = page.locator('h2', { hasText: 'Admin Sign In Required' });
		await expect(heading).toBeVisible();

		// Should NOT show the admin dashboard
		await expect(page.locator('text=Admin Dashboard')).not.toBeVisible();
	});

	test('/admin does not crash or show JS errors', async ({ page }) => {
		const jsErrors: string[] = [];
		page.on('pageerror', (err) => jsErrors.push(err.message));

		await page.goto('/admin');
		await page.waitForLoadState('networkidle');

		// Filter out expected Firebase errors (auth emulator not running)
		const unexpectedErrors = jsErrors.filter(
			(e) => !e.includes('auth') && !e.includes('Firebase') && !e.includes('emulator')
		);
		expect(unexpectedErrors).toHaveLength(0);
	});

	test('homepage does not show error states', async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');

		// Should not show any error messages
		await expect(page.locator('text=Error')).not.toBeVisible();
		await expect(page.locator('text=404')).not.toBeVisible();
		await expect(page.locator('text=Something went wrong')).not.toBeVisible();
	});
});
