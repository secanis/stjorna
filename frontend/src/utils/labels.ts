/**
 * Media labels helpers.
 *
 * Labels live on the media record as a JSON array (no label collection).
 * These helpers keep the client-side rules in one place: normalisation,
 * case-insensitive dedupe, the per-record cap, and the exact-match filter
 * needle used against PocketBase's JSON column.
 */

export const MAX_LABELS = 5;
export const MAX_LABEL_LENGTH = 40;

const WHITESPACE_RUN = /\s+/g;

function stripUnsafeChars(raw: string): string {
  let out = '';
  for (const ch of Array.from(raw)) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === '"' || ch === '\\' || code < 0x20 || code === 0x7f) continue;
    out += ch;
  }
  return out;
}

export function normalizeLabel(raw: string): string {
  const cleaned = stripUnsafeChars(String(raw ?? ''))
    .replace(WHITESPACE_RUN, ' ')
    .trim();
  return Array.from(cleaned).slice(0, MAX_LABEL_LENGTH).join('').trim();
}

export function normalizeLabels(input: unknown): string[] {
  if (!Array.isArray(input)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const value of input) {
    if (typeof value !== 'string') continue;
    const label = normalizeLabel(value);
    if (!label) continue;
    const key = label.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(label);
    if (out.length >= MAX_LABELS) break;
  }
  return out;
}

export function addLabel(labels: string[], raw: string): string[] {
  const current = normalizeLabels(labels);
  if (current.length >= MAX_LABELS) return current;
  const label = normalizeLabel(raw);
  if (!label) return current;
  if (current.some((l) => l.toLowerCase() === label.toLowerCase())) return current;
  return [...current, label];
}

export function removeLabel(labels: string[], label: string): string[] {
  const key = normalizeLabel(label).toLowerCase();
  return normalizeLabels(labels).filter((l) => l.toLowerCase() !== key);
}

export function labelMatches(recordLabels: unknown, label: string): boolean {
  const key = normalizeLabel(label).toLowerCase();
  if (!key) return false;
  return normalizeLabels(recordLabels).some((l) => l.toLowerCase() === key);
}

export function collectLabels(records: Array<{ labels?: unknown }>): string[] {
  const seen = new Set<string>();
  const out: string[] = [];
  for (const record of records) {
    const labels = record?.labels;
    if (!Array.isArray(labels)) continue;
    for (const value of labels) {
      if (typeof value !== 'string') continue;
      const label = normalizeLabel(value);
      if (!label) continue;
      const key = label.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(label);
    }
  }
  return out.sort((a, b) => a.localeCompare(b));
}

export function labelFilterNeedle(label: string): string {
  return `"${normalizeLabel(label)}"`;
}
