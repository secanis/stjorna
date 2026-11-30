/// <reference path="../pb_data/types.d.ts" />

// STJÓRNA — anonymous instance telemetry (Task 1).
//
// Two cron jobs (JSVM has no setTimeout/setInterval):
//   - daily: forced ping once a day at 04:17 (force bypasses the recent guard).
//   - boot:  every minute, guarded by a 20 h min-interval so a freshly deployed
//            instance pings once shortly after boot and then stays quiet.
// Plus a manual, superuser-only route for operators to trigger a ping.

console.log("[stjorna-telemetry] loading");

cronAdd("stjorna_telemetry_daily", "17 4 * * *", () => {
    require(`${__hooks}/lib/telemetry.js`).runPing($app, { force: true });
});

cronAdd("stjorna_telemetry_boot", "* * * * *", () => {
    require(`${__hooks}/lib/telemetry.js`).runPing($app, { minIntervalMs: 20 * 60 * 60 * 1000 });
});

routerAdd("POST", "/api/stjorna/telemetry/ping", (e) => {
    require(`${__hooks}/lib/telemetry.js`).pingHandler(e);
}, $apis.requireSuperuserAuth());

console.log("[stjorna-telemetry] registered POST /api/stjorna/telemetry/ping");
