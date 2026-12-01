import { test, expect, getContext } from './helpers/test-context';
import PocketBase from 'pocketbase';

// The `pb` export from global-setup only exists in Playwright's main process,
// so the API assertions below build their own superuser client — same pattern
// as tenant-stats.spec.ts and friends.
async function adminPb(pbUrl: string, email: string, password: string): Promise<PocketBase> {
  const client = new PocketBase(pbUrl);
  await client.collection('_superusers').authWithPassword(email, password);
  return client;
}

test.describe('Instance telemetry settings', () => {
  test('superuser can disable telemetry and it persists', async ({ page }) => {
    const ctx = getContext(page);
    await ctx.loginAsAdmin();

    await page.goto(ctx.frontendUrl + '/settings/general');
    await expect(page.getByRole('heading', { name: 'General Settings' })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Anonymous usage statistics' })).toBeVisible();

    const checkbox = page.getByRole('checkbox', { name: 'Send anonymous usage statistics' });
    await expect(checkbox).toBeChecked();
    await checkbox.uncheck();

    // The card's own status line confirms the save, not the app-name form's.
    await expect(page.getByText('saved')).toBeVisible();

    await page.reload();
    await expect(page.getByRole('checkbox', { name: 'Send anonymous usage statistics' })).not.toBeChecked();

    // The opt-out must be persisted to instance_settings, not just the UI.
    const pb = await adminPb(ctx.pbUrl, ctx.credentials.adminEmail, ctx.credentials.adminPassword);
    const list = await pb.collection('instance_settings').getList(1, 1);
    expect(list.items.length).toBeGreaterThan(0);
    expect(list.items[0].telemetry_disabled).toBe(true);
  });

  test('instance id row shows a placeholder when no ping has run', async ({ page }) => {
    const ctx = getContext(page);
    await ctx.loginAsAdmin();

    await page.goto(ctx.frontendUrl + '/settings/general');
    await expect(page.getByRole('heading', { name: 'General Settings' })).toBeVisible();

    // The row must exist and show the visible empty-state placeholder (the
    // e2e container runs with STJORNA_TELEMETRY=0, so no ping can generate
    // an instance id). Never assert a generated 32-hex id here.
    await expect(page.getByText('Instance ID', { exact: true })).toBeVisible();
    await expect(page.getByText('— None —')).toBeVisible();
    await expect(page.getByText('Last ping')).toBeVisible();
    await expect(page.getByText('Never')).toBeVisible();
  });

  test('rotating the instance id persists a new random id', async ({ page }) => {
    const ctx = getContext(page);
    await ctx.loginAsAdmin();

    await page.goto(ctx.frontendUrl + '/settings/general');
    await expect(page.getByRole('heading', { name: 'General Settings' })).toBeVisible();

    // Start from a disabled state: rotation is an explicit report action and
    // must re-enable telemetry on its own.
    const checkbox = page.getByRole('checkbox', { name: 'Send anonymous usage statistics' });
    if (await checkbox.isChecked()) {
      await checkbox.uncheck();
      await expect(page.getByText('saved')).toBeVisible();
    }
    await expect(checkbox).not.toBeChecked();

    page.once('dialog', (dialog) => dialog.accept());
    await page.getByRole('button', { name: 'Rotate instance ID' }).click();
    await expect(page.getByText('Instance ID rotated.')).toBeVisible();
    await expect(checkbox).toBeChecked();

    const pb = await adminPb(ctx.pbUrl, ctx.credentials.adminEmail, ctx.credentials.adminPassword);
    const list = await pb.collection('instance_settings').getList(1, 1);
    const id = String(list.items[0].telemetry_instance_id || '');
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(list.items[0].telemetry_disabled).toBe(false);

    await page.reload();
    await expect(page.locator('code', { hasText: id })).toBeVisible();
    await expect(page.getByRole('checkbox', { name: 'Send anonymous usage statistics' })).toBeChecked();
  });
});
