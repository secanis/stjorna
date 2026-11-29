import { test, expect, getContext } from './helpers/test-context';

test.describe('Media labels', () => {
  let ctx: ReturnType<typeof getContext>;

  test.beforeEach(async ({ page }) => {
    ctx = getContext(page);
    await ctx.loginAsUser();
    await ctx.waitForDashboard();
  });

  test('creates media with labels and persists them across reload', async ({ page }) => {
    await page.goto(ctx.frontendUrl + '/media/new');
    await page.locator('#media-file').waitFor({ state: 'attached', timeout: 15000 });
    await page.locator('#media-file').setInputFiles('tests/fixtures/test-image.png');

    const labels = page.getByTestId('media-labels');
    await labels.fill('hero');
    await labels.press('Enter');
    await labels.fill('summer sale');
    await labels.press('Enter');

    await page.getByRole('button', { name: 'Upload' }).click();
    await page.waitForURL(/\/media\/(?!new$)[a-z0-9]+$/, { timeout: 15000 });

    await expect(page.getByTestId('media-labels-chip-hero')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('media-labels-chip-summer sale')).toBeVisible({ timeout: 10000 });

    await page.reload();
    await page.waitForSelector('h1:has-text("Edit Media")', { timeout: 15000 });
    await expect(page.getByTestId('media-labels-chip-hero')).toBeVisible({ timeout: 10000 });
    await expect(page.getByTestId('media-labels-chip-summer sale')).toBeVisible({ timeout: 10000 });
  });
});
