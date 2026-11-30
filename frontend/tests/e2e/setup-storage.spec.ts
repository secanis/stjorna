import { APIRequestContext, Page } from '@playwright/test';
import { test, expect, getContext, TestContext } from './helpers/test-context';

/**
 * Setup wizard — storage step.
 *
 * T-04.2: these tests used to probe the PB v0.22 `/api/admins` endpoint to
 * decide whether the wizard was reachable and self-skipped on v0.40 (404).
 * They now drive the wizard through the real state:
 *
 *   - GET /api/stjorna/setup-status reports `superuserExists` / `setupDone`.
 *   - The e2e global setup always creates a superuser and marks setup as
 *     done, and the wizard redirects to /login while `setupDone` is true.
 *     Each test therefore flips `instance_settings.setup_done` to false
 *     (as the superuser), walks step 1 in *login* mode with the existing
 *     superuser, and restores the flag afterwards so the other specs keep
 *     seeing a configured instance.
 */

async function superuserToken(ctx: TestContext, request: APIRequestContext): Promise<string> {
  const res = await request.post(ctx.pbUrl + '/api/collections/_superusers/auth-with-password', {
    data: { identity: ctx.credentials.adminEmail, password: ctx.credentials.adminPassword },
  });
  expect(res.ok(), 'superuser login for setup_done toggling').toBeTruthy();
  return (await res.json()).token as string;
}

async function setSetupDone(ctx: TestContext, request: APIRequestContext, value: boolean): Promise<void> {
  const token = await superuserToken(ctx, request);
  const headers = { Authorization: token };
  const list = await request.get(ctx.pbUrl + '/api/collections/instance_settings/records?perPage=1', { headers });
  expect(list.ok()).toBeTruthy();
  const items = (await list.json()).items as Array<{ id: string }>;
  if (items.length > 0) {
    const res = await request.patch(ctx.pbUrl + '/api/collections/instance_settings/records/' + items[0].id, {
      headers,
      data: { setup_done: value },
    });
    expect(res.ok()).toBeTruthy();
  } else {
    const res = await request.post(ctx.pbUrl + '/api/collections/instance_settings/records', {
      headers,
      data: { setup_done: value },
    });
    expect(res.ok()).toBeTruthy();
  }
  const status = await request.get(ctx.pbUrl + '/api/stjorna/setup-status');
  expect((await status.json()).setupDone).toBe(value);
}

/** Step 1 (login mode, a superuser already exists) → storage step. */
async function openStorageStep(page: Page, ctx: TestContext): Promise<void> {
  await page.goto(ctx.frontendUrl + '/setup');
  await expect(page.locator('h1:has-text("STJÓRNA")')).toBeVisible({ timeout: 15000 });
  // Login mode: no "Confirm password" / "Setup token" fields.
  await expect(page.getByText('Log in with the PocketBase superuser that already exists')).toBeVisible();
  await page.locator('input[type="email"]').fill(ctx.credentials.adminEmail);
  await page.locator('input[type="password"]').first().fill(ctx.credentials.adminPassword);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await expect(page.locator('text=Local filesystem')).toBeVisible({ timeout: 30000 });
}

test.describe('Setup wizard storage step', () => {
  let ctx: TestContext;

  test.beforeEach(async ({ page, request }) => {
    ctx = getContext(page);
    const status = await request.get(ctx.pbUrl + '/api/stjorna/setup-status');
    expect(status.status()).toBe(200);
    const body = await status.json();
    // The wizard's login mode needs an existing superuser.
    expect(body.superuserExists).toBe(true);
    await setSetupDone(ctx, request, false);
  });

  test.afterEach(async ({ request }) => {
    await setSetupDone(ctx, request, true);
  });

  test('storage step is reachable after superuser login', async ({ page }) => {
    await openStorageStep(page, ctx);
    await expect(page.locator('text=Local filesystem')).toBeVisible();
    await expect(page.locator('text=S3 (or S3-compatible)')).toBeVisible();
  });

  test('S3 endpoint is auto-filled from region', async ({ page }) => {
    await openStorageStep(page, ctx);

    await page.locator('text=S3 (or S3-compatible)').click();
    await expect(page.locator('#s3-region')).toBeVisible({ timeout: 5000 });

    await page.locator('#s3-bucket').fill('test-bucket');
    await page.locator('#s3-region').fill('eu-central-1');

    await expect(page.locator('#s3-endpoint')).toHaveValue('https://s3.eu-central-1.amazonaws.com');

    await page.locator('#s3-endpoint').fill('https://custom-endpoint.example.com');
    await expect(page.locator('#s3-endpoint')).toHaveValue('https://custom-endpoint.example.com');

    await page.locator('#s3-region').fill('us-west-2');
    await expect(page.locator('#s3-endpoint')).toHaveValue('https://custom-endpoint.example.com');
  });

  test('Test S3 button is enabled when fields are valid, disabled when not', async ({ page }) => {
    await openStorageStep(page, ctx);

    await page.locator('text=S3 (or S3-compatible)').click();
    await expect(page.locator('#s3-bucket')).toBeVisible({ timeout: 5000 });

    const testBtn = page.locator('[data-testid="s3-test-btn"]');
    await expect(testBtn).toBeDisabled();

    await page.locator('#s3-bucket').fill('test-bucket');
    await page.locator('#s3-region').fill('eu-central-1');
    await page.locator('#s3-access-key').fill('AKIAFAKEKEY');
    await page.locator('#s3-secret-key').fill('fakesecretkey');
    await expect(testBtn).toBeEnabled();

    await page.locator('#s3-bucket').fill('');
    await expect(testBtn).toBeDisabled();
  });

  // The verify step really uploads through PocketBase, so the tests point
  // at an endpoint that can never answer (connection refused on loopback)
  // instead of sending fake credentials to AWS. Against a real AWS
  // endpoint the outcome depends on the bucket name — PocketBase accepts
  // the upload for an existing foreign bucket even with bogus keys — which
  // made the old version of these tests non-deterministic.
  const UNREACHABLE_ENDPOINT = 'http://127.0.0.1:1';

  async function fillS3(page: Page, bucket: string): Promise<void> {
    await page.locator('#s3-bucket').fill(bucket);
    await page.locator('#s3-region').fill('eu-central-1');
    await page.locator('#s3-endpoint').fill(UNREACHABLE_ENDPOINT);
    await page.locator('#s3-access-key').fill('AKIAFAKEKEY');
    await page.locator('#s3-secret-key').fill('fakesecretkey');
  }

  test('Test S3 does not return "not enabled" error and Continue is disabled after failure', async ({ page, request }) => {
    await openStorageStep(page, ctx);

    await page.locator('text=S3 (or S3-compatible)').click();
    await expect(page.locator('#s3-bucket')).toBeVisible({ timeout: 5000 });
    await fillS3(page, 'definitely-does-not-exist-bucket-xyz');

    const continueBtn = page.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueBtn).toBeDisabled();

    const testBtn = page.locator('[data-testid="s3-test-btn"]');
    await expect(testBtn).toBeEnabled();
    await testBtn.click();

    const errorBox = page.locator('[data-testid="s3-test-error"]');
    await expect(errorBox).toBeVisible({ timeout: 30000 });
    const errorText = (await errorBox.textContent()) || '';
    expect(errorText).not.toContain('not enabled');
    expect(errorText).not.toContain('S3 storage filesystem is not enabled');

    await expect(continueBtn).toBeDisabled();

    // A failed check must not leave the instance on the unreachable S3
    // storage, otherwise every later upload fails.
    const token = await superuserToken(ctx, request);
    await expect
      .poll(async () => {
        const res = await request.get(ctx.pbUrl + '/api/settings', { headers: { Authorization: token } });
        return (await res.json()).s3?.enabled;
      }, { timeout: 5000 })
      .toBe(false);
  });

  test('Continue stays disabled until test passes; re-test uses new values', async ({ page }) => {
    await openStorageStep(page, ctx);

    await page.locator('text=S3 (or S3-compatible)').click();
    await expect(page.locator('#s3-bucket')).toBeVisible({ timeout: 5000 });

    const continueBtn = page.getByRole('button', { name: 'Continue', exact: true });
    await expect(continueBtn).toBeDisabled();

    await fillS3(page, 'bucket-v1');

    const testBtn = page.locator('[data-testid="s3-test-btn"]');
    const firstSave = page.waitForRequest((r) => r.url().endsWith('/api/settings') && r.method() === 'PATCH');
    await testBtn.click();
    expect((await firstSave).postData() || '').toContain('bucket-v1');
    await expect(page.locator('[data-testid="s3-test-error"]')).toBeVisible({ timeout: 30000 });
    await expect(continueBtn).toBeDisabled();

    await page.locator('#s3-bucket').fill('bucket-v3');
    await expect(continueBtn).toBeDisabled();

    // Re-test must send the CURRENT form values, not the ones from the
    // first attempt.
    const secondSave = page.waitForRequest((r) => r.url().endsWith('/api/settings') && r.method() === 'PATCH');
    await testBtn.click();
    const body = (await secondSave).postData() || '';
    expect(body).toContain('bucket-v3');
    expect(body).not.toContain('bucket-v1');
    await expect(page.locator('[data-testid="s3-test-error"]')).toBeVisible({ timeout: 30000 });
    await expect(continueBtn).toBeDisabled();
  });
});

test.describe('Setup wizard telemetry opt-in', () => {
  let ctx: TestContext;
  let createdTenantSlug = '';

  test.beforeEach(async ({ page, request }) => {
    ctx = getContext(page);
    createdTenantSlug = '';
    const status = await request.get(ctx.pbUrl + '/api/stjorna/setup-status');
    expect(status.status()).toBe(200);
    const body = await status.json();
    expect(body.superuserExists).toBe(true);
    await setSetupDone(ctx, request, false);
  });

  test.afterEach(async ({ request }) => {
    await setSetupDone(ctx, request, true);

    // The wizard creates a real tenant and a tenant-admin users record. Left
    // behind, they change the counts other specs assert on (Add User
    // dropdown, user-management aggregation). Remove exactly what this test
    // created: memberships → tenant → the admin-email user if it has no
    // memberships left.
    if (!createdTenantSlug) return;
    const token = await superuserToken(ctx, request);
    const headers = { Authorization: token };

    const tenants = await request.get(
      ctx.pbUrl +
        '/api/collections/tenants/records?perPage=10&filter=' +
        encodeURIComponent(`slug="${createdTenantSlug}"`),
      { headers },
    );
    expect(tenants.ok()).toBeTruthy();
    for (const tenant of ((await tenants.json()).items as Array<{ id: string }>)) {
      const links = await request.get(
        ctx.pbUrl +
          '/api/collections/user_tenants/records?perPage=100&filter=' +
          encodeURIComponent(`tenant="${tenant.id}"`),
        { headers },
      );
      expect(links.ok()).toBeTruthy();
      for (const link of ((await links.json()).items as Array<{ id: string }>)) {
        const del = await request.delete(ctx.pbUrl + '/api/collections/user_tenants/records/' + link.id, { headers });
        expect(del.ok()).toBeTruthy();
      }
      const delTenant = await request.delete(ctx.pbUrl + '/api/collections/tenants/records/' + tenant.id, { headers });
      expect(delTenant.ok()).toBeTruthy();
    }

    const users = await request.get(
      ctx.pbUrl +
        '/api/collections/users/records?perPage=10&filter=' +
        encodeURIComponent(`email="${ctx.credentials.adminEmail}"`),
      { headers },
    );
    expect(users.ok()).toBeTruthy();
    for (const user of ((await users.json()).items as Array<{ id: string }>)) {
      const remaining = await request.get(
        ctx.pbUrl +
          '/api/collections/user_tenants/records?perPage=1&filter=' +
          encodeURIComponent(`user="${user.id}"`),
        { headers },
      );
      expect(remaining.ok()).toBeTruthy();
      if (((await remaining.json()).items as Array<{ id: string }>).length === 0) {
        const delUser = await request.delete(ctx.pbUrl + '/api/collections/users/records/' + user.id, { headers });
        expect(delUser.ok()).toBeTruthy();
      }
    }
  });

  test('setup link step defaults telemetry on and persists opt-out', async ({ page, request }) => {
    await openStorageStep(page, ctx);

    // Storage step: accept the local-filesystem default and continue.
    await page.getByRole('button', { name: 'Continue', exact: true }).click();
    await expect(page.getByText('Create your first tenant')).toBeVisible({ timeout: 30000 });

    // Tenant step: unique slug so re-runs against the shared e2e DB don't
    // collide, then continue to the link step.
    const slug = `e2e-telemetry-${Date.now()}`;
    createdTenantSlug = slug;
    await page.locator('input[type="text"]').nth(0).fill('E2E Telemetry');
    await page.locator('input[type="text"]').nth(1).fill(slug);
    await page.getByRole('button', { name: 'Continue', exact: true }).click();

    const checkbox = page.getByRole('checkbox', { name: /anonymous usage statistics/i });
    await expect(checkbox).toBeChecked();
    await checkbox.uncheck();

    // Tenant-admin password: 10+ chars and different from the superuser's.
    const tenantAdminPassword = 'telemetry-tenant-admin-1';
    await page.locator('#user-password').fill(tenantAdminPassword);
    await page.locator('#user-password-confirm').fill(tenantAdminPassword);

    await page.getByRole('button', { name: 'Complete Setup', exact: true }).click();
    await expect(page.getByText('Setup complete!')).toBeVisible({ timeout: 30000 });

    // The opt-out must be persisted to instance_settings.
    const token = await superuserToken(ctx, request);
    const res = await request.get(ctx.pbUrl + '/api/collections/instance_settings/records?perPage=1', {
      headers: { Authorization: token },
    });
    expect(res.ok()).toBeTruthy();
    const items = (await res.json()).items as Array<{ telemetry_disabled?: boolean }>;
    expect(items.length).toBeGreaterThan(0);
    expect(items[0].telemetry_disabled).toBe(true);
  });
});
