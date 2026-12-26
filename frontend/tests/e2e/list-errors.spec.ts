import { test, expect, getContext } from './helpers/test-context';

test.describe('List fetch errors', () => {
  test('products: list failure shows visible error instead of crashing', async ({ page }) => {
    const ctx = getContext(page);
    await ctx.loginAsUser();
    await ctx.waitForDashboard();

    const pageErrors: Error[] = [];
    page.on('pageerror', (err) => pageErrors.push(err));

    await page.route('**/api/collections/products/records*', async (route) => {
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

    await page.goto(ctx.frontendUrl + '/products');
    await expect(page.getByText('Something went wrong')).toBeVisible({ timeout: 15000 });
    await expect(page.getByText(/boom/)).toBeVisible();
    expect(pageErrors).toEqual([]);
  });
});
