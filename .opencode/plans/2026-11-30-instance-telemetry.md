# STJÓRNA Instance Telemetry Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every STJÓRNA instance sends one daily anonymous ping (instance id, version, build, deployment, active users, storage, tenants, products) to RÝNI's `/i/<slug>` endpoint, opt-out at setup and in superuser settings.

**Architecture:** A PocketBase JSVM cron pair (daily + guarded 1-minute boot check) calls `pb_hooks/lib/telemetry.js`, which reads `instance_settings`, computes aggregate counts with SQL, and POSTs to RÝNI via `$http.send`. A superuser-only manual route drives the settings UI and tests. The setup wizard and Instance Settings page write `telemetry_disabled`.

**Tech Stack:** PocketBase v0.40 JSVM hooks/migrations, SolidJS + Tailwind frontend, Vitest (backend integration + real containers), Playwright, Helm, Docker Compose.

**Spec:** `.opencode/plans/2026-11-30-instance-telemetry-design.md`

## Global Constraints

- `pb_hooks/*.pb.js` stays thin; logic lives in `pb_hooks/lib/*.js` and is `require()`d **inside** handlers (loader/executor VM split).
- No `setTimeout`/`setInterval` in the JSVM. Boot ping is a `* * * * *` cron with a 20 h guard.
- New schema goes in a new migration timestamped later than `1796000000`.
- Every custom route is listed in `pb_hooks/lib/routes.js`; `npm run check:hooks` must pass.
- `STJORNA_TELEMETRY` in `0|false|no|off` is the strongest opt-out and wins over the DB flag.
- Tests, CI, and e2e must never send a real ping. `STJORNA_TELEMETRY=0` in every shared container.
- Payload keys are exactly: `instance_id`, `version`, `build`, `deployment`, `activeUsers`, `storageGb`, `tenants`, `products`. No URL, hostname, name, email, tenant name, or per-tenant data.
- i18n strings in en/de/fr for every new UI label.
- Helm values have `additionalProperties: false`; new values need `values.schema.json` entries.
- Commit after each task; run commands from the repo root unless stated.

## Review Focus

1. **RÝNI unreachable / slow / 500** — the ping must time out within 5 s, log, and return `{ok:false}` to the manual route instead of throwing or blocking cron. Test: closed mock port returns 200 `{ok:false}`.
2. **Repeated restarts / pings within 20 h** — no duplicate ping from the boot cron, stable `instance_id`, and a manual ping without `force` is skipped as `recent`. Test: second daily-style ping and non-forced manual ping.
3. **Zero-data instance** — a fresh instance with no media/products/users reports `0` (not `NaN`, `null`, or missing keys). Test: fresh container with tenant only.
4. **Missing version/commit env** — payload degrades to `version:"dev"`, `build:"unknown"` instead of crashing. Test: container started without those envs.
5. **Headless install with no `instance_settings` row** — first ping creates exactly one row; a second ping reuses it and the same id. Test: start without `instance_settings`.
6. **Opt-out precedence** — env kill switch wins over DB enabled; DB disabled wins over configured; each returns a distinct `skipped` reason and sends nothing. Test: per-container env + DB flag.
7. **Failed send must not update `telemetry_last_ping`** — otherwise a broken endpoint suppresses retries for 20 h. Test: failed ping then successful forced ping still occurs; assert timestamp unchanged after failure.

---

### Task 1: Backend telemetry (migration, lib, cron, manual route, integration test)

**Files:**
- Create: `pocketbase/pb_migrations/1797000000_add_instance_telemetry.js`
- Create: `pocketbase/pb_hooks/lib/telemetry.js`
- Create: `pocketbase/pb_hooks/telemetry.pb.js`
- Modify: `pocketbase/pb_hooks/lib/routes.js`
- Create: `pocketbase/tests/telemetry.test.ts`
- Modify: `pocketbase/tests/setup.ts` (shared container env)
- Modify: `frontend/tests/e2e/helpers/global-setup.ts` (e2e container env)

**Interfaces:**
- Consumes: existing `pb_hooks/lib/http.js` helpers (`reply`), `instance_settings` collection, `tenants`, `products`, `media`, `user_tenants` tables.
- Produces:
  - `POST /api/stjorna/telemetry/ping` (superuser auth, optional JSON body `{force?: boolean}`, default `false`) → HTTP 200 body `{ ok: boolean, skipped?: "env"|"disabled"|"not_configured"|"recent", statusCode?: number, error?: string }`.
  - `pb_hooks/lib/telemetry.js` exports `{ DEFAULT_ENDPOINT, runPing(app, opts), pingHandler(e) }`.
  - `runPing(app, { force?: boolean, minIntervalMs?: number })`; `force` bypasses the recent-ping guard, `minIntervalMs` is the alternative explicit guard.
  - `instance_settings` fields: `telemetry_disabled` (bool), `telemetry_instance_id` (text ≤64), `telemetry_last_ping` (date).
  - Env: `STJORNA_TELEMETRY`, `STJORNA_TELEMETRY_ENDPOINT`, `STJORNA_DEPLOYMENT`, `STJORNA_VERSION`, `STJORNA_COMMIT`.

- [ ] **Step 1: Write the failing integration test**

Create `pocketbase/tests/telemetry.test.ts`. It starts **three** throwaway PB containers on `18097`/`18098`/`18099` with `--network=host` and a Node mock server, so no ping leaves the machine. Containers, in order:

**A (main)** — `-e STJORNA_VERSION=v9.9.9-test -e STJORNA_COMMIT=0123456789abcdef -e STJORNA_DEPLOYMENT=docker -e STJORNA_TELEMETRY_ENDPOINT=http://127.0.0.1:<mockPort>`.
Seed **only** one tenant (no `instance_settings`, no users/products/media). Include these assertions:

```ts
// 1. Headless + zero data: first ping creates the row and reports zeros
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
// exactly one instance_settings row; same id on the next ping

// 2. Seed one user+membership, one product, one media row size:1500000000
//    Second forced ping → activeUsers:1, products:1, storageGb:1.5, same id
expect(received[1]).toEqual({ ...received[0], activeUsers: 1, storageGb: 1.5, products: 1 });

// 3. Non-forced ping right after a success → skipped, no network
expect((await postPing(false)).body).toMatchObject({ ok: true, skipped: 'recent' });
expect(received.length).toBe(2);

// 4. DB opt-out
// PATCH instance_settings {telemetry_disabled: true}
expect((await postPing(true)).body).toMatchObject({ ok: true, skipped: 'disabled' });
expect(received.length).toBe(2);

// 5. Opted back in, but not configured (setup_done false, no tenants)
expect((await postPing(true)).body).toMatchObject({ ok: true, skipped: 'not_configured' });

// 6. Tenant user (still exists) → 403
expect((await postPing(true, tenantUserToken)).status).toBe(403);

// 7. Endpoint down → HTTP 200 {ok:false}, timestamp not advanced
//    restore setup_done true + a tenant, stop the mock, force ping,
//    compare telemetry_last_ping before/after; restart the mock,
//    force ping again → {ok:true, statusCode:204}
```

**B (env kill switch)** — `-e STJORNA_TELEMETRY=0 -e STJORNA_TELEMETRY_ENDPOINT=http://127.0.0.1:<mockPort>`, one tenant seeded. Force ping → `{ok:true, skipped:"env"}`, mock received nothing.

**C (missing stamp envs)** — no `STJORNA_VERSION`/`STJORNA_COMMIT`/`STJORNA_DEPLOYMENT`, one tenant + `instance_settings {setup_done:true}`, mock endpoint. Force ping → `version:"dev"`, `build:"unknown"`, `deployment:"bare"`.

Read the instance id back from the PB API after the first ping in A and assert only one `instance_settings` row exists.

- [ ] **Step 2: Run it to verify it fails**

```bash
docker build -t localhost/stjorna-pocketbase:test pocketbase
cd pocketbase && npx vitest run tests/telemetry.test.ts
```

Expected: FAIL — `POST /api/stjorna/telemetry/ping` returns 404 (or the mock receives nothing).

- [ ] **Step 3: Add the migration**

Create `pocketbase/pb_migrations/1797000000_add_instance_telemetry.js` following the `migrate((app) => ..., (app) => ...)` + `addFields` pattern of `1780001000_schema_cleanup.js` (but only additive; no drop). Add:

```js
new BoolField({ name: "telemetry_disabled" }),
new TextField({ name: "telemetry_instance_id", max: 64 }),
new DateField({ name: "telemetry_last_ping" }),
```

Skip fields that already exist (idempotent). Rollback is best-effort and may drop them.

- [ ] **Step 4: Implement `pb_hooks/lib/telemetry.js`**

Exact shape:

```js
var DEFAULT_ENDPOINT = "https://stats.secanis.ch/i/zw8btpsm";
var BOOT_GUARD_MS = 20 * 60 * 60 * 1000;

function envKilled() {}            // $os.getenv("STJORNA_TELEMETRY") in 0|false|no|off
function endpoint() {}             // $os.getenv("STJORNA_TELEMETRY_ENDPOINT") || DEFAULT_ENDPOINT
function findSettings(app) {}      // findRecordsByFilter("instance_settings", "", "", 1, 0)[0] || null
function ensureSettings(app, create) {} // find-or-create exactly one record
function instanceId(app) {}        // ensureSettings(true), reuse or $security.randomStringWithAlphabet(32, "0123456789abcdef"), save
function isConfigured(app) {}      // settings.setup_done === true || tenants count > 0
function counts(app) {}            // one SQL query → {activeUsers, mediaBytes, tenants, products}
function payload(app, id) {}       // version/build/deployment + counts
function sendPing(body) {}         // $http.send 5s, returns {ok, statusCode, error?}
function runPing(app, opts) {}     // returns {ok, skipped?, statusCode?, error?}
function pingHandler(e) {}         // readJsonBody(e).force, runPing($app, {force}), reply(e, 200, result, true)
module.exports = { DEFAULT_ENDPOINT, runPing, pingHandler };
```

Values:
- `version` = `$os.getenv("STJORNA_VERSION") || "dev"` (keep leading `v`).
- `build` = first 7 chars of `$os.getenv("STJORNA_COMMIT")` or `"unknown"`.
- `deployment` = `$os.getenv("STJORNA_DEPLOYMENT")` || (`$os.getenv("KUBERNETES_SERVICE_HOST")` ? `"helm"` : `"bare"`).
- `activeUsers` = `COUNT(DISTINCT "user")` from `user_tenants`; `mediaBytes` = `COALESCE(SUM(size),0)` from `media`; `tenants`/`products` = `COUNT(*)`.
- `storageGb` = `Math.round(mediaBytes / 1e9 * 100) / 100`.
- Use one `new DynamicModel({ activeUsers: 0, mediaBytes: 0, tenants: 0, products: 0 })` with `.one(...)`; never load media rows into JS.
- `runPing` order: env → settings (`telemetry_disabled`) → configured → recent guard (`opts.force` bypasses; else `opts.minIntervalMs` or 24 h against `telemetry_last_ping`) → id → payload → send. Only a successful send (`statusCode === 204`) sets `telemetry_last_ping` and saves.
- Wrap every DB/save/HTTP operation in try/catch; log with `$app.logger().warn("stjorna-telemetry", "error", String(err))`; never throw to a handler or cron.
- `skipped` strings exactly: `env`, `disabled`, `not_configured`, `recent`.

- [ ] **Step 5: Register cron jobs and the manual route**

Create `pocketbase/pb_hooks/telemetry.pb.js`:

```js
cronAdd("stjorna_telemetry_daily", "17 4 * * *", () => {
    require(`${__hooks}/lib/telemetry.js`).runPing($app, { force: true });
});
cronAdd("stjorna_telemetry_boot", "* * * * *", () => {
    require(`${__hooks}/lib/telemetry.js`).runPing($app, { minIntervalMs: 20 * 60 * 60 * 1000 });
});
routerAdd("POST", "/api/stjorna/telemetry/ping", (e) => {
    require(`${__hooks}/lib/telemetry.js`).pingHandler(e);
}, $apis.requireSuperuserAuth());
```

Add the route to `pb_hooks/lib/routes.js` with `method: "POST"`, `tier: "Admin"`, `auth: "superuser"`, `doc.responses` for 200/403, and request body `{force: boolean}`.

- [ ] **Step 6: Disable telemetry in existing test containers**

- `pocketbase/setup.ts`: add `-e STJORNA_TELEMETRY=0 ` to the shared `docker run` command.
- `frontend/tests/e2e/helpers/global-setup.ts`: add `-e STJORNA_TELEMETRY=0 ` to the e2e `docker run` command.

- [ ] **Step 7: Rebuild and run**

```bash
docker build -t localhost/stjorna-pocketbase:test pocketbase
cd pocketbase && npx vitest run tests/telemetry.test.ts && npm run check:hooks
```

Expected: all telemetry tests PASS; `check:hooks` prints no mismatch.

- [ ] **Step 8: Commit**

```bash
git add pocketbase/pb_migrations/1797000000_add_instance_telemetry.js \
  pocketbase/pb_hooks/lib/telemetry.js pocketbase/pb_hooks/telemetry.pb.js \
  pocketbase/pb_hooks/lib/routes.js pocketbase/tests/telemetry.test.ts \
  pocketbase/setup.ts frontend/tests/e2e/helpers/global-setup.ts
git commit -m "feat(telemetry): anonymous instance ping with opt-out"
```

---

### Task 2: Packaging — image stamp, compose, Helm

**Files:**
- Modify: `pocketbase/Dockerfile:52-54`
- Modify: `.github/workflows/release.yml:194-203`
- Modify: `docker-compose.yml` (pocketbase environment block)
- Modify: `helm/stjorna/values.yaml` (pocketbase section)
- Modify: `helm/stjorna/values.schema.json`
- Modify: `helm/stjorna/templates/pocketbase-deployment.yaml`
- Modify: `helm/stjorna/README.md` (values table)

**Interfaces:**
- Produces: PB image exposes `STJORNA_COMMIT`; compose/Helm expose `STJORNA_TELEMETRY` and `STJORNA_DEPLOYMENT`; Helm values `pocketbase.telemetry.enabled` (bool, default `true`) and `pocketbase.deployment` (string, default `helm`).

- [ ] **Step 1: Stamp the commit into the PB image**

In `pocketbase/Dockerfile`, after `ARG STJORNA_VERSION=dev`:
```dockerfile
ARG STJORNA_COMMIT=local
ENV STJORNA_VERSION=${STJORNA_VERSION} STJORNA_COMMIT=${STJORNA_COMMIT}
```
(replacing the existing single `ENV STJORNA_VERSION=...`).

- [ ] **Step 2: Pass the commit for both images**

In `.github/workflows/release.yml` build-args, replace the frontend-only conditional with:
```yaml
STJORNA_VERSION=${{ needs.resolve.outputs.tag }}
STJORNA_COMMIT=${{ github.sha }}
```
Update the comment: both images now get the commit.

- [ ] **Step 3: Verify the image env**

```bash
docker build --build-arg STJORNA_VERSION=v9.9.9-test --build-arg STJORNA_COMMIT=abcdef1234 \
  -t stjorna-pb-telemetry-check pocketbase
docker run --rm --entrypoint sh stjorna-pb-telemetry-check -c 'printf "%s|%s\n" "$STJORNA_VERSION" "$STJORNA_COMMIT"'
```

Expected: `v9.9.9-test|abcdef1234`.

- [ ] **Step 4: Compose env**

Add to the pocketbase environment block (with a comment that absence means enabled):
```yaml
- STJORNA_TELEMETRY=${STJORNA_TELEMETRY:-}
- STJORNA_DEPLOYMENT=${STJORNA_DEPLOYMENT:-docker}
```

- [ ] **Step 5: Helm values + schema + template**

`values.yaml` under `pocketbase:`:
```yaml
  # -- Anonymous instance telemetry (RÝNI). Sends one daily ping with the
  # instance id, version, commit, deployment, aggregate user/tenant/product
  # counts and media storage. No names, URLs or catalogue data. Set to
  # false for STJORNA_TELEMETRY=0.
  telemetry:
    enabled: true
  # -- Deployment kind reported in the telemetry ping.
  deployment: helm
```

`values.schema.json` under `properties.pocketbase.properties`: add `telemetry` (`{type:"object", additionalProperties:false, properties:{enabled:{type:"boolean"}}, required:["enabled"]}`) and `deployment` (`{type:"string", minLength:1}`). Add both names to `properties.pocketbase.required` (that array already lists every sibling).

`pocketbase-deployment.yaml` env:
```yaml
            - name: STJORNA_TELEMETRY
              value: {{ if .Values.pocketbase.telemetry.enabled }}"1"{{ else }}"0"{{ end }}
            - name: STJORNA_DEPLOYMENT
              value: {{ .Values.pocketbase.deployment | quote }}
```

- [ ] **Step 6: Helm README row**

Add to the values table in `helm/stjorna/README.md`:
`| `pocketbase.telemetry.enabled` | `true` | Send anonymous instance telemetry to RÝNI. `false` sets `STJORNA_TELEMETRY=0`. |`
`| `pocketbase.deployment` | `helm` | Value reported as the deployment kind in the telemetry ping. |`

- [ ] **Step 7: Verify**

```bash
docker compose config >/dev/null && echo compose-ok
make lint-helm
helm template stjorna helm/stjorna --set pocketbase.telemetry.enabled=false | grep -A1 STJORNA_TELEMETRY
```

Expected: `compose-ok`, helm lint passes, rendered env is `"0"`.

- [ ] **Step 8: Commit**

```bash
git add pocketbase/Dockerfile .github/workflows/release.yml docker-compose.yml \
  helm/stjorna/values.yaml helm/stjorna/values.schema.json \
  helm/stjorna/templates/pocketbase-deployment.yaml helm/stjorna/README.md
git commit -m "feat(telemetry): stamp commit and wire env in compose/helm"
```

---

### Task 3: Superuser Instance Settings card + e2e

**Files:**
- Modify: `frontend/src/pages/InstanceSettings.tsx`
- Modify: `frontend/src/i18n/en.ts`, `de.ts`, `fr.ts`
- Create: `frontend/tests/e2e/instance-telemetry.spec.ts`

**Interfaces:**
- Consumes: `POST /api/stjorna/telemetry/ping` (Task 1), `instance_settings` fields (Task 1).
- Produces: `/settings/general` renders a card with toggle, instance id, last ping, "Send test ping".

- [ ] **Step 1: Write the failing e2e test**

Create `frontend/tests/e2e/instance-telemetry.spec.ts`:

```ts
test('superuser can disable telemetry and it persists', async ({ page }) => {
  // loginAsAdmin, goto /settings/general, wait for h1
  // expect text 'Anonymous usage statistics'
  // toggle off via role checkbox name 'Send anonymous usage statistics'
  // wait for text 'saved' (or the card's status line)
  // reload, expect checkbox unchecked
  // API: GET instance_settings (admin token) → telemetry_disabled === true
});

test('instance id is shown once a ping has run', async ({ page }) => {
  // assert 32-hex text visible after enabling + clicking 'Send test ping'
});
```

Because e2e runs with `STJORNA_TELEMETRY=0`, the manual ping returns `{ok:true, skipped:"env"}`; the second test may assert the id shown from the record instead of a successful send. Keep the second test to "instance id row exists / placeholder when empty", not a real network ping.

- [ ] **Step 2: Run it, expect failure**

```bash
cd frontend && npx playwright test tests/e2e/instance-telemetry.spec.ts
```

Expected: FAIL — no "Anonymous usage statistics" text.

- [ ] **Step 3: Implement the card**

In `InstanceSettings.tsx`:
- Load `instance_settings` with `pb.collection('instance_settings').getList(1, 1)`; if empty, treat as enabled and id/`lastPing` empty.
- Signals: `telemetryEnabled` (default `true`), `telemetryInstanceId`, `telemetryLastPing`, `telemetryStatus`.
- Checkbox bound to `telemetryEnabled`; on change immediately save:
  find-first-or-create the record, then `update({ telemetry_disabled: !enabled })`.
- "Send test ping" button: `pb.send('/api/stjorna/telemetry/ping', { method: 'POST', body: { force: true } })`; show `ok`/`skipped`/`error`.
- Show `telemetry_instance_id` in a read-only `<code>` with copy button, and formatted `telemetry_last_ping` or "Never".
- Note: env `STJORNA_TELEMETRY=0` overrides the toggle (plain text).

i18n keys (en / de / fr) under `instanceSettings`:

| key | en | de | fr |
|---|---|---|---|
| `telemetryTitle` | Anonymous usage statistics | Anonyme Nutzungsstatistik | Statistiques d'utilisation anonymes |
| `telemetryDescription` | One daily ping with this instance's version, commit, deployment type and aggregate counts (users, tenants, products, media storage). No names, URLs or catalogue data. | Ein täglicher Ping mit Version, Commit, Deployment-Art und aggregierten Zahlen (Benutzer, Tenants, Produkte, Medienspeicher). Keine Namen, URLs oder Katalogdaten. | Un ping quotidien avec la version, le commit, le type de déploiement et des compteurs agrégés (utilisateurs, tenants, produits, stockage). Aucun nom, URL ou donnée de catalogue. |
| `telemetryEnabled` | Send anonymous usage statistics | Anonyme Nutzungsstatistik senden | Envoyer des statistiques d'utilisation anonymes |
| `telemetryInstanceId` | Instance ID | Instanz-ID | ID d'instance |
| `telemetryLastPing` | Last ping | Letzter Ping | Dernier ping |
| `telemetryNever` | Never | Nie | Jamais |
| `telemetrySendTest` | Send test ping | Test-Ping senden | Envoyer un ping de test |
| `telemetryTestOk` | Ping sent. | Ping gesendet. | Ping envoyé. |
| `telemetryTestSkipped` | Ping skipped: {{reason}} | Ping übersprungen: {{reason}} | Ping ignoré : {{reason}} |
| `telemetryEnvOverride` | STJORNA_TELEMETRY=0 disables telemetry regardless of this setting. | STJORNA_TELEMETRY=0 deaktiviert die Telemetrie unabhängig von dieser Einstellung. | STJORNA_TELEMETRY=0 désactive la télémétrie indépendamment de ce réglage. |

- [ ] **Step 4: Run e2e, typecheck, lint**

```bash
cd frontend && npx playwright test tests/e2e/instance-telemetry.spec.ts
cd frontend && npm run typecheck && npm run lint
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/InstanceSettings.tsx frontend/src/i18n \
  frontend/tests/e2e/instance-telemetry.spec.ts
git commit -m "feat(telemetry): superuser opt-out card"
```

---

### Task 4: Setup wizard opt-in checkbox + e2e

**Files:**
- Modify: `frontend/src/pages/Setup.tsx`
- Modify: `frontend/src/i18n/en.ts`, `de.ts`, `fr.ts`
- Modify: `frontend/tests/e2e/setup-storage.spec.ts` (or a new `setup-telemetry.spec.ts`)

**Interfaces:**
- Consumes: `instance_settings.telemetry_disabled` (Task 1).
- Produces: link step shows a checked-by-default checkbox and writes `telemetry_disabled: !checked` with `setup_done: true`.

- [ ] **Step 1: Write the failing e2e test**

Using the `setup-storage.spec.ts` pattern (`setSetupDone(false)`, login, storage → Continue, tenant step name/slug), add:

```ts
test('setup link step defaults telemetry on and persists opt-out', async ({ page, request }) => {
  // walk wizard to the link step
  const checkbox = page.getByRole('checkbox', { name: /anonymous usage statistics/i });
  await expect(checkbox).toBeChecked();
  await checkbox.uncheck();
  // fill both tenant-admin password fields with a 10+ char password
  // click 'Complete Setup'
  // wait for done text
  // API: GET instance_settings → telemetry_disabled === true
});
```

Restore `setup_done` in `afterEach` as the existing spec does. Use a unique tenant slug (`e2e-telemetry-<rand>`).

- [ ] **Step 2: Run it, expect failure**

```bash
cd frontend && npx playwright test tests/e2e/setup-storage.spec.ts -g "telemetry"
```

Expected: FAIL — no checkbox.

- [ ] **Step 3: Implement**

In `Setup.tsx`:
- `const [telemetryEnabled, setTelemetryEnabled] = createSignal(true);`
- In the `link` step form, before the submit button, render a checkbox with `checked={telemetryEnabled()}` and the hint; include `id="telemetry-enabled"`.
- In `handleLinkAdmin`, add `telemetry_disabled: !telemetryEnabled()` to **both** the `update` and `create` payloads where `setup_done: true` is written.

i18n under `setup`:

| key | en | de | fr |
|---|---|---|---|
| `telemetryLabel` | Send anonymous usage statistics | Anonyme Nutzungsstatistik senden | Envoyer des statistiques d'utilisation anonymes |
| `telemetryHint` | Version, commit, deployment type and aggregate counts. No names, URLs or catalogue data. | Version, Commit, Deployment-Art und aggregierte Zahlen. Keine Namen, URLs oder Katalogdaten. | Version, commit, type de déploiement et compteurs agrégés. Aucun nom, URL ou donnée de catalogue. |

- [ ] **Step 4: Run test + typecheck**

```bash
cd frontend && npx playwright test tests/e2e/setup-storage.spec.ts -g "telemetry"
cd frontend && npm run typecheck
```

Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/Setup.tsx frontend/src/i18n \
  frontend/tests/e2e/setup-storage.spec.ts
git commit -m "feat(telemetry): setup wizard opt-in checkbox"
```

---

### Task 5: Documentation

**Files:**
- Create: `site/src/content/docs/docs/telemetry.md`
- Modify: `site/astro.config.mjs` (sidebar)
- Modify: `README.md`
- Modify: `site/src/content/docs/docs/configuration.md` (env var rows)

**Interfaces:**
- Consumes: final payload, env vars, UI locations from Tasks 1–4.

- [ ] **Step 1: Write the docs page**

`telemetry.md` must state: one ping per day (04:17 UTC) plus a boot ping when the last one is >20 h old; exact payload example; `activeUsers` = users with tenant access; `storageGb` = media bytes; no names/URLs/emails/tenant names/product data; how to disable (setup checkbox, `/settings/general`, `STJORNA_TELEMETRY=0`, Helm `pocketbase.telemetry.enabled=false`); the instance id is random and appears in the settings card; RÝNI keeps the data on `stats.secanis.ch`; deletion request = quote the instance id. Note that the RÝNI site declares `build`, `storageGb`, `tenants` and `products` as extra fields (an operator step on the RÝNI side).

- [ ] **Step 2: Sidebar + README + configuration**

- Add `{ slug: 'docs/telemetry', label: 'Telemetry' }` to the Guides section in `site/astro.config.mjs`.
- In `README.md`, add a short **Telemetry** subsection linking to the docs page and naming `STJORNA_TELEMETRY=0`.
- In `configuration.md`, add `STJORNA_TELEMETRY`, `STJORNA_TELEMETRY_ENDPOINT`, `STJORNA_DEPLOYMENT` rows (defaults, accepted values).

- [ ] **Step 3: Build the docs site**

```bash
cd site && npm run build
```

Expected: build succeeds, `telemetry` page emitted.

- [ ] **Step 4: Commit**

```bash
git add site/src/content/docs/docs/telemetry.md site/astro.config.mjs README.md \
  site/src/content/docs/docs/configuration.md
git commit -m "docs(telemetry): what is sent and how to opt out"
```

---

## Final verification (after all tasks)

```bash
cd pocketbase && npm run check:hooks
docker build -t localhost/stjorna-pocketbase:test pocketbase
cd pocketbase && npx vitest run tests/telemetry.test.ts tests/openapi.test.ts
cd frontend && npm run typecheck && npm run lint
cd frontend && npx playwright test tests/e2e/instance-telemetry.spec.ts tests/e2e/setup-storage.spec.ts
make lint-helm
cd site && npm run build
```

Expected: all pass. No test/e2e run contacts `stats.secanis.ch` (shared containers carry `STJORNA_TELEMETRY=0`; the telemetry test uses a local mock).
