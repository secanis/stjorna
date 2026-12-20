import { test, expect, getContext } from './helpers/test-context';

test.describe('API keys errors', () => {
  test('api keys: list failure shows error', async ({ page }) => {
    const ctx = getContext(page);
    await ctx.loginAsAdmin();
    await ctx.waitForDashboard();

    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await page.route('**/api/stjorna/api-keys', async (route) => {
      if (route.request().method() === 'GET') {
        await route.fulfill({
          status: 500,
          contentType: 'application/json',
          body: JSON.stringify({ message: 'boom' }),
        });
      } else {
        await route.continue();
      }
    });

    await page.goto(ctx.frontendUrl + '/api-keys');
    await expect(page.getByText('Failed to load API keys')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/boom/)).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
