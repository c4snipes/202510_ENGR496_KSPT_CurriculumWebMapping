import { test, expect } from '@playwright/test';

test.describe('Alert metric cards', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
	});

	test('all 5 alert cards are displayed', async ({ page }) => {
		await expect(page.getByText('Unlinked Courses')).toBeVisible();
		await expect(page.getByText('Over-linked Courses')).toBeVisible();
		await expect(page.getByText('Under-linked Courses')).toBeVisible();
		await expect(page.getByText('Over-used Standards')).toBeVisible();
		await expect(page.getByText('Unused Standards')).toBeVisible();
	});

	test('each card shows a numeric count', async ({ page }) => {
		// Each KeyMetrics card has aria-label="Open details for {title}" and contains a .value div with the count
		const cardTitles = ['Unlinked Courses', 'Over-linked Courses', 'Under-linked Courses', 'Over-used Standards', 'Unused Standards'];
		for (const title of cardTitles) {
			const card = page.getByRole('button', { name: `Open details for ${title}` });
			const cardText = await card.textContent();
			expect(cardText, `${title} card should contain a number`).toMatch(/\d/);
		}
	});

	test('each card has a "Click for details" link', async ({ page }) => {
		// 5 detail links — one per KeyMetrics card:
		// Unlinked Courses, Over-linked Courses, Under-linked Courses, Over-used Standards, Unused Standards
		const detailLinks = page.getByText('Click for details');
		expect(await detailLinks.count()).toBe(5);
	});

	test('each card shows good/warning/critical status', async ({ page }) => {
		// Each KeyMetrics card renders a tone pill (good/warn/bad) inside the card
		const cardTitles = ['Unlinked Courses', 'Over-linked Courses', 'Under-linked Courses', 'Over-used Standards', 'Unused Standards'];
		for (const title of cardTitles) {
			const card = page.getByRole('button', { name: `Open details for ${title}` });
			const cardText = (await card.textContent())!.toLowerCase();
			const hasStatus = /good|warn|bad/.test(cardText);
			expect(hasStatus, `${title} card should have a status badge`).toBe(true);
		}
	});

	test('clicking "Click for details" on first card does not crash', async ({ page }) => {
		const firstDetails = page.getByText('Click for details').first();
		await firstDetails.click();
		// Page should still be functional
		await expect(page.getByText('CAPTE Accreditation Standards')).toBeVisible();
	});
});

test.describe('Alert card Drawer interactions', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
	});

	test('clicking a card opens Drawer with matching title', async ({ page }) => {
		const card = page.getByRole('button', { name: 'Open details for Unlinked Courses' });
		await card.click();

		// Drawer should open as a dialog with the card title
		const drawer = page.getByRole('dialog', { name: 'Unlinked Courses' });
		await expect(drawer).toBeVisible();
		await expect(drawer.locator('h2')).toContainText('Unlinked Courses');
	});

	test('Drawer contains search input and close button', async ({ page }) => {
		await page.getByRole('button', { name: 'Open details for Unlinked Courses' }).click();

		const drawer = page.getByRole('dialog', { name: 'Unlinked Courses' });
		await expect(drawer).toBeVisible();

		// Search input inside drawer
		await expect(drawer.locator('input[placeholder*="Search"]')).toBeVisible();

		// X close button in header (aria-label="Close")
		await expect(drawer.getByLabel('Close')).toBeVisible();
	});

	test('Drawer shows table or empty state', async ({ page }) => {
		await page.getByRole('button', { name: 'Open details for Unused Standards' }).click();

		const drawer = page.getByRole('dialog', { name: 'Unused Standards' });
		await expect(drawer).toBeVisible();

		// Should contain either a table or the empty state text (includes trailing period)
		const hasTable = await drawer.locator('table').count() > 0;
		const hasEmptyState = await drawer.getByText(/No items to show|0 item/).count() > 0;
		expect(hasTable || hasEmptyState, 'Drawer should show a table or empty state').toBe(true);
	});

	test('closing Drawer returns to main view', async ({ page }) => {
		await page.getByRole('button', { name: 'Open details for Over-linked Courses' }).click();

		const drawer = page.getByRole('dialog', { name: 'Over-linked Courses' });
		await expect(drawer).toBeVisible();

		// Close via the X button in header (unambiguous — only one has aria-label="Close")
		await drawer.getByLabel('Close').click();
		await expect(drawer).not.toBeVisible();

		// Main page content still visible
		await expect(page.getByText('Overview')).toBeVisible();
	});

	test('Drawer closes on Escape key', async ({ page }) => {
		await page.getByRole('button', { name: 'Open details for Under-linked Courses' }).click();

		const drawer = page.getByRole('dialog', { name: 'Under-linked Courses' });
		await expect(drawer).toBeVisible();

		await page.keyboard.press('Escape');
		await expect(drawer).not.toBeVisible();
	});
});
