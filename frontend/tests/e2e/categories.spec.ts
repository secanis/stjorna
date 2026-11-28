import { test, expect, getContext, getTenantId } from './helpers/test-context';
import PocketBase from 'pocketbase';

// Each test creates its own PB client. The `pb` export from global-setup
// is defined in the main process only; worker processes can't see it.
async function getAdminPb(): Promise<PocketBase> {
  const pb = new PocketBase('http://127.0.0.1:8090');
  await pb.admins.authWithPassword('admin@test.stjorna.local', 'admin12345678test');
  return pb;
}

  test.describe('Categories', () => {
    let ctx: ReturnType<typeof getContext>;

    test.beforeEach(async ({ page }) => {
      ctx = getContext(page);
      await ctx.loginAsUser();
      await ctx.waitForDashboard();
    });

  test('category list page loads with existing categories', async ({ page }) => {
    await page.goto(ctx.frontendUrl + '/categories');
    await page.waitForLoadState('networkidle');
    await expect(page.locator('h1:has-text("Categories")')).toBeVisible({ timeout: 15000 });
    await expect(page.locator('table')).toBeVisible();
    const rows = page.locator('tbody tr');
    await expect(rows).not.toHaveCount(0);
    // Thumb column should be present
    await expect(page.locator('th:has-text("Thumb")')).toBeVisible();

    await expect(page).toHaveScreenshot('categories-list.png', { fullPage: true });
  });

  test('category with media shows thumbnail in table', async ({ page }) => {
    const tenantId = getTenantId();
    if (!tenantId) test.skip();

    const pb = await getAdminPb();
    const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const pngBuffer = Buffer.from(pngBase64, 'base64');
    const filename = `cat-thumb-${Date.now()}.png`;

    const form = new FormData();
    form.append('file', new File([pngBuffer], filename, { type: 'image/png' }));
    form.append('filename', filename);
    form.append('original_name', filename);
    form.append('mime_type', 'image/png');
    form.append('size', String(pngBuffer.length));
    form.append('width', '1');
    form.append('height', '1');
    form.append('usage_count', '0');
    form.append('tenant', tenantId);
    const media = await pb.collection('media').create(form);

    const category = await pb.collection('categories').create({
      tenant: tenantId,
      name: 'Cat With Thumb',
      slug: `cat-with-thumb-${Date.now()}`,
      description: 'Has a thumbnail',
      active: true,
      sort_order: 99,
      media: media.id,
    });

    await page.goto(ctx.frontendUrl + '/categories');
    await page.waitForSelector(`text=Cat With Thumb`, { timeout: 10000 });
    const row = page.locator('tbody tr', { hasText: 'Cat With Thumb' });
    // The first cell should contain a real <img> (not the ImageOff placeholder)
    const img = row.locator('td').first().locator('img');
    await expect(img).toBeVisible({ timeout: 10000 });
    await expect(img).toHaveAttribute('src', /\/api\/files\/media\//);

    await pb.collection('categories').delete(category.id);
    await pb.collection('media').delete(media.id);
  });

  test('category without media shows placeholder', async ({ page }) => {
    const tenantId = getTenantId();
    if (!tenantId) test.skip();

    const pb = await getAdminPb();
    const category = await pb.collection('categories').create({
      tenant: tenantId,
      name: 'Cat No Thumb',
      slug: `cat-no-thumb-${Date.now()}`,
      description: 'No media',
      active: true,
      sort_order: 100,
      // no media field
    });

    await page.goto(ctx.frontendUrl + '/categories');
    await page.waitForSelector(`text=Cat No Thumb`, { timeout: 10000 });
    const row = page.locator('tbody tr', { hasText: 'Cat No Thumb' });
    // First cell has the placeholder (no <img>)
    await expect(row.locator('td').first().locator('img')).toHaveCount(0);

    await pb.collection('categories').delete(category.id);
  });

    test('+ Add Category button navigates to /categories/new', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('h1:has-text("Categories")', { timeout: 15000 });

      const addButton = page.locator('a:has-text("Add Category")');
      await expect(addButton).toBeVisible();
      await addButton.click();

      await page.waitForURL(/\/categories\/new$/, { timeout: 10000 });
      await expect(page.locator('h1:has-text("New Category")')).toBeVisible({ timeout: 10000 });
      await expect(page.locator('#cat-name')).toBeVisible();
    });

    test('create new category via direct URL', async ({ page }) => {
      const uniqueSlug = `e2e-test-category-${Date.now()}`;
      await page.goto(ctx.frontendUrl + '/categories/new');
      await page.waitForSelector('#cat-name', { timeout: 15000 });
      await page.waitForTimeout(500);

      await page.locator('#cat-name').fill('E2E Test Category');
      await page.locator('#cat-slug').fill(uniqueSlug);
      await page.locator('#cat-desc').fill('Created by E2E test');

      await page.getByRole('button', { name: 'Save Category' }).click();

      await page.waitForURL(/\/categories\/[a-z0-9]+$/, { timeout: 15000 });
      await expect(page.locator('text=Category saved successfully!')).toBeVisible();
      await expect(page.locator('#cat-name')).toHaveValue('E2E Test Category');
    });

    test('create new category via UI button', async ({ page }) => {
      const uniqueSlug = `e2e-ui-category-${Date.now()}`;
      await page.goto(ctx.frontendUrl + '/categories');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('h1:has-text("Categories")', { timeout: 15000 });

      await page.locator('a:has-text("Add Category")').click();
      await page.waitForURL(/\/categories\/new$/, { timeout: 10000 });
      await page.waitForSelector('#cat-name', { timeout: 10000 });

      await page.locator('#cat-name').fill('UI Flow Category');
      await page.locator('#cat-slug').fill(uniqueSlug);
      await page.getByRole('button', { name: 'Save Category' }).click();

      await page.waitForURL(/\/categories\/[a-z0-9]+$/, { timeout: 15000 });
      await expect(page.locator('text=Category saved successfully!')).toBeVisible();
      await expect(page.locator('#cat-name')).toHaveValue('UI Flow Category');
    });

    test('slug is auto-generated from name', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories/new');
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      await page.locator('#cat-name').fill('My Auto Slug Test');

      const slugValue = await page.locator('#cat-slug').inputValue();
      expect(slugValue).toBe('my-auto-slug-test');
    });

    test('slug is NOT overridden after user edits it manually', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories/new');
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      await page.locator('#cat-slug').fill('custom-slug');
      await page.locator('#cat-name').fill('A Different Name');

      const slugValue = await page.locator('#cat-slug').inputValue();
      expect(slugValue).toBe('custom-slug');
    });

    test('manually edited slug gets normalized on input', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories/new');
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      await page.locator('#cat-slug').fill('My Custom Slug With Spaces');

      const slugValue = await page.locator('#cat-slug').inputValue();
      expect(slugValue).toBe('my-custom-slug-with-spaces');
    });

    test('product slug is auto-generated from name', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/products/new');
      await page.waitForSelector('#prod-name', { timeout: 15000 });

      await page.locator('#prod-name').fill('My Product Name');

      const slugValue = await page.locator('#prod-slug').inputValue();
      expect(slugValue).toBe('my-product-name');
    });

    test('edit existing category', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('h1:has-text("Categories")', { timeout: 15000 });

      const rows = page.locator('tbody tr');
      await expect(rows).not.toHaveCount(0);

      const editButton = page.locator('button:has-text("Edit")').first();
      await editButton.click();

      await page.waitForURL(/\/categories\/.+/, { timeout: 15000 });
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      await page.locator('#cat-name').fill('Updated Category Name');
      await page.getByRole('button', { name: 'Save Category' }).click();

      await expect(page.locator('text=Category saved successfully!')).toBeVisible({ timeout: 15000 });
      await expect(page).toHaveURL(/\/categories\/[a-z0-9]+$/);

      await page.goto(ctx.frontendUrl + '/categories');
      await expect(page.locator('text=Updated Category Name')).toBeVisible({ timeout: 15000 });
    });

    test('toggle category active status', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('h1:has-text("Categories")', { timeout: 15000 });

      const toggleButtons = page.locator('button:has-text("Yes")').or(page.locator('button:has-text("No")'));
      const firstToggle = toggleButtons.first();
      const initialText = await firstToggle.textContent();
      // ActiveBadge renders a lucide-solid icon as the first child — make
      // sure the toggle is still a <button> with an inline svg child.
      await expect(firstToggle.locator('svg').first()).toBeVisible();
      await firstToggle.click();
      await page.waitForTimeout(500);
      const newText = await firstToggle.textContent();
      expect(newText).not.toEqual(initialText);
      // After toggle, the icon should still be present.
      await expect(firstToggle.locator('svg').first()).toBeVisible();
    });

    test('delete category with confirmation', async ({ page }) => {
      await page.goto(ctx.frontendUrl + '/categories');
      await page.waitForLoadState('networkidle');
      await page.waitForSelector('h1:has-text("Categories")', { timeout: 15000 });

      const rows = page.locator('tbody tr');
      const count = await rows.count();
      if (count === 0) return;

      await page.locator('button:has-text("Delete")').first().click();
      await page.getByTestId('confirm-dialog-confirm').click();
      await page.waitForTimeout(1000);
    });

    test('selected media block renders with image when media assigned', async ({ page }) => {
      const tenantId = getTenantId();
      if (!tenantId) test.skip();

      const pb = await getAdminPb();

      const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const pngBuffer = Buffer.from(pngBase64, 'base64');
      const filename = `cat-media-test-${Date.now()}.png`;

      const form = new FormData();
      form.append('file', new File([pngBuffer], filename, { type: 'image/png' }));
      form.append('filename', filename);
      form.append('original_name', filename);
      form.append('mime_type', 'image/png');
      form.append('size', String(pngBuffer.length));
      form.append('width', '1');
      form.append('height', '1');
      form.append('usage_count', '0');
      form.append('tenant', tenantId);
      const mediaRecord = await pb.collection('media').create(form);

      const uniqueSlug = `cat-with-media-${Date.now()}`;
      const category = await pb.collection('categories').create({
        tenant: tenantId,
        name: 'Category With Media',
        slug: uniqueSlug,
        description: 'Has an image assigned',
        active: true,
        sort_order: 1,
        media: mediaRecord.id,
      });

      await page.goto(`${ctx.frontendUrl}/categories/${category.id}`);
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      const block = page.locator('[data-testid="cat-selected-media"]');
      await expect(block).toBeVisible({ timeout: 10000 });

      const box = await block.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(80);

      const img = block.locator('img');
      await expect(img).toBeVisible({ timeout: 10000 });

      await page.screenshot({
        path: 'test-results/edit-category-selected-media.png',
        fullPage: true,
      });
    });

    test('selected media block stays tall when image fails to load', async ({ page }) => {
      const tenantId = getTenantId();
      if (!tenantId) test.skip();

      const pb = await getAdminPb();

      const pngBase64 = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const pngBuffer = Buffer.from(pngBase64, 'base64');
      const filename = `cat-broken-media-${Date.now()}.png`;

      const form = new FormData();
      form.append('file', new File([pngBuffer], filename, { type: 'image/png' }));
      form.append('filename', filename);
      form.append('original_name', filename);
      form.append('mime_type', 'image/png');
      form.append('size', String(pngBuffer.length));
      form.append('width', '1');
      form.append('height', '1');
      form.append('usage_count', '0');
      form.append('tenant', tenantId);
      const mediaRecord = await pb.collection('media').create(form);

      const uniqueSlug = `cat-broken-media-${Date.now()}`;
      const category = await pb.collection('categories').create({
        tenant: tenantId,
        name: 'Category Broken Media',
        slug: uniqueSlug,
        description: 'Media file URL will 404',
        active: true,
        sort_order: 1,
        media: mediaRecord.id,
      });

      await page.route('**/api/files/media/**', (route) =>
        route.fulfill({ status: 404, body: 'stubbed' })
      );

      await page.goto(`${ctx.frontendUrl}/categories/${category.id}`);
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      const block = page.locator('[data-testid="cat-selected-media"]');
      await expect(block).toBeVisible({ timeout: 10000 });

      const box = await block.boundingBox();
      expect(box).not.toBeNull();
      expect(box!.height).toBeGreaterThanOrEqual(80);

      const fallback = block.locator('[data-testid="cat-selected-media-fallback"]');
      await expect(fallback).toBeVisible({ timeout: 10000 });
      await expect(fallback).toContainText(filename);

      await page.screenshot({
        path: 'test-results/edit-category-broken-media.png',
        fullPage: true,
      });

      await page.unroute('**/api/files/media/**');
    });

    test('edit category via direct URL pre-populates form fields', async ({ page }) => {
      const tenantId = getTenantId();
      if (!tenantId) test.skip();

      const pb = await getAdminPb();
      const uniqueSlug = `direct-url-edit-${Date.now()}`;
      const originalName = 'Direct URL Edit Source';
      const originalDesc = 'Created for direct-URL edit test';

      const category = await pb.collection('categories').create({
        tenant: tenantId,
        name: originalName,
        slug: uniqueSlug,
        description: originalDesc,
        active: true,
        sort_order: 5,
      });

      await page.goto(`${ctx.frontendUrl}/categories/${category.id}`);
      await page.waitForSelector('#cat-name', { timeout: 15000 });

      await expect(page.locator('h1:has-text("Edit Category")')).toBeVisible();
      await expect(page.locator('#cat-name')).toHaveValue(originalName);
      await expect(page.locator('#cat-slug')).toHaveValue(uniqueSlug);
      await expect(page.locator('#cat-desc')).toHaveValue(originalDesc);

      await expect(page).toHaveScreenshot('categories-edit.png', {
        fullPage: true,
        animations: 'disabled',
        caret: 'hide',
        mask: [page.locator('[data-testid="cat-media-picker"]')],
        maxDiffPixels: 300,
        threshold: 0.2,
      });

      const updatedName = `Direct URL Edit Updated ${Date.now()}`;
      await page.locator('#cat-name').fill(updatedName);
      await page.locator('#cat-desc').fill('Updated via direct URL navigation');
      await page.getByRole('button', { name: 'Save Category' }).click();

      await expect(page.locator('text=Category saved successfully!')).toBeVisible({ timeout: 15000 });
      await expect(page).toHaveURL(/\/categories\/[a-z0-9]+$/);

      await page.goto(`${ctx.frontendUrl}/categories/${category.id}`);
      await page.waitForSelector('#cat-name', { timeout: 15000 });
      await expect(page.locator('#cat-name')).toHaveValue(updatedName);
      await expect(page.locator('#cat-desc')).toHaveValue('Updated via direct URL navigation');
    });

    test('edit category via direct URL with invalid id shows error', async ({ page }) => {
      await page.goto(`${ctx.frontendUrl}/categories/ljp3r9rspje8sgo`);
      await page.waitForSelector('h1:has-text("Edit Category")', { timeout: 15000 }).catch(() => {});

      const errorText = page.locator('.text-red-400, .bg-red-500\\/10');
      await expect(errorText).toBeVisible({ timeout: 10000 });
      await expect(page.locator('#cat-name')).toHaveCount(0);
    });
  });
