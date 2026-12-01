# STJÓRNA Helm Chart

Multi-tenant product management: PocketBase backend + SolidJS frontend, deployed to Kubernetes.

## Prerequisites

- Kubernetes **>= 1.20**
- **Helm 3** (tested with Helm 4; works with 3.x as well)
- A working **ingress controller** (chart tested with Traefik)
- A **cert-manager** installation (chart tested with `letsencrypt` ClusterIssuer)
- A **storage class** for the PocketBase PVC (default: `longhorn`)

> [!TIP]
> **PVC size depends on storage backend.**
> PocketBase's data directory holds both the sqlite database (KBs) and
> user-uploaded media (GBs/TBs). If you configure S3 storage in the
> setup wizard (or use the optional `garage` subchart below), media
> goes to S3 and the PVC only needs ~1-2GiB. Without S3, size the PVC
> to fit your expected media library.

## TL;DR

```bash
# 1. Build and push images (one-time per release)
podman build -t docker.io/secanis/stjorna-pocketbase:v3.0.0-rc1 \
  -f pocketbase/Dockerfile pocketbase
podman push docker.io/secanis/stjorna-pocketbase:v3.0.0-rc1

podman build -t docker.io/secanis/stjorna-frontend:v3.0.0-rc1 \
  -f frontend/Dockerfile frontend
podman push docker.io/secanis/stjorna-frontend:v3.0.0-rc1

# 2. Install (replace the hostname!)
helm install stjorna ./helm/stjorna \
  --set ingress.hosts[0].host=stjorna.yourdomain.com
```

## Install

```bash
# Use a custom values file for production
helm install stjorna ./helm/stjorna \
  -f my-prod-values.yaml \
  -n stjorna
```

Minimal override (`my-prod-values.yaml`):

```yaml
ingress:
  hosts:
    - host: stjorna.yourdomain.com
      paths:
        - path: /
          pathType: Prefix
  tls:
    - hosts:
        - stjorna.yourdomain.com
      secretName: stjorna-tls

pocketbase:
  persistence:
    size: 20Gi
```

## First-run

The chart creates the first PocketBase superuser **headlessly on the first
pod start**: the Secret `<release>-stjorna-pocketbase-superuser` is mounted
into the pod as `PB_SUPERUSER_EMAIL` / `PB_SUPERUSER_PASSWORD` and
`entrypoint.sh` runs `pocketbase superuser upsert` (guarded by a marker
file in `pb_data`, so a restart never resets the password).

The frontend `/setup` wizard then only has to **sign in** with those
credentials and walks through the storage, tenant, and admin-link steps.
Once it finishes it sets `instance_settings.setup_done = true`; every later
visit to `/setup` redirects to `/login`.

Two custom routes registered by `pocketbase/pb_hooks/setup.pb.js` back the
wizard:

- `GET  /api/stjorna/setup-status` — unauthenticated; reports
  `superuserExists`, `setupDone` and where the setup token comes from.
- `POST /api/stjorna/setup-bootstrap-superuser` — creates the first
  superuser **only** when all of the following hold:
  - the request carries the one-time setup token in the
    `X-Stjorna-Setup-Token` header (`STJORNA_SETUP_TOKEN` env, or a random
    token generated at boot and printed in the pod log);
  - no real superuser exists yet (HTTP 409 otherwise);
  - `instance_settings.setup_done` is not set (HTTP 409 otherwise);
  - the existence check and the insert run in one transaction, so
    concurrent requests cannot both succeed.

  On a Helm install the superuser already exists when the pod is ready, so
  this route always answers 409 — it is a fallback, not the primary path.

### Default flow (helm-managed credentials)

1. `helm install` creates a Secret named `<release>-stjorna-pocketbase-superuser`
   with `PB_SUPERUSER_EMAIL` (e.g. `admin@<your-host>`) and
   `PB_SUPERUSER_PASSWORD` (a random 24-character string). The `helm
   install` output prints the `kubectl get secret` commands to read them.
2. Open `https://<your-host>/setup` in a browser.
3. Step 1 ("Log in with the PocketBase superuser that already exists")
   — enter the credentials from the Secret. The wizard then walks through
   storage, tenant, and admin-link steps. The tenant admin account created
   in the last step gets its **own** password.
4. Subsequent visits to `/setup` redirect to `/login`.

### Bring-your-own credentials

If you'd rather not let helm manage the default:

```bash
kubectl create secret generic my-stjorna-superuser \
  --from-literal=PB_SUPERUSER_EMAIL=admin@example.com \
  --from-literal=PB_SUPERUSER_PASSWORD="$(openssl rand -hex 16)" \
  -n stjorna

helm install stjorna ./helm/stjorna \
  --set pocketbase.superuser.existingSecret=my-stjorna-superuser \
  --set ingress.hosts[0].host=stjorna.yourdomain.com
```

PocketBase requires the password to be at least 8 characters. If the
upsert fails for any reason the pod still starts; the wizard then shows
the **create** form and asks for the setup token from the pod log:

```bash
kubectl logs -n stjorna deploy/stjorna-pocketbase | grep STJORNA_SETUP_TOKEN
```

To pin that token instead of reading it from the log, put it in a Secret
(min. 16 characters) and set `pocketbase.setupToken.existingSecret`.

### Manual fallback (no wizard)

If you'd rather not use the wizard at all (e.g. fully headless CI):

```bash
kubectl exec -n stjorna deploy/stjorna-pocketbase -- \
  /app/pocketbase superuser upsert admin@example.com 'yourPassword123' \
  --dir /app/pb_data --hooksDir /app/pb_hooks --encryptionEnv PB_SECRET
```

The PB v0.40 installer URL is **not** reachable from outside the
cluster when running behind the chart's default Traefik ingress, so the
manual exec is the only escape hatch if you don't want to use the
frontend wizard.

### Reset

To wipe the bootstrap and run the wizard again from scratch:

```bash
kubectl delete pvc -n stjorna stjorna-pocketbase
```

The Secret persists — the next pod start re-creates the superuser from
it. Delete the Secret separately if you want fresh random credentials
too.

## Upgrading

```bash
helm upgrade stjorna ./helm/stjorna \
  -f my-prod-values.yaml \
  -n stjorna
```

When upgrading PocketBase versions, the PB data PVC is preserved (`helm.sh/resource-policy: keep`; whether the PV survives a PVC deletion depends on the StorageClass `reclaimPolicy`, which the chart cannot set). The PB data directory is `data.db` (sqlite) plus `storage/` (uploads).

> **T-06 — upgrade is now data-safe by default.** Three resources are
> annotated with `helm.sh/resource-policy: keep`, so `helm upgrade` and
> `helm uninstall` leave them in place: the **Namespace**, the **PVC**,
> and the **PB_SECRET Secret**. The Secret is re-rendered on every
> upgrade via `lookup`, so PB_SECRET is never silently rotated — the
> encrypted `data.db` can always be decrypted by the next pod start.
> See `templates/namespace.yaml`, `templates/pocketbase-pvc.yaml`, and
> `templates/secret.yaml` for the implementation; `scripts/test-helm.sh`
> asserts this end-to-end.

## Uninstalling

```bash
helm uninstall stjorna -n stjorna
```

`helm uninstall` does **not** delete the Namespace, the PVC, or the
PB_SECRET Secret — all three carry `helm.sh/resource-policy: keep`
(T-06). To reclaim storage manually:

```bash
kubectl delete namespace -n stjorna stjorna
kubectl delete pvc -n stjorna -l app.kubernetes.io/name=stjorna,app.kubernetes.io/component=pocketbase
kubectl delete pv <pv-name>   # only if the StorageClass reclaimPolicy is Retain
```

## Optional: Self-hosted S3 with Garage

STJÓRNA can use any S3-compatible storage for media uploads. For self-hosted deployments, the chart includes an optional dependency on [Garage](https://garagehq.deuxfleurs.fr/), a lightweight S3-compatible object store designed for small clusters.

The Garage subchart is **off by default**. Enable it with `garage.enabled=true` and pass through the same storage class / sizing you want.

### Install with Garage enabled

1. **Clone the garage repo as a sibling directory**. The chart uses a local path dependency (`file://../garage`), so the source must be on disk:

   ```bash
   cd ..                                          # parent of the stjorna repo
   git clone --branch v1.3.1 --depth 1 \
     https://git.deuxfleurs.fr/Deuxfleurs/garage
   cd stjorna/helm/stjorna
   helm dep build                                # packages garage into ./charts/
   ```

   The `charts/garage-*.tgz` artifact is gitignored; the user runs `helm dep build` themselves. To re-build after upgrading the garage version, edit `dependencies[].version` in `Chart.yaml` and re-run.

2. **Install stjorna with garage enabled**:

   ```bash
   helm install stjorna ./helm/stjorna \
     --set garage.enabled=true \
     --set garage.ingress.s3.api.hosts[0].host=s3.yourdomain.com \
     --set garage.ingress.s3.api.tls[0].hosts[0]=s3.yourdomain.com \
     --set ingress.hosts[0].host=stjorna.yourdomain.com
   ```

3. **Initialize the garage cluster layout** (Garage requires this once after install). The single-node shortcut from Garage v2.x does not apply here since v1.3.1 is the tracked chart version:

   ```bash
   # Check garage status — all nodes will be "unconfigured" on first boot
   kubectl exec -n stjorna garage-0 -- ./garage status

   # Follow the manual cluster-layout procedure:
   # https://garagehq.deuxfleurs.fr/documentation/quick-start/#creating-a-cluster-layout
   ```

4. **Create a bucket and access key** in Garage:

   ```bash
   kubectl exec -n stjorna garage-0 -- ./garage bucket create stjorna-media
   kubectl exec -n stjorna garage-0 -- ./garage key create stjorna-key
   ```

5. **Configure STJÓRNA to use Garage** via the setup wizard (Admin → Storage step) or directly via PB's settings:

   - **Endpoint**: `http://garage.stjorna.svc.cluster.local:3900` (in-cluster)
     or `https://s3.yourdomain.com` (if you enabled the ingress above)
   - **Bucket**: `stjorna-media`
   - **Access key + secret**: from the `garage key create` output above
   - **Force path style**: `true` (required for Garage)

After that, the PocketBase PVC only needs to hold the sqlite database (1-2GiB); media uploads go to Garage.

### Sizing the Garage data PVC

Garage replicates data across the `garage.replicaCount` pods. With the default `replicaCount: 3` and a target total media size of, say, 50 GB, set `garage.persistence.data.size: 25Gi` (≈ total / (replicaCount − 1) for the default replication factor of 2).

### Sizing the PocketBase PVC

When Garage is enabled, drop the PocketBase PVC to ~1-2GiB:

```yaml
pocketbase:
  persistence:
    size: 2Gi
```

## Configuration

### Bring-your-own PB_SECRET

By default the chart auto-generates a `Secret` containing `PB_SECRET` on the first install (`randAlphaNum 32`, 32 chars). To supply your own:

```bash
# PB_SECRET must be exactly 32 ASCII chars. `openssl rand -hex 32` is
# 64 chars and would be rejected by the container's startup check (T-07).
# Use one of these instead:
PB_SECRET_VAL="$(openssl rand -hex 16)"                            # 32 hex chars
# or:
PB_SECRET_VAL="$(openssl rand -base64 32 | tr -d '=+/' | head -c 32)"
# or:
PB_SECRET_VAL="$(LC_ALL=C tr -dc 'A-Za-z0-9' </dev/urandom | head -c 32)"

kubectl create secret generic stjorna-pb-secret \
  --from-literal=PB_SECRET="$PB_SECRET_VAL" \
  -n stjorna

helm install stjorna ./helm/stjorna \
  --set pocketbase.secret.existingSecret=stjorna-pb-secret \
  --set ingress.hosts[0].host=stjorna.yourdomain.com
```

### Secret layout

The chart reads from **two separate Secrets**:

| Secret (default name) | Keys | Source template |
|---|---|---|
| `<release>-stjorna-pb-secret` | `PB_SECRET` | `templates/secret.yaml` |
| `<release>-stjorna-superuser` | `PB_SUPERUSER_EMAIL`, `PB_SUPERUSER_PASSWORD` | `templates/superuser-secret.yaml` |

Each Secret is referenced independently via `pocketbase.secret.existingSecret` and `pocketbase.superuser.existingSecret`. **Keep them separate** — bundling `PB_SUPERUSER_*` keys into the `PB_SECRET` Secret is a common mistake when an ExternalSecret / ESO template fetches both from the same upstream object. The deployment ignores the extra keys (it only reads `PB_SUPERUSER_*` from the dedicated Secret), but they create confusion about which Secret is authoritative.

If you want one Secret for everything (single rotation point), point both values at the same name and accept that rotating the password requires touching the same Secret as the encryption key:

```yaml
pocketbase:
  secret:
    existingSecret: stjorna-pb-secret
  superuser:
    existingSecret: stjorna-pb-secret   # same Secret, different keys
```

### Custom image registry / private registry

```yaml
image:
  pullSecrets:
    - name: my-registry-pull-secret

pocketbase:
  image:
    repository: registry.example.com/stjorna/pocketbase
    tag: v3.0.0-rc1

frontend:
  image:
    repository: registry.example.com/stjorna/frontend
    tag: v3.0.0-rc1
```

### Values schema

`helm/stjorna/values.schema.json` validates the chart values before anything is
rendered, so typos (`pocketbase.replicaCont`) and out-of-range values
(`pocketbase.replicaCount: 2`, an unknown `image.pullPolicy`, a malformed PVC
size) fail with a schema error instead of a broken release. It also powers the
values form Artifact Hub renders for the chart.

Two conveniences come with it:

- `ingress.hosts[i].paths` is optional and defaults to a single `/` `Prefix`
  path, so `--set ingress.hosts[0].host=stjorna.example.org` is enough.
- `ingress.tls[i].hosts` is optional and defaults to the hostnames listed in
  `ingress.hosts`, so `--set ingress.tls[0].secretName=stjorna-tls` is enough.

`make lint-helm` asserts the schema is present and rejects an invalid override.

### Security, probes and networking values

| Value | Default | Description |
|---|---|---|
| `pocketbase.podSecurityContext` | uid/gid 1000, `fsGroup: 1000`, `runAsNonRoot`, seccomp `RuntimeDefault` | Pod-level security context for PocketBase. |
| `pocketbase.containerSecurityContext` | `allowPrivilegeEscalation: false`, `readOnlyRootFilesystem: true`, `capabilities.drop: [ALL]`, seccomp `RuntimeDefault` | Container-level security context. Writable paths: `/app/pb_data` (PVC) and `/tmp` (emptyDir). |
| `pocketbase.resources` | requests `50m`/`128Mi`, limits `1000m`/`1Gi` | Large media uploads and backup imports are buffered in memory; 256Mi was too small. |
| `pocketbase.startupProbe.periodSeconds` / `.failureThreshold` | `5` / `30` | First boot (migrations, superuser upsert) may take up to 150s before liveness kicks in. |
| `pocketbase.superuserIps` | `""` | `PB_SUPERUSER_IPS`: space-separated IPs/CIDRs allowed to log in as superuser, applied on every start. Empty = unrestricted. Behind an ingress PB sees the proxy's IP unless PB's trusted-proxy settings are configured. |
| `pocketbase.automigrate` | `false` | `PB_AUTOMIGRATE`. Shipped migrations are always applied; this only controls generating migration files from dashboard schema edits, which cannot be written on the read-only root filesystem. |
| `pocketbase.service.port` | `8090` | Service port only. The container always listens on 8090 (port name `http`), so changing this no longer breaks the probes. |
| `pocketbase.telemetry.enabled` | `true` | Send anonymous instance telemetry to RÝNI. `false` sets `STJORNA_TELEMETRY=0`. |
| `pocketbase.deployment` | `helm` | Value reported as the deployment kind in the telemetry ping. |
| `frontend.podSecurityContext` | uid/gid 101, `runAsNonRoot`, seccomp `RuntimeDefault` | Pod-level security context for nginx-unprivileged. |
| `frontend.containerSecurityContext` | same hardening as PocketBase | Writable emptyDirs: `/tmp` (nginx pid + temp files, runtime `config.js` in `/tmp/stjorna`), `/var/cache/nginx`. |
| `networkPolicy.enabled` | `true` | Creates NetworkPolicies: PocketBase accepts traffic on 8090 only from the frontend pods (and the `helm test` pod); the frontend accepts traffic on its port from anywhere. Egress is unrestricted. Needs a CNI that enforces NetworkPolicies (Calico, Cilium, ...); otherwise inert. |
| `networkPolicy.pocketbase.extraFrom` | `[]` | Extra NetworkPolicy `from` peers allowed to reach PocketBase (e.g. a monitoring namespace). |

Both pods set `automountServiceAccountToken: false` (neither talks to the
Kubernetes API). The frontend Deployment carries a `checksum/config`
annotation, so changing the nginx ConfigMap rolls its pods on `helm upgrade`.

### PocketBase URL (`PB_URL` / `VITE_PB_URL`)

In-cluster, the frontend proxies `/api/*` to the PocketBase service via nginx, so the default image works without any override (same-origin).

To point the frontend at a different PB (e.g. a public PB for storefront mode), set `PB_URL` on the frontend container. At start, `/docker-entrypoint.d/40-stjorna-config.sh` writes `/tmp/stjorna/config.js` (`window.__STJORNA_CONFIG__ = { pbUrl }`), which nginx serves as `/config.js` with `Cache-Control: no-cache`. The chart does not expose `PB_URL` as a value yet; add it via an env patch on the frontend Deployment. Note that the default CSP (`connect-src 'self'`) blocks a cross-origin PB, so the CSP in `frontend-configmap.yaml` must be widened as well.

Precedence in the frontend: runtime `PB_URL` → build-time `VITE_PB_URL` → same origin.

### Hooks iteration

PocketBase hooks (`pocketbase/pb_hooks/*.pb.js` plus the CommonJS helpers in
`pocketbase/pb_hooks/lib/`) and migrations are baked into the PocketBase image
by `pocketbase/Dockerfile`. The chart does not mount them from a ConfigMap, so
a hook change ships as a new image:

1. Edit the file under `pocketbase/pb_hooks/` (run `npm run check:hooks` in `pocketbase/`).
2. Build + push the image, then `helm upgrade stjorna ./helm/stjorna -n stjorna --set pocketbase.image.tag=<tag>`.

## Backup

```bash
POD=$(kubectl get pod -n stjorna -l app.kubernetes.io/component=pocketbase -o name | head -1)
kubectl exec -n stjorna "$POD" -- \
  sh -c 'sqlite3 /app/pb_data/data.db ".backup /app/pb_data/backup-$(date +%F).db"'
kubectl cp stjorna/"$POD":/app/pb_data/backup-$(date +%F).db ./pb-backup.db
```

The PB `storage/` directory also contains user uploads; back it up via `kubectl cp` or a Longhorn snapshot of the PVC.

## Hooks tested

`helm test stjorna -n stjorna` runs a Pod that curls PocketBase's `/api/health` endpoint.

## Architecture

```
Internet
   │  (TLS via cert-manager + letsencrypt)
   ▼
[Ingress: traefik]
   │
   ▼
┌──────────────────────┐
│  frontend (2× Pods)  │  nginx + Vite build
│  nginx:8080          │  /api/* → stjorna-pocketbase:8090
└──────────────────────┘
   │
   ▼
┌──────────────────────┐
│  pocketbase (1× Pod) │  PocketBase v0.22.7
│  :8090               │  /app/pb_data → PVC (longhorn, 5Gi, Retain)
│                      │  /app/pb_hooks → baked into image
└──────────────────────┘
```
