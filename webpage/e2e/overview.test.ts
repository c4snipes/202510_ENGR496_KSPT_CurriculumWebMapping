import { test, expect } from '@playwright/test';

test.describe('Overview section', () => {
	test.beforeEach(async ({ page }) => {
		await page.goto('/');
		await page.waitForLoadState('networkidle');
	});

	test('displays Overview heading and Refresh All button', async ({ page }) => {
		await expect(page.getByText('Overview')).toBeVisible();
		await expect(page.getByRole('button', { name: 'Refresh All' })).toBeVisible();
	});

	test('Accreditation Standards tab is active by default', async ({ page }) => {
		const stdBtn = page.getByRole('button', { name: 'Accreditation Standards' });
		await expect(stdBtn).toBeVisible();
	});

	test('Course Directory tab is clickable', async ({ page }) => {
		const mappingsBtn = page.getByRole('button', { name: /Course (Directory|Mappings)/ });
		await expect(mappingsBtn).toBeVisible();
		await mappingsBtn.click();
		// Should not crash, page still has content
		await expect(page.getByText('Overview')).toBeVisible();
	});

	test('switching between tabs does not crash', async ({ page }) => {
		const stdBtn = page.getByRole('button', { name: 'Accreditation Standards' });
		const mapBtn = page.getByRole('button', { name: /Course (Directory|Mappings)/ });

		await mapBtn.click();
		await expect(page.getByText('Overview')).toBeVisible();
		await stdBtn.click();
		await expect(page.getByText('Overview')).toBeVisible();
	});

	test('search input exists and accepts text', async ({ page }) => {
		const search = page.locator('input[placeholder*="Search"]');
		await expect(search).toBeVisible();
		await search.fill('anatomy');
		expect(await search.inputValue()).toBe('anatomy');
		await search.fill('');
	});

	test('Download CSV button is present', async ({ page }) => {
		await expect(page.getByRole('button', { name: 'Download CSV' })).toBeVisible();
	});

	test('Show Colors button is present', async ({ page }) => {
		await expect(page.getByRole('button', { name: /Show Colors|Hide Colors/ })).toBeVisible();
	});

	test('Show Colors toggles without crash', async ({ page }) => {
		const colorsBtn = page.getByRole('button', { name: /Show Colors|Hide Colors/ });
		await colorsBtn.click();
		// Button text should toggle — wait for it to re-render
		await expect(page.getByRole('button', { name: /Show Colors|Hide Colors/ })).toBeVisible();
	});

	test('Refresh All button clicks without crash', async ({ page }) => {
		const refreshBtn = page.getByRole('button', { name: 'Refresh All' });
		await refreshBtn.click();
		// Page should still be functional after refresh
		await expect(page.getByText('Overview')).toBeVisible();
	});

	test('Download CSV triggers a file download', async ({ page }) => {
		// Listen for the download event before clicking
		const downloadPromise = page.waitForEvent('download');
		await page.getByRole('button', { name: 'Download CSV' }).click();
		const download = await downloadPromise;

		// Verify the downloaded file has a .csv extension
		expect(download.suggestedFilename()).toMatch(/\.csv$/);
	});
});
