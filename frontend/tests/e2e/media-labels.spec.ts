import { test, expect, getContext } from './helpers/test-context';
import type { APIRequestContext } from '@playwright/test';

const PNG_BASE64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';

test.describe('Media labels', () => {
  let ctx: ReturnType<typeof getContext>;

  test.beforeEach(async ({ page }) => {
    ctx = getContext(page);
    await ctx.loginAsUser();
    await ctx.waitForDashboard();
  });

  async function adminToken(request: APIRequestContext): Promise<string> {
    const auth = await request.post(`${ctx.pbUrl}/api/collections/_superusers/auth-with-password`, {
      data: { identity: ctx.credentials.adminEmail, password: ctx.credentials.adminPassword },
    });
    expect(auth.ok()).toBeTruthy();
    return (await auth.json()).token;
  }

  async function seedMedia(
    request: APIRequestContext,
    filename: string,
    labels: string[],
  ): Promise<string> {
    const token = await adminToken(request);
    const png = Buffer.from(PNG_BASE64, 'base64');
    const created = await request.post(`${ctx.pbUrl}/api/collections/media/records`, {
      headers: { Authorization: token },
      multipart: {
        file: { name: filename, mimeType: 'image/png', buffer: png },
        filename,
        original_name: filename,
        mime_type: 'image/png',
        size: String(png.length),
        tenant: ctx.tenantId!,
      },
    });
    expect(created.ok()).toBeTruthy();
    const record = await created.json();
    const updated = await request.patch(`${ctx.pbUrl}/api/collections/media/records/${record.id}`, {
      headers: { Authorization: token },
      data: { labels },
    });
    expect(updated.ok()).toBeTruthy();
    return record.id;
  }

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

  test('media list filters by label and search matches labels', async ({ page, request }) => {
    await seedMedia(request, 'hero-label.png', ['list-hero']);
    await seedMedia(request, 'cart-label.png', ['list-cart']);

    await page.goto(ctx.frontendUrl + '/media');
    await page.getByTestId('media-label-filter').click();
    await page.getByTestId('media-label-filter-option-list-hero').click();
    await expect(page.locator('tbody')).toContainText('hero-label.png', { timeout: 10000 });
    await expect(page.locator('tbody')).not.toContainText('cart-label.png');

    await page.getByTestId('media-label-filter').fill('');
    await page.getByTestId('media-search').fill('list-hero');
    await expect(page.locator('tbody')).toContainText('hero-label.png', { timeout: 10000 });
    await expect(page.locator('tbody')).not.toContainText('cart-label.png');
  });

  test('label disappears from suggestions when no media uses it', async ({ page, request }) => {
    const id = await seedMedia(request, 'vanish-label.png', ['vanish']);

    await page.goto(`${ctx.frontendUrl}/media/${id}`);
    await page.waitForSelector('h1:has-text("Edit Media")', { timeout: 15000 });
    await page.getByTestId('media-labels-chip-vanish').getByRole('button').click();
    await page.getByRole('button', { name: 'Save Changes' }).click();
    await expect(page.locator('text=Media saved successfully!')).toBeVisible();

    await page.goto(ctx.frontendUrl + '/media');
    await page.getByTestId('media-label-filter').click();
    await expect(page.getByTestId('media-label-filter-option-vanish')).toHaveCount(0);
  });

  test('product and category media pickers filter by label', async ({ page, request }) => {
    const heroId = await seedMedia(request, 'pick-hero.png', ['pick-hero']);
    const cartId = await seedMedia(request, 'pick-cart.png', ['pick-cart']);

    await page.goto(ctx.frontendUrl + '/products/new');
    await page.waitForSelector('[data-testid="prod-media-picker"]', { timeout: 15000 });
    await page.getByTestId('prod-media-label-filter').click();
    await page.getByTestId('prod-media-label-filter-option-pick-hero').click();
    await expect(page.getByTestId(`prod-media-pick-${heroId}`)).toBeVisible();
    await expect(page.getByTestId(`prod-media-pick-${cartId}`)).toHaveCount(0);

    await page.goto(ctx.frontendUrl + '/categories/new');
    await page.waitForSelector('[data-testid="cat-media-picker"]', { timeout: 15000 });
    await page.getByTestId('cat-media-label-filter').click();
    await page.getByTestId('cat-media-label-filter-option-pick-hero').click();
    await expect(page.getByTestId(`cat-media-pick-${heroId}`)).toBeVisible();
    await expect(page.getByTestId(`cat-media-pick-${cartId}`)).toHaveCount(0);
  });
});
