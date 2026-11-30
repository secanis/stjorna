---
title: Telemetry
description: What an instance sends to the anonymous usage statistics endpoint, and how to turn it off.
---

STJÓRNA sends a small, anonymous ping so the project can count active instances, versions and
deployment kinds. The ping carries no names, URLs, hostnames, email addresses or catalogue data.
This page lists the exact payload, the schedule, and every way to disable it.

## Schedule

- **Daily:** one ping per day at **04:17 UTC**.
- **Boot:** a check runs every minute and pings only when the last successful ping is older than
  **20 hours**. An instance that is already configured therefore pings shortly after it starts and
  then stays quiet until the next daily run.

An instance only pings once it is **configured**: setup has been completed or at least one tenant
exists. A freshly deployed, unconfigured instance sends nothing until setup completes or a tenant
exists.

A ping counts as successful only after the endpoint answers `HTTP 204`; only then is the timestamp
(the last-successful-ping time) updated. A failed request is logged on the instance and retried on
the next scheduled check — the daily run, or the boot check once the 20-hour guard expires — never
once a minute.

## Where it goes

The default endpoint is

```
https://stats.secanis.ch/i/zw8btpsm
```

This is a [RÝNI](https://stats.secanis.ch) site named **Stjorna**. RÝNI stores the payload but no
IP addresses. The endpoint can be changed with `STJORNA_TELEMETRY_ENDPOINT`, for example to point at
a self-hosted collector:

```bash
STJORNA_TELEMETRY_ENDPOINT=https://stats.example.com/i/your-site
```

## Payload

The request body is exactly these eight keys:

```json
{
  "instance_id": "32 random hex chars",
  "version": "v3.1.0",
  "build": "abcdef1",
  "deployment": "helm",
  "activeUsers": 7,
  "storageGb": 1.42,
  "tenants": 1,
  "products": 23
}
```

| Field | Meaning |
|---|---|
| `instance_id` | Random 32-character hex string, generated once, stored in `instance_settings` and reused for the lifetime of the instance. Generated on the first ping; until then the **Settings → General** card shows an empty placeholder. |
| `version` | The instance's `STJORNA_VERSION`. |
| `build` | The first 7 characters of `STJORNA_COMMIT`. |
| `deployment` | `helm`, `docker` or `bare` (see [`STJORNA_DEPLOYMENT`](/docs/configuration/#environment-variables)). |
| `activeUsers` | Number of distinct users with access to at least one tenant. |
| `storageGb` | Total size of stored media in bytes divided by `1e9`, rounded to two decimals. |
| `tenants` | Number of tenants. |
| `products` | Number of products. |

### What is not sent

- Instance name, instance URL or hostname.
- Superuser or admin email addresses, user names.
- Tenant names, product names, category names or any other catalogue data.
- Per-tenant breakdowns — `activeUsers`, `tenants` and `products` are instance-wide totals.
- IP addresses. RÝNI does not store them.

## Turning it off

Any one of these disables telemetry:

- **Setup wizard:** uncheck *Send anonymous usage statistics* before finishing setup. The checkbox
  is checked by default.
- **Settings → General** (`/settings/general`): toggle *Send anonymous usage statistics* off. A
  disabled instance sends nothing, regardless of the schedule. The same card shows the instance ID,
  the last ping time and a *Send test ping* button.
- **Environment:** set `STJORNA_TELEMETRY=0`. This overrides the UI toggle and is the option to use
  in automation, containers and secrets-free deployments. Accepted off values: `0`, `false`, `no`,
  `off`.
- **Helm:** set `pocketbase.telemetry.enabled=false`. The chart renders `STJORNA_TELEMETRY=0` into
  the PocketBase deployment.

A disabled instance sends nothing — not even on boot.

## Instance ID

The instance ID is what identifies a deployment across pings. It is random, contains no information
about the instance, and is generated on the first ping. Once generated it is shown on
**Settings → General** next to the telemetry toggle.

Deleting the record or wiping `instance_settings` makes the next ping generate a new ID, so the
instance then counts as a new one.

To have stored telemetry removed from RÝNI, open an issue on
[github.com/secanis/stjorna](https://github.com/secanis/stjorna/issues) and quote the instance ID.

## RÝNI configuration (operator note)

The RÝNI site **Stjorna** must declare all four extra fields — `build` (string), `storageGb`
(number), `tenants` (number) and `products` (number) — so RÝNI stores them; the dashboard can chart
the numeric ones. This is a one-time setting on the RÝNI side, not something the STJÓRNA instance
controls.
