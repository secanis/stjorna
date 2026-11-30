# STJÓRNA — instance telemetry (opt-out) — design

Date: 2026-11-30
Status: awaiting approval

## Intent & why

RÝNI gained a native instance-tracking endpoint (`POST /i/<slug>`) that is
built for exactly this: an application reports "I am running, this is my
version, this many people use me" once a day. STJÓRNA will use it to answer a
single question for its maintainer: **how many STJÓRNA instances are running,
and on which versions?**

Matthias chose the opt-out model: telemetry is on unless an admin turns it off.
The setup wizard shows the choice explicitly (checkbox, checked by default) and
the superuser Instance Settings page has a permanent switch. Nothing is sent
before setup is complete.

RÝNI site: `Stjorna`, tracking id/slug `zw8btpsm`, endpoint
`https://stats.secanis.ch/i/zw8btpsm`. RÝNI accepts `instance_id`, `version`,
`activeUsers`, `deployment` plus the declared extras `build` (string) and
`storageGb` (number).

## Goals

1. One daily ping per instance, sent from the PocketBase backend, independent of
   whether anyone has the admin UI open.
2. Payload: stable random instance id, version, build, deployment kind,
   active users, media storage in GB. No URL, hostname, admin name/email, tenant
   names, product data, IP (RÝNI does not store it), or individual user data.
3. Opt-out: setup-wizard checkbox (default checked) + superuser toggle on
   Instance Settings + `STJORNA_TELEMETRY=0` env hard-off for fleets.
4. No ping from a half-configured instance: require a completed wizard **or** at
   least one tenant (covers headless installs that never run the wizard).
5. Failures are logged and swallowed; a ping must never affect app availability
   or block a request for more than a few seconds.
6. Document exactly what is sent and how to disable it.

## Non-goals

- No per-user analytics, no login tracking, no device/browser data.
- No retry queue, no offline buffering, no backoff state machine. Next daily
  run is the retry.
- No telemetry dashboard inside STJÓRNA. The dashboard is RÝNI's job.
- No per-tenant reporting. One ping per instance.
- No new public API for tenants.

## Anti-goals

- Telemetry must never break startup, cron, or a request.
- The instance id must not be derivable from the instance URL, name, or admin.
- Opt-out must be honoured in every path (startup ping, cron, manual ping,
  env override).
- No secret/token in the image or docs: the RÝNI slug is public by design, like
  a page-view tracking id.

## Constraints

- PocketBase v0.40 JSVM hooks: `.pb.js` stays thin, logic lives in
  `pb_hooks/lib/*.js` and is `require()`d inside handlers (loader/executor VM
  split). `$app.db()` raw SQL is available (used in migrations already).
- `cronAdd(id, expr, handler)` and `$http.send(config)` are available;
  `$http.send` throws on timeout/network error and must be wrapped.
- The JSVM has **no `setTimeout`/`setInterval`** (single-threaded handler
  engine). `sleep()` blocks. A "ping shortly after boot" therefore has to be a
  guarded 1-minute cron, not a timer.
- `onServe` is not usable from a hook file in this PB version (see
  `setup.pb.js`); use `onBootstrap`.
- Cron jobs run only under `serve`, so a short-lived CLI invocation
  (`pocketbase superuser upsert` in the entrypoint) never pings.
- `instance_settings` is the existing superuser-only singleton record.
- PB v0.40 auth collection `users` excludes superusers (`_superusers`).
  There is no last-login timestamp, so "active users" needs a definition.
- Helm chart restricts ingress only; egress is open (S3/SMTP/OIDC).
- `pb_hooks/lib/routes.js` must list every custom route; OpenAPI tests fail
  otherwise.
- Schema changes go in a new migration later than `1796000000`.

## Approaches considered

- **A (chosen) — backend cron in a PB hook.** Migration adds telemetry fields to
  `instance_settings`; `pb_hooks/telemetry.pb.js` schedules a daily job and a
  startup ping; logic in `pb_hooks/lib/telemetry.js`. Superuser toggle on the
  existing Instance Settings page. Only approach that can compute stats
  server-side, works headless, and is toggleable in the UI.
- **B — entrypoint cron + wget.** No app code, but cannot read `activeUsers` or
  `storageGb`, cannot be toggled from the UI, and config is env-only. Counts
  "container started", not "app is set up".
- **C — frontend ping when a superuser logs in.** Trivial, but only counts
  instances where an admin recently opened the UI, and moves the endpoint into
  the browser. Wrong data.

## Decisions

### Schema (new migration `1797000000_add_instance_telemetry.js`)

Add to `instance_settings`:

| field | type | notes |
|---|---|---|
| `telemetry_disabled` | BoolField | missing/false = enabled; true = opted out (opt-out semantics) |
| `telemetry_instance_id` | TextField ≤ 64 | 32 hex chars, generated on the first ping |
| `telemetry_last_ping` | DateField | last successful ping, for the UI and startup dedupe |

`telemetry_disabled` (not `telemetry_enabled`) is deliberate: PocketBase returns
`false` for an unset bool, so an `enabled` field cannot distinguish "upgraded
instance, never asked" from "explicitly enabled". With a disabled flag, absent
means enabled, which is exactly the opt-out default for existing installs.

No new collection. `instance_settings` rules stay `null` (superuser-only);
superusers bypass rules, so the frontend can read/write it directly.

### When the ping runs

- On bootstrap: register `cronAdd("stjorna_telemetry", "17 4 * * *", ...)`
  (04:17 UTC, one fixed minute, cheap and predictable).
- On bootstrap: also register `cronAdd("stjorna_telemetry_boot", "* * * * *",
  ...)`. It is a no-op until the last ping is older than 20 h, so:
  - a new/upgraded instance appears within ~1 minute of boot,
  - a box that was down at 04:17 catches up on its next start,
  - repeated restarts within 20 h add no rows.
  Cost is two cheap reads per minute. This replaces the original `setTimeout`
  idea, which the JSVM cannot support.
- Both jobs run only under `serve`; no side effects from CLI commands.
- Daily cadence chosen by Matthias. Because a ping is ~24 h apart, RÝNI's 24 h
  "active" window is fragile to timing jitter; the RÝNI dashboard should use the
  7-day window for daily pings. This is documented for the RÝNI side; STJÓRNA
  always sends `last_seen`-friendly daily pings.
- Skip when any of: the instance is not considered configured, `telemetry_disabled`
  is true, env `STJORNA_TELEMETRY` is `0`/`false`/`no`/`off`, or the instance id
  cannot be created/persisted.

**"Configured" gate.** Pinging only after the wizard would hide headless
installations (compose/Helm with `PB_SUPERUSER_*`, tenants created via the admin
UI/API, wizard never finished). An instance is considered configured when
`instance_settings.setup_done = true` **or** at least one `tenants` row exists.
Creating a tenant requires an authenticated superuser, so this still means "a
real, usable instance", and the count does not lose that slice of the installed
base. If neither is true, nothing is sent.

`instance_settings` may not exist on a headless install. Telemetry creates the
row lazily (instance id + last ping) when it first needs it; the Instance
Settings page creates the row when the admin saves the toggle. Never create
duplicates: find-first, then create.

### Payload

```json
{
  "instance_id": "9f2c...32hex",
  "version": "v3.1.0",
  "build": "abcdef1",
  "deployment": "helm",
  "activeUsers": 7,
  "storageGb": 1.42,
  "tenants": 1,
  "products": 23
}
```

- `instance_id`: `$security.randomStringWithAlphabet(32, "0123456789abcdef")`,
  created on the first enabled ping, persisted in
  `instance_settings.telemetry_instance_id`, then reused forever. Never derived
  from anything identifying. Matches RÝNI's `[A-Za-z0-9_.:-]{8,64}`.
- `version`: `STJORNA_VERSION` env as shipped, including the leading `v`
  (`v3.1.0`), matching the release tag and the About page. `dev` for local
  builds.
- `build`: first 7 characters of `STJORNA_COMMIT` (matching the About page
  display), `unknown` when absent. Requires adding
  `ARG STJORNA_COMMIT=local` / `ENV STJORNA_COMMIT` to
  `pocketbase/Dockerfile` and passing `STJORNA_COMMIT=<sha>` for the
  `pocketbase` image in `.github/workflows/release.yml` (today only the
  frontend image gets it).
- `deployment`: `STJORNA_DEPLOYMENT` env override, else `helm` when
  `KUBERNETES_SERVICE_HOST` is set, `docker` when `/.dockerenv` exists, else
  `bare`. Helm values set `STJORNA_DEPLOYMENT=helm` explicitly; compose sets
  `docker`.
- `activeUsers`: `SELECT COUNT(DISTINCT user) FROM user_tenants` — the number of
  real users with access to at least one tenant. Chosen over total `users`
  because PB v0.40 has no last-login field; "active" here means "has access",
  and that is what the docs will say. Adding login tracking is out of scope.
- `storageGb`: `COALESCE(SUM(size),0) FROM media` divided by 1e9, rounded to 2
  decimals. Media bytes, not SQLite file size. No row scan in JS; one SQL
  aggregate.
- `tenants`: `COUNT(*) FROM tenants`. Single- vs multi-tenant usage.
- `products`: `COUNT(*) FROM products`. Distinguishes a real catalogue from an
  installed-but-unused instance.
- RÝNI site config must declare `tenants` and `products` as `number` extras
  alongside `build` (`string`) and `storageGb` (`number`); undeclared keys are
  dropped at ingest. This is an operator step in the RÝNI dashboard, documented
  in the STJÓRNA telemetry docs page.
- Request: `Content-Type: application/json`, timeout 5 s, body < 1 KB. Any
  non-204 response or thrown error is logged at warn level with the status and
  swallowed.

### Opt-out plumbing

Precedence, strongest first:

1. `STJORNA_TELEMETRY` in {`0`,`false`,`no`,`off`} → the ping function returns
   immediately, in every path (cron, startup, manual).
2. `instance_settings.telemetry_disabled = true` → skipped.
3. Otherwise send.

`STJORNA_TELEMETRY_ENDPOINT` overrides the URL (default
`https://stats.secanis.ch/i/zw8btpsm`). This exists for forks/self-hosted RÝNI
and for tests with a local mock server; it is documented as advanced.

### Setup wizard

In the wizard step that writes `instance_settings` (`Setup.tsx`), add a
checkbox **"Send anonymous usage statistics"**, checked by default, with one
sentence of what is sent. Save writes `telemetry_disabled: !checked` alongside
`setup_done: true`. Because a fresh instance has neither `setup_done` nor a
tenant before the wizard completes, no data leaves it before the admin sees this
checkbox. Headless installs bypass the wizard; for them the docs/values are the
disclosure and the UI/env opt-outs apply.

### Superuser UI

On `/settings/general` (`InstanceSettings.tsx`), add a card
**"Anonymous usage statistics"**:

- toggle: enabled / disabled (reads/writes `telemetry_disabled`);
- read-only instance id with copy button (lets an admin identify their row in
  RÝNI, or ask for deletion);
- "last ping" timestamp (`telemetry_last_ping`, or "never");
- "Send test ping" button hitting the manual route, disabled while telemetry is
  off;
- note that `STJORNA_TELEMETRY=0` overrides the toggle (shown only as text; the
  UI cannot detect the env reliably);
- link to the docs page.

All strings in en/de/fr.

### Manual ping route (for the UI and tests)

`POST /api/stjorna/telemetry/ping`, `$apis.requireSuperuserAuth()`.
Handler reuses `lib/telemetry.js`, returns
`{ ok, skipped?, statusCode?, error? }` (never 500 for a failed outbound call).
Registered in `lib/routes.js` so OpenAPI stays in sync. This also gives the
integration test a deterministic trigger instead of waiting for cron.

### Docs

- New docs page `site/.../telemetry.md` (sidebar entry): what is sent, what is
  not, opt-out via UI and env, `instance_id` meaning, retention lives in RÝNI.
- `README.md`: short "Telemetry" note under privacy/configuration.
- Helm `values.yaml` documents `pocketbase.telemetry.enabled` and
  `pocketbase.deployment`; compose documents `STJORNA_TELEMETRY`.
- RÝNI docs (separate repo): note that daily-ping apps should use the 7-day
  active window; not part of this change.

### Chart / compose

- `helm/stjorna/values.yaml`: `pocketbase.telemetry.enabled: true`,
  `pocketbase.deployment: helm`; deployment template renders
  `STJORNA_TELEMETRY` (`1`/`0`) and `STJORNA_DEPLOYMENT`.
- `docker-compose.yml`: `STJORNA_TELEMETRY=${STJORNA_TELEMETRY:-}`,
  `STJORNA_DEPLOYMENT=${STJORNA_DEPLOYMENT:-docker}`.

### Tests

**No test/CI/e2e run may send a real ping.** The shared backend test container
gets `STJORNA_TELEMETRY=0` (so the `openapi.test.ts` sweep of the new manual
route records a swallowed skip, never a production ping). The Playwright
container in `frontend/tests/e2e/helpers/global-setup.ts` gets the same env.
This makes the kill-switch untestable in the shared container, so:

- `pocketbase/tests/telemetry.test.ts` spawns its **own** throwaway PB container
  (precedent: `entrypoint-pbsecret.test.ts`) with
  `STJORNA_TELEMETRY_ENDPOINT=http://127.0.0.1:<mock-port>` and a local Node
  mock HTTP server started/stopped by the test. Cases:
  - superuser `POST /api/stjorna/telemetry/ping` → success, mock receives the
    expected JSON, one `instance_id`, created once and reused;
  - disabled (`telemetry_disabled=true`) → skipped, mock receives nothing;
  - tenant user calling the manual route → 403;
  - no wizard and no tenant → skipped;
  - payload has exactly the documented keys (no tenant names/URLs/emails).
- `pocketbase/tests/openapi.test.ts` covers the new route automatically (safe
  because the shared container is disabled).
- Frontend: `InstanceSettings` renders the toggle and saves the inverted value
  (unit test, same style as existing settings tests).
- `cd pocketbase && npm run check:hooks` covers route registration.

## Rollout / compatibility

- Upgrade: existing `instance_settings` rows have no `telemetry_disabled`
  field value → treated as enabled (opt-out). This is the chosen default and
  must be called out in the release notes.
- Fresh install: no ping until the wizard completes and the checkbox is
  confirmed (default checked).
- Helm: `pocketbase.telemetry.enabled=false` sets the env kill-switch; the UI
  toggle stays as a second layer.
- Docker Compose: absence of `STJORNA_TELEMETRY` means enabled.

## Open questions (answered by Matthias)

1. Interval → **once a day** (startup ping additionally, deduped by 20 h).
2. Default → **opt-out**, setup-wizard opt-in checkbox (checked), superuser
   toggle afterwards.
3. Approach → **A**.

## Calls made by the builder (check these while reading)

1. `activeUsers` = distinct tenant members, because PB has no last-login.
2. `storageGb` = media bytes, not database size; `tenants` and `products` are
   aggregate counts.
3. Daily time 04:17 UTC; a guarded 1-minute boot cron fills in new/restarted
   instances (the JSVM has no `setTimeout`).
4. Configured = `setup_done` **or** ≥1 tenant, so headless installs are counted;
   `instance_settings` is created lazily when missing.
5. `STJORNA_TELEMETRY_ENDPOINT` override exists for forks/tests.
6. Version is sent as the shipped tag with leading `v`; build is the 7-char
   commit. Passing `STJORNA_COMMIT` to the PB image is a small release-workflow
   change; without it the field is `unknown`.
7. Manual superuser-only ping route, primarily for the "Send test ping" button
   and deterministic tests.
8. Tests and CI always run with `STJORNA_TELEMETRY=0`; the enabled path is proven
   in a throwaway container against a local mock.
