/// <reference path="../../pb_data/types.d.ts" />

// STJÓRNA — anonymous instance telemetry (Task 1).
//
// Sends one small, anonymous payload (version, build, deployment, active-user
// count, storage size, tenant/product counts) to a configurable endpoint once
// per boot / day. Registered by telemetry.pb.js; see that file for the two
// cron jobs and the manual route.
//
// Order of `runPing`:
//   env kill switch → opt-out flag → configured → recent-ping guard → id →
//   payload → send. Only a successful send (HTTP 204) records telemetry_last_ping.
//
// The recent-ping guard compares `max(last successful ping, last attempt)`
// against the interval, and every send stamps the in-memory "last attempt"
// ($app.store) — so an unreachable endpoint is not retried by the every-minute
// boot cron. There is no persisted backoff: the next retry is the daily forced
// run, or the boot cron once the guard expires.
//
// Every DB / HTTP step is wrapped in try/catch; failures are logged, never
// thrown to a handler or cron job.

var http = require(`${__hooks}/lib/http.js`);

var DEFAULT_ENDPOINT = "https://stats.secanis.ch/i/zw8btpsm";
var BOOT_GUARD_MS = 20 * 60 * 60 * 1000;
var DEFAULT_INTERVAL_MS = 24 * 60 * 60 * 1000;
var LAST_ATTEMPT_KEY = "stjorna_telemetry_last_attempt";

function warn(err) {
    var msg = String((err && err.message) || err);
    try {
        $app.logger().warn("stjorna-telemetry", "error", msg);
    } catch (_e) {
        console.log("[stjorna-telemetry] " + msg);
    }
}

// Epoch ms of the last send attempt, from the in-memory $app.store() (0 = never).
// In-memory by design: an attempt stamp must not survive a restart and must not
// touch the persisted instance_settings row.
function lastAttempt() {
    try {
        var n = Number($app.store().get(LAST_ATTEMPT_KEY));
        return isFinite(n) && n > 0 ? n : 0;
    } catch (_e) {
        return 0;
    }
}

function markAttempt() {
    try {
        $app.store().set(LAST_ATTEMPT_KEY, Date.now());
    } catch (_e) {}
}

// $os.getenv("STJORNA_TELEMETRY") in 0|false|no|off → disabled.
function envKilled() {
    var v = "";
    try {
        v = String($os.getenv("STJORNA_TELEMETRY") || "").trim().toLowerCase();
    } catch (_e) {}
    return v === "0" || v === "false" || v === "no" || v === "off";
}

function endpoint() {
    try {
        var ep = String($os.getenv("STJORNA_TELEMETRY_ENDPOINT") || "").trim();
        if (ep) return ep;
    } catch (_e) {}
    return DEFAULT_ENDPOINT;
}

// First instance_settings row, or null.
function findSettings(app) {
    try {
        var rows = app.findRecordsByFilter("instance_settings", "", "", 1, 0);
        return rows && rows.length ? rows[0] : null;
    } catch (_e) {
        return null;
    }
}

// Find-or-create exactly one instance_settings row. Returns null only when
// create is false and no row exists (or the collection is missing).
function ensureSettings(app, create) {
    var s = findSettings(app);
    if (s) return s;
    if (!create) return null;
    try {
        var col = app.findCollectionByNameOrId("instance_settings");
        if (!col) return null;
        var rec = new Record(col);
        app.save(rec);
        return rec;
    } catch (_e) {
        return null;
    }
}

// Stable per-instance 32-hex identifier; generated once and persisted.
// Returns null when the id cannot be created or persisted, so a failed save
// never mints an ephemeral id (which RÝNI would count as a fresh instance).
function instanceId(app) {
    var s = ensureSettings(app, true);
    if (!s) return null;
    var existing = http.getR(s, "telemetry_instance_id");
    if (existing) return String(existing);
    var fresh = $security.randomStringWithAlphabet(32, "0123456789abcdef");
    try {
        s.set("telemetry_instance_id", fresh);
        app.save(s);
    } catch (err) {
        warn(new Error("instanceId save failed: " + String((err && err.message) || err)));
        return null;
    }
    return fresh;
}

// setup_done true, or at least one tenant.
function isConfigured(app) {
    try {
        var s = findSettings(app);
        if (s && http.getR(s, "setup_done") === true) return true;
    } catch (_e) {}
    try {
        return counts(app).tenants > 0;
    } catch (_e) {
        return false;
    }
}

// One SQL query for all aggregates; never loads media rows into JS.
function counts(app) {
    var model = new DynamicModel({ activeUsers: 0, mediaBytes: 0, tenants: 0, products: 0 });
    app.db().newQuery(
        "SELECT " +
        "(SELECT COUNT(DISTINCT \"user\") FROM user_tenants) AS activeUsers, " +
        "COALESCE((SELECT SUM(size) FROM media), 0) AS mediaBytes, " +
        "(SELECT COUNT(*) FROM tenants) AS tenants, " +
        "(SELECT COUNT(*) FROM products) AS products"
    ).one(model);
    return {
        activeUsers: Number(model.activeUsers) || 0,
        mediaBytes: Number(model.mediaBytes) || 0,
        tenants: Number(model.tenants) || 0,
        products: Number(model.products) || 0,
    };
}

// The exact 8-key payload the endpoint receives.
function payload(app, id) {
    var c;
    try {
        c = counts(app);
    } catch (err) {
        c = { activeUsers: 0, mediaBytes: 0, tenants: 0, products: 0 };
        warn(new Error("counts failed: " + String((err && err.message) || err)));
    }
    var version = "dev";
    try {
        version = String($os.getenv("STJORNA_VERSION") || "").trim() || "dev";
    } catch (_e) {}
    var build = "unknown";
    try {
        var commit = String($os.getenv("STJORNA_COMMIT") || "").trim();
        if (commit) build = commit.slice(0, 7);
    } catch (_e) {}
    var deployment = "bare";
    try {
        var dep = String($os.getenv("STJORNA_DEPLOYMENT") || "").trim();
        if (dep) {
            deployment = dep;
        } else if (String($os.getenv("KUBERNETES_SERVICE_HOST") || "").trim()) {
            deployment = "helm";
        }
    } catch (_e) {}
    return {
        instance_id: id,
        version: version,
        build: build,
        deployment: deployment,
        activeUsers: c.activeUsers,
        storageGb: Math.round((c.mediaBytes / 1e9) * 100) / 100,
        tenants: c.tenants,
        products: c.products,
    };
}

// POST the payload. Returns { ok, statusCode } on any HTTP response, or
// { ok: false, error } when the request throws (timeout / network).
function sendPing(body) {
    try {
        var res = $http.send({
            url: endpoint(),
            method: "POST",
            body: JSON.stringify(body),
            headers: { "Content-Type": "application/json" },
            timeout: 5,
        });
        return { ok: res.statusCode === 204, statusCode: res.statusCode };
    } catch (err) {
        return { ok: false, error: String((err && err.message) || err) };
    }
}

function runPing(app, opts) {
    opts = opts || {};
    try {
        if (envKilled()) return { ok: true, skipped: "env" };
        var s = ensureSettings(app, true);
        if (!s) return { ok: false, error: "instance_settings unavailable" };
        if (http.getR(s, "telemetry_disabled") === true) return { ok: true, skipped: "disabled" };
        if (!isConfigured(app)) return { ok: true, skipped: "not_configured" };
        if (!opts.force) {
            var interval = opts.minIntervalMs || DEFAULT_INTERVAL_MS;
            var last = http.toMs(http.getR(s, "telemetry_last_ping"));
            var guard = Math.max(last, lastAttempt());
            if (guard && Date.now() - guard < interval) return { ok: true, skipped: "recent" };
        }
        var id = instanceId(app);
        if (!id) return { ok: false, error: "could not persist instance id" };
        var body = payload(app, id);
        var result = sendPing(body);
        markAttempt();
        if (!result || !result.ok || result.statusCode !== 204) {
            var why = result && result.statusCode ? "HTTP " + result.statusCode : ((result && result.error) || "request failed");
            warn(new Error("ping failed: " + why));
        }
        if (result && result.ok && result.statusCode === 204) {
            try {
                // Re-fetch so the record reflects the id instanceId() just saved.
                var fresh = ensureSettings(app, true);
                if (fresh) {
                    fresh.set("telemetry_last_ping", http.nowStamp());
                    app.save(fresh);
                }
            } catch (err) {
                warn(new Error("last_ping save failed: " + String((err && err.message) || err)));
            }
        }
        return result;
    } catch (err) {
        warn(new Error("runPing failed: " + String((err && err.message) || err)));
        return { ok: false, error: String((err && err.message) || err) };
    }
}

// POST /api/stjorna/telemetry/ping — always HTTP 200 with the runPing result.
function pingHandler(e) {
    var body = {};
    try {
        body = http.readJsonBody(e) || {};
    } catch (_e) {}
    var force = !!body.force;
    var result = runPing($app, { force: force });
    http.reply(e, 200, result, true);
}

module.exports = {
    DEFAULT_ENDPOINT: DEFAULT_ENDPOINT,
    runPing: runPing,
    pingHandler: pingHandler,
};
