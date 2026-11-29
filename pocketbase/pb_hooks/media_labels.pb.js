/// <reference path="../pb_data/types.d.ts" />

// Enforce media label invariants on every create/update, not only in the UI.

console.log("[stjorna-media-labels] loading");

onRecordCreateRequest((e) => {
  require(`${__hooks}/lib/media_labels.js`).mediaLabelValidator(e);
}, "media");

onRecordUpdateRequest((e) => {
  require(`${__hooks}/lib/media_labels.js`).mediaLabelValidator(e);
}, "media");

console.log("[stjorna-media-labels] validators registered");
