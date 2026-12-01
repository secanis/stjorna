/// <reference path="../pb_data/types.d.ts" />

// Task 1: instance telemetry opt-out + instance identity fields on
// instance_settings.
//
//   - telemetry_disabled   (bool)   operator opt-out
//   - telemetry_instance_id (text)  random 32-hex identifier, generated on
//                                   first ping and reused forever
//   - telemetry_last_ping   (date)  timestamp of the last successful send
//
// Purely additive; idempotent (skips fields that already exist). Rollback is
// best-effort and may drop them (existing rows lose their telemetry state,
// no user data is touched).

migrate((app) => {
  const col = app.findCollectionByNameOrId("instance_settings");
  if (!col) return;

  const fields = [
    new BoolField({ name: "telemetry_disabled" }),
    new TextField({ name: "telemetry_instance_id", max: 64 }),
    new DateField({ name: "telemetry_last_ping" }),
  ];
  let changed = false;
  for (const f of fields) {
    if (col.fields.getByName(f.name)) continue;
    col.fields.add(f);
    changed = true;
  }
  if (changed) app.save(col);
}, (app) => {
  try {
    const col = app.findCollectionByNameOrId("instance_settings");
    if (!col) return;
    let changed = false;
    for (const name of ["telemetry_disabled", "telemetry_instance_id", "telemetry_last_ping"]) {
      if (!col.fields.getByName(name)) continue;
      col.fields.removeByName(name);
      changed = true;
    }
    if (changed) app.save(col);
  } catch (_) {}
});
