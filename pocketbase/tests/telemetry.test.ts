import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { execSync } from 'node:child_process';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import PocketBase from 'pocketbase';

// STJÓRNA instance telemetry (Task 1) — integration test.
//
// Three throwaway PocketBase containers run on --network=host and post to a
// local Node mock server, so no ping ever leaves the machine. The shared
// vitest container (tests/global-setup.ts → ../setup.ts) is untouched; these
// containers bind dedicated host ports (18097/18098/18099) alongside it.

const PB_IMAGE = 'localhost/stjorna-pocketbase:test';
const ADMIN_EMAIL = 'admin@telemetry.test';
const ADMIN_PASSWORD = 'admin12345678test';
const PORT_A = 18097;
const PORT_B = 18098;
const PORT_C = 18099;

const CLI = (() => {
  try {
    execSync('command -v docker', { stdio: 'ignore' });
    return 'docker';
  } catch {
    return 'podman';
  }
})();

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

// --- mock telemetry endpoint -------------------------------------------------
let mock: http.Server | null = null;
let mockPort = 0;
// Response status the mock answers with; flip to exercise non-204 paths.
let mockStatus = 204;
const received: any[] = [];

function startMock(): Promise<void> {
  if (mock) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const srv = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => (body += c));
      req.on('end', () => {
        try {
          received.push(JSON.parse(body || '{}'));
        } catch {
          received.push({});
        }
        res.writeHead(mockStatus);
        res.end();
      });
    });
    srv.on('error', reject);
    // Rebind on the same port across stop/start so the container env stays valid.
    srv.listen(mockPort || 0, '127.0.0.1', () => {
      mock = srv;
      mockPort = (srv.address() as AddressInfo).port;
      resolve();
    });
  });
}

function stopMock(): Promise<void> {
  if (!mock) return Promise.resolve();
  return new Promise((resolve) => {
    mock!.close(() => {
      mock = null;
      resolve();
    });
  });
}

// --- container helpers -------------------------------------------------------
const CONTAINERS: string[] = [];

function rmContainer(name: string): void {
  try {
    execSync(`${CLI} rm -f -v ${name}`, { stdio: 'ignore' });
  } catch {}
}

async function launchPB(name: string, port: number, extraEnv: Record<string, string>): Promise<PocketBase> {
  rmContainer(name);
  CONTAINERS.push(name);
  const envFlags = [
    `-e PB_SUPERUSER_EMAIL=${ADMIN_EMAIL}`,
    `-e PB_SUPERUSER_PASSWORD=${ADMIN_PASSWORD}`,
    `-e PB_HTTP_ADDR=0.0.0.0:${port}`,
    ...Object.entries(extraEnv).map(([k, v]) => `-e ${k}=${JSON.stringify(v)}`),
  ].join(' ');
  execSync(`${CLI} run -d --name ${name} --network=host ${envFlags} ${PB_IMAGE}`, { stdio: 'ignore' });

  const url = `http://127.0.0.1:${port}`;
  const pb = new PocketBase(url);
  const deadline = Date.now() + 300_000;
  let lastErr: unknown = null;
  while (Date.now() < deadline) {
    try {
      await pb.collection('_superusers').authWithPassword(ADMIN_EMAIL, ADMIN_PASSWORD);
      return pb;
    } catch (e) {
      lastErr = e;
      await sleep(500);
    }
  }
  throw new Error(`PB container ${name} not ready after 300s: ${String(lastErr)}`);
}

function cleanupContainers(): void {
  for (const n of CONTAINERS) rmContainer(n);
}

// Wait until just past the next wall-clock minute. Every container's boot cron
// (`* * * * *`) fires at the :00 boundary; waiting here lets it fire once with
// no tenant seeded (→ not_configured, no network, no ping) so a later tick can
// never race the seed→first-ping window and corrupt `received`.
async function waitPastMinuteBoundary(): Promise<void> {
  const now = Date.now();
  const nextMinute = Math.floor(now / 60000) * 60000 + 60000;
  await sleep(nextMinute - now + 1500);
}

async function postPing(port: number, force: boolean, token: string): Promise<{ status: number; body: any }> {
  const res = await fetch(`http://127.0.0.1:${port}/api/stjorna/telemetry/ping`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${token}`,
    },
    body: JSON.stringify({ force }),
  });
  return { status: res.status, body: await res.json().catch(() => null) };
}

describe('STJÓRNA telemetry: POST /api/stjorna/telemetry/ping', () => {
  let pbA: PocketBase;
  let pbB: PocketBase;
  let pbC: PocketBase;

  beforeAll(async () => {
    await startMock();
    const endpoint = `http://127.0.0.1:${mockPort}`;
    const suffix = String(process.pid);
    pbA = await launchPB(`stjorna-telemetry-A-${suffix}`, PORT_A, {
      STJORNA_VERSION: 'v9.9.9-test',
      STJORNA_COMMIT: '0123456789abcdef',
      STJORNA_DEPLOYMENT: 'docker',
      STJORNA_TELEMETRY_ENDPOINT: endpoint,
    });
    pbB = await launchPB(`stjorna-telemetry-B-${suffix}`, PORT_B, {
      STJORNA_TELEMETRY: '0',
      STJORNA_TELEMETRY_ENDPOINT: endpoint,
    });
    pbC = await launchPB(`stjorna-telemetry-C-${suffix}`, PORT_C, {
      STJORNA_TELEMETRY_ENDPOINT: endpoint,
      // The image bakes STJORNA_COMMIT=local (Dockerfile ENV), so empty it to
      // actually exercise the "unknown" build fallback this container asserts.
      STJORNA_COMMIT: '',
    });
    await waitPastMinuteBoundary();
  }, 600_000);

  afterAll(async () => {
    cleanupContainers();
    await stopMock();
  }, 60_000);

  describe('A — main container: zeros, counts, storage, opt-out, endpoint failure', () => {
    let tenantId = '';
    let tenantUserToken = '';

    it('first ping on a headless instance reports zeros and creates one settings row', async () => {
      received.length = 0;
      const tenant = await pbA.collection('tenants').create({
        name: 'Telemetry Tenant',
        slug: 'telemetry-' + Date.now(),
        plan: 'free',
      });
      tenantId = tenant.id;

      const r = await postPing(PORT_A, true, pbA.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body.ok).toBe(true);
      expect(r.body.statusCode).toBe(204);
      expect(received.length).toBe(1);

      expect(received[0]).toEqual({
        instance_id: expect.stringMatching(/^[0-9a-f]{32}$/),
        version: 'v9.9.9-test',
        build: '0123456',
        deployment: 'docker',
        activeUsers: 0,
        storageGb: 0,
        tenants: 1,
        products: 0,
      });
      expect(Object.keys(received[0]).sort()).toEqual([
        'activeUsers', 'build', 'deployment', 'instance_id',
        'products', 'storageGb', 'tenants', 'version',
      ]);

      // exactly one instance_settings row; id reused on the next ping
      const list = await pbA.collection('instance_settings').getList(1, 10);
      expect(list.items.length).toBe(1);
      expect(list.items[0].telemetry_instance_id).toMatch(/^[0-9a-f]{32}$/);
      expect(list.items[0].telemetry_instance_id).toBe(received[0].instance_id);
    });

    it('second forced ping reports seeded counts, same id, storage 1.5', async () => {
      const userEmail = `tel-${Date.now()}@stjorna.test`;
      const userPassword = 'testpassword123456';
      const user = await pbA.collection('users').create({
        email: userEmail,
        password: userPassword,
        passwordConfirm: userPassword,
        name: 'Telemetry User',
      });
      const adminRole = await pbA.collection('roles').getFirstListItem('name="admin"');
      await pbA.collection('user_tenants').create({ user: user.id, tenant: tenantId, role: adminRole.id });
      const userPb = new PocketBase(`http://127.0.0.1:${PORT_A}`);
      await userPb.collection('users').authWithPassword(userEmail, userPassword);
      tenantUserToken = userPb.authStore.token;

      await pbA.collection('products').create({
        tenant: tenantId,
        name: 'Telemetry Product',
        slug: 'tel-prod-' + Date.now(),
        price: 10,
      });
      await pbA.collection('media').create({
        tenant: tenantId,
        filename: 'tel-media.jpg',
        mime_type: 'image/jpeg',
        size: 1500000000,
      });

      const r = await postPing(PORT_A, true, pbA.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body.ok).toBe(true);
      expect(r.body.statusCode).toBe(204);
      expect(received.length).toBe(2);
      expect(received[1]).toEqual({ ...received[0], activeUsers: 1, storageGb: 1.5, products: 1 });
    });

    it('forced ping against a 500 endpoint reports ok:false and does not advance last_ping', async () => {
      const list = await pbA.collection('instance_settings').getList(1, 1);
      const settingsId = list.items[0].id;
      const before = await pbA.collection('instance_settings').getOne(settingsId);
      const lastBefore = before.telemetry_last_ping;

      mockStatus = 500;
      let r;
      try {
        r = await postPing(PORT_A, true, pbA.authStore.token);
      } finally {
        mockStatus = 204;
      }

      expect(r!.status).toBe(200);
      expect(r!.body).toMatchObject({ ok: false, statusCode: 500 });

      const after = await pbA.collection('instance_settings').getOne(settingsId);
      expect(after.telemetry_last_ping).toBe(lastBefore);
    });

    it('non-forced ping right after success is skipped (recent), no network', async () => {
      const before = received.length;
      const r = await postPing(PORT_A, false, pbA.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, skipped: 'recent' });
      expect(received.length).toBe(before);
    });

    it('telemetry_disabled opt-out skips forced pings', async () => {
      const list = await pbA.collection('instance_settings').getList(1, 1);
      await pbA.collection('instance_settings').update(list.items[0].id, { telemetry_disabled: true });
      const before = received.length;
      const r = await postPing(PORT_A, true, pbA.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, skipped: 'disabled' });
      expect(received.length).toBe(before);
    });

    it('opted back in but not configured → not_configured', async () => {
      const list = await pbA.collection('instance_settings').getList(1, 1);
      await pbA.collection('instance_settings').update(list.items[0].id, {
        telemetry_disabled: false,
        setup_done: false,
      });
      await pbA.collection('tenants').delete(tenantId);
      const before = received.length;
      const r = await postPing(PORT_A, true, pbA.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, skipped: 'not_configured' });
      expect(received.length).toBe(before);
    });

    it('tenant user gets 403', async () => {
      const r = await postPing(PORT_A, true, tenantUserToken);
      expect(r.status).toBe(403);
    });

    it('endpoint down → ok:false with timestamp unchanged; restart → 204', async () => {
      const list = await pbA.collection('instance_settings').getList(1, 1);
      const settingsId = list.items[0].id;
      await pbA.collection('instance_settings').update(settingsId, { setup_done: true });
      await pbA.collection('tenants').create({
        name: 'Telemetry Tenant 2',
        slug: 'telemetry2-' + Date.now(),
        plan: 'free',
      });

      const before = await pbA.collection('instance_settings').getOne(settingsId);
      const lastBefore = before.telemetry_last_ping;

      await stopMock();
      const down = await postPing(PORT_A, true, pbA.authStore.token);
      expect(down.status).toBe(200);
      expect(down.body.ok).toBe(false);

      const after = await pbA.collection('instance_settings').getOne(settingsId);
      expect(after.telemetry_last_ping).toBe(lastBefore);

      // A non-forced ping right after a failure is throttled by the
      // last-attempt guard (max of last successful ping and last attempt), so
      // it skips with "recent" instead of re-sending against the dead endpoint.
      const recent = await postPing(PORT_A, false, pbA.authStore.token);
      expect(recent.status).toBe(200);
      expect(recent.body).toMatchObject({ ok: true, skipped: 'recent' });

      await startMock();
      const up = await postPing(PORT_A, true, pbA.authStore.token);
      expect(up.status).toBe(200);
      expect(up.body).toMatchObject({ ok: true, statusCode: 204 });
    });
  });

  describe('B — env kill switch', () => {
    it('forced ping is skipped with env, mock received nothing', async () => {
      received.length = 0;
      await pbB.collection('tenants').create({ name: 'B Tenant', slug: 'b-' + Date.now(), plan: 'free' });
      const r = await postPing(PORT_B, true, pbB.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, skipped: 'env' });
      expect(received.length).toBe(0);
    });
  });

  describe('C — missing stamp envs', () => {
    it('falls back to dev / unknown / bare', async () => {
      received.length = 0;
      await pbC.collection('tenants').create({ name: 'C Tenant', slug: 'c-' + Date.now(), plan: 'free' });
      const list = await pbC.collection('instance_settings').getList(1, 1);
      if (list.items.length > 0) {
        await pbC.collection('instance_settings').update(list.items[0].id, { setup_done: true });
      } else {
        await pbC.collection('instance_settings').create({ setup_done: true });
      }

      const r = await postPing(PORT_C, true, pbC.authStore.token);
      expect(r.status).toBe(200);
      expect(r.body).toMatchObject({ ok: true, statusCode: 204 });
      // Assert on the last received entry: C's boot cron may have fired a
      // harmless ping before this forced one, but the forced ping is always
      // last (after it succeeds the cron guard makes every later tick "recent").
      const last = received[received.length - 1];
      expect(last.version).toBe('dev');
      expect(last.build).toBe('unknown');
      expect(last.deployment).toBe('bare');
    });
  });
});
