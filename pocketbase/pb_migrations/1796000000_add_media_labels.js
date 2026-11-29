/// <reference path="../pb_data/types.d.ts" />

// Free-form media labels. Kept on the media record (no label collection) so
// labels without records simply stop existing. Stored as a JSON array.
//
// Rollback: drop the field.

migrate((app) => {
  const media = app.findCollectionByNameOrId("media");
  if (!media) return;
  if (!media.fields.getByName("labels")) {
    media.fields.add(new JSONField({ name: "labels", maxSize: 16384 }));
    app.save(media);
  }
}, (app) => {
  try {
    const media = app.findCollectionByNameOrId("media");
    if (!media) return;
    if (media.fields.getByName("labels")) {
      media.fields.removeByName("labels");
      app.save(media);
    }
  } catch (_) {}
});
