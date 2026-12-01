/// <reference path="../../pb_data/types.d.ts" />

// Media label invariants. The UI enforces these, but the filter relies on
// them: labels are matched by a quoted JSON needle, so an embedded quote or
// backslash makes a record unfilterable, and more than 5 labels would be
// silently truncated by the next UI save.
//
// Kept deliberately strict for every writer (UI, API keys, imports).

var MAX_LABELS = 5;
var MAX_LABEL_LENGTH = 40;
var INVALID_CHARS = /["\\\u0000-\u001f\u007f]/;

function bytesToString(bytes) {
  var out = "";
  for (var i = 0; i < bytes.length; i++) {
    var b = bytes[i] & 0xff;
    var cp = b;
    var extra = 0;
    if (b >= 0xf0) {
      cp = b & 0x07;
      extra = 3;
    } else if (b >= 0xe0) {
      cp = b & 0x0f;
      extra = 2;
    } else if (b >= 0xc0) {
      cp = b & 0x1f;
      extra = 1;
    }
    for (var j = 0; j < extra && i + 1 < bytes.length; j++) {
      cp = (cp << 6) | (bytes[++i] & 0x3f);
    }
    out += String.fromCodePoint(cp);
  }
  return out;
}

function isByteArray(value) {
  if (!Array.isArray(value) || value.length === 0) return false;
  for (var i = 0; i < value.length; i++) {
    if (typeof value[i] !== "number") return false;
  }
  return true;
}

function parseLabels(raw) {
  if (raw === null || raw === undefined || raw === "") return [];
  if (isByteArray(raw)) raw = bytesToString(raw);
  if (Array.isArray(raw)) return raw;
  if (typeof raw === "string") {
    try {
      var parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) return parsed;
    } catch (_) {}
  }
  throw new Error("labels must be an array of strings");
}

function validateLabels(record) {
  var labels = parseLabels(record.get("labels"));
  if (labels.length > MAX_LABELS) {
    throw new Error("labels: at most " + MAX_LABELS + " labels per record");
  }
  var seen = {};
  for (var i = 0; i < labels.length; i++) {
    var label = labels[i];
    if (typeof label !== "string") throw new Error("labels: every label must be a string");
    if (!label) throw new Error("labels: empty label");
    if (label !== label.trim()) throw new Error("labels: label has surrounding whitespace");
    if (label.length > MAX_LABEL_LENGTH) {
      throw new Error("labels: label longer than " + MAX_LABEL_LENGTH + " characters");
    }
    if (INVALID_CHARS.test(label)) {
      throw new Error("labels: quotes, backslashes and control characters are not allowed");
    }
    var key = label.toLowerCase();
    if (seen[key]) throw new Error("labels: duplicate label");
    seen[key] = true;
  }
}

function mediaLabelValidator(e) {
  validateLabels(e.record);
  return e.next();
}

module.exports = {
  parseLabels: parseLabels,
  validateLabels: validateLabels,
  mediaLabelValidator: mediaLabelValidator,
};
