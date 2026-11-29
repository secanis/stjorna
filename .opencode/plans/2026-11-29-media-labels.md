# Media Labels Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add free-form, tenant-scoped labels to media records, editable on create/edit through a chip input, filterable in the media list and in the product/category media pickers.

**Architecture:** One JSON array field `labels` on the `media` collection. A small `utils/labels.ts` owns normalisation, dedupe and the exact-match filter needle. A new `LabelInput` chip combobox handles entry and auto-creation; suggestions are aggregated from existing media records, so unused labels disappear with no collection or cleanup job. PocketBase's `~` over the JSON column, anchored with a quoted label, provides exact per-element filtering.

**Tech Stack:** PocketBase v0.40 JSVM migrations, SolidJS + TypeScript + Tailwind, Playwright E2E, Vitest.

**Spec:** `.opencode/plans/2026-11-29-media-labels-design.md`

## Global Constraints

- Branch: `feat/media-labels`, created from `origin/main` (if PR #244 merged first, branch from the new `main`; otherwise resolve the small `catalog.md`/`features.md` overlap at rebase time).
- Storage: one `labels` JSONField on `media` (`maxSize: 16384`); **no label collection**.
- Max 5 labels per media record; max 40 characters per label.
- Labels are trimmed, internal whitespace collapsed, `"` and `\` and control characters stripped.
- Dedupe is case-insensitive per record (first casing wins).
- Server filter for a label: `pb.filter('labels ~ {:needle}', { needle: '"' + label + '"' })`.
- All user-facing strings go through i18n (`en`, `de`, `fr`).
- Shared `Media` type: `labels: string[] | null`.

## Review Focus

- A whitespace-only or duplicate label must not create a chip or a server value.
- A label containing `"` or `\` must never break the filter or the stored JSON.
- The 5-label cap must reject extra input visibly, not silently save more.
- Creating media with labels must persist them through the multipart path (JSON string in `FormData`).
- A label removed from its last media record must disappear from every suggestion/filter list.
- Filtering is exact per element, case-insensitive; "art" must not match "cart".

---

## File Structure

- Create: `pocketbase/pb_migrations/1780003000_add_media_labels.js` — schema.
- Create: `frontend/src/utils/labels.ts` — normalisation + helpers.
- Create: `frontend/src/utils/labels.test.ts` — unit coverage.
- Create: `frontend/src/components/ui/LabelInput.tsx` — chip combobox.
- Modify: `frontend/src/types/index.ts` — `Media.labels`.
- Modify: `frontend/src/pages/MediaEdit.tsx` — load/save labels, render `LabelInput`.
- Modify: `frontend/src/pages/MediaList.tsx` — label filter, labels column, search.
- Modify: `frontend/src/pages/ProductEdit.tsx` — label filter above picker.
- Modify: `frontend/src/pages/CategoryEdit.tsx` — label filter above picker.
- Modify: `frontend/src/i18n/en.ts`, `de.ts`, `fr.ts` — strings.
- Create: `frontend/tests/e2e/media-labels.spec.ts` — end-to-end coverage.
- Modify: `site/src/content/docs/docs/catalog.md`, `features.md` — docs.

---

### Task 1: Schema, Media type, label helpers

**Files:**
- Create: `pocketbase/pb_migrations/1780003000_add_media_labels.js`
- Modify: `frontend/src/types/index.ts`
- Create: `frontend/src/utils/labels.ts`
- Test: `frontend/src/utils/labels.test.ts`

**Interfaces:**
- Produces: `MAX_LABELS: 5`, `MAX_LABEL_LENGTH: 40`, `normalizeLabel(raw: string): string`, `normalizeLabels(input: unknown): string[]`, `addLabel(labels: string[], raw: string): string[]`, `removeLabel(labels: string[], label: string): string[]`, `labelMatches(recordLabels: unknown, label: string): boolean`, `collectLabels(records: Array<{ labels?: unknown }>): string[]`, `labelFilterNeedle(label: string): string`.

- [ ] **Step 1: Write the failing unit test**

`frontend/src/utils/labels.test.ts`:

```ts
import { describe, it, expect } from 'vitest';
import {
  MAX_LABELS, normalizeLabel, normalizeLabels, addLabel, removeLabel,
  labelMatches, collectLabels, labelFilterNeedle,
} from './labels';

describe('normalizeLabel', () => {
  it('trims and collapses whitespace', () => {
    expect(normalizeLabel('  summer   sale ')).toBe('summer sale');
  });
  it('strips quotes, backslashes and control characters', () => {
    expect(normalizeLabel('a"b\\c\u0007d')).toBe('abcd');
  });
  it('caps length at 40', () => {
    expect(normalizeLabel('x'.repeat(60))).toHaveLength(40);
  });
  it('returns empty for blank input', () => {
    expect(normalizeLabel('   ')).toBe('');
  });
});

describe('normalizeLabels', () => {
  it('handles null, non-arrays and mixed values', () => {
    expect(normalizeLabels(null)).toEqual([]);
    expect(normalizeLabels('hero')).toEqual([]);
    expect(normalizeLabels([' hero ', 42, 'HERO', ''])).toEqual(['hero']);
  });
  it('caps the list at MAX_LABELS', () => {
    const many = Array.from({ length: MAX_LABELS + 5 }, (_, i) => `l${i}`);
    expect(normalizeLabels(many)).toHaveLength(MAX_LABELS);
  });
});

describe('addLabel / removeLabel', () => {
  it('does not add blanks or case-insensitive duplicates', () => {
    expect(addLabel(['Hero'], '  ')).toEqual(['Hero']);
    expect(addLabel(['Hero'], 'hero')).toEqual(['Hero']);
  });
  it('appends new labels and removes case-insensitively', () => {
    expect(addLabel(['Hero'], 'Summer sale')).toEqual(['Hero', 'Summer sale']);
    expect(removeLabel(['Hero', 'Summer sale'], 'hero')).toEqual(['Summer sale']);
  });
  it('stops at MAX_LABELS', () => {
    const full = Array.from({ length: MAX_LABELS }, (_, i) => `l${i}`);
    expect(addLabel(full, 'extra')).toHaveLength(MAX_LABELS);
  });
});

describe('labelMatches', () => {
  it('matches exact elements case-insensitively only', () => {
    expect(labelMatches(['art', 'hero'], 'ART')).toBe(true);
    expect(labelMatches(['cart'], 'art')).toBe(false);
    expect(labelMatches(null, 'art')).toBe(false);
  });
});

describe('collectLabels', () => {
  it('flattens, dedupes case-insensitively and sorts', () => {
    expect(collectLabels([{ labels: ['b', 'A'] }, { labels: ['a', 'c'] }, {}]))
      .toEqual(['A', 'b', 'c']);
    expect(collectLabels([{ labels: null }, { labels: 'x' }])).toEqual([]);
  });
});

describe('labelFilterNeedle', () => {
  it('anchors the label with JSON quotes', () => {
    expect(labelFilterNeedle('art')).toBe('"art"');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `cd frontend && npx vitest run src/utils/labels.test.ts`
Expected: FAIL — module `./labels` cannot be resolved.

- [ ] **Step 3: Add the migration and `Media.labels`**

`pocketbase/pb_migrations/1780003000_add_media_labels.js`:

```js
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
```

In `frontend/src/types/index.ts`, add to `Media` after `public`:

```ts
  labels: string[] | null;
```

- [ ] **Step 4: Implement `frontend/src/utils/labels.ts`**

Export the constants and functions from the Interfaces block. Implementation notes:
- `normalizeLabel`: `String(raw)`, strip `/["\\\u0000-\u001f\u007f]/g`, collapse `/\s+/g` to a single space, trim, slice to `MAX_LABEL_LENGTH`.
- `normalizeLabels`: return `[]` unless `Array.isArray`; map `normalizeLabel`, drop empties, dedupe with `toLowerCase()` seen-set, stop at `MAX_LABELS`.
- `addLabel` / `removeLabel` build on `normalizeLabels`.
- `labelMatches`: `normalizeLabels(recordLabels).some(l => l.toLowerCase() === normalizeLabel(label).toLowerCase())`.
- `collectLabels`: flatten `records.map(r => r.labels)`, then `normalizeLabels` over the concatenation, then sort with `localeCompare`.
- `labelFilterNeedle`: `` `"${normalizeLabel(label)}"` ``.

- [ ] **Step 5: Run the test to verify it passes**

Run: `cd frontend && npx vitest run src/utils/labels.test.ts`
Expected: PASS, 13 tests.

- [ ] **Step 6: Commit**

```bash
git add pocketbase/pb_migrations/1780003000_add_media_labels.js frontend/src/types/index.ts frontend/src/utils/labels.ts frontend/src/utils/labels.test.ts
git commit -m "feat(media): add labels schema and helpers"
```

---

### Task 2: LabelInput chip combobox and strings

**Files:**
- Create: `frontend/src/components/ui/LabelInput.tsx`
- Modify: `frontend/src/i18n/en.ts`, `frontend/src/i18n/de.ts`, `frontend/src/i18n/fr.ts`

**Interfaces:**
- Consumes: `MAX_LABELS`, `normalizeLabel`, `addLabel`, `removeLabel`.
- Produces: `default function LabelInput(props: { id?: string; testId?: string; labels: string[]; suggestions: string[]; onChange: (labels: string[]) => void; disabled?: boolean })`.

- [ ] **Step 1: Add i18n keys**

Under `media` in each dictionary add (translate `de`/`fr` consistently):

- `labels: 'Labels'` / `'Labels'` / `'Étiquettes'`
- `labelsHint: 'Type a label and press Enter or comma. New labels are created automatically.'`
- `addLabel: 'Add label…'`
- `createLabel: 'Create "{{label}}"'`
- `filterByLabel: 'Filter by label'`
- `allLabels: 'All labels'`
- `noLabels: 'No labels yet'`
- `labelLimit: 'Maximum {{n}} labels per file.'`

- [ ] **Step 2: Implement `LabelInput`**

Requirements:
- Render selected labels as chips with an `×` button each; removing calls `onChange(removeLabel(labels, label))`.
- Text input; `onKeyDown`: `Enter`/`,` calls `commit()`; `Backspace` with empty query removes the last chip; `Escape` closes the suggestion list.
- `commit()`: `onChange(addLabel(props.labels, query()))`, clears the query, keeps focus.
- Suggestion dropdown lists `props.suggestions` filtered by `fuzzyScore` (reuse `~/utils/fuzzy`), excluding already-selected labels. When the typed query normalises to a non-empty label that is not an exact match, prepend a create row labelled with `media.createLabel`.
- Clicking a suggestion/row commits that label.
- Disable input and hide create/remove controls when `props.disabled`, when the record already has `MAX_LABELS`, or when a query would exceed the cap; show `media.labelLimit` when full.
- `data-testid={props.testId}` on the input, `data-testid={props.testId + '-chip-' + label}` on chips, `data-testid={props.testId + '-create'}` on the create row.
- Same visual language as `Combobox` (rounded input, `bg-gray-50 dark:bg-gray-700`, chip `bg-blue-600 text-white`).

- [ ] **Step 3: Verify typecheck**

Run: `cd frontend && npm run typecheck`
Expected: PASS.

- [ ] **Step 4: Commit**

```bash
git add frontend/src/components/ui/LabelInput.tsx frontend/src/i18n/en.ts frontend/src/i18n/de.ts frontend/src/i18n/fr.ts
git commit -m "feat(media): add label chip input and strings"
```

---

### Task 3: Media create/edit loads and saves labels

**Files:**
- Modify: `frontend/src/pages/MediaEdit.tsx`
- Test: `frontend/tests/e2e/media-labels.spec.ts` (first test)

**Interfaces:**
- Consumes: `LabelInput`, `normalizeLabels`, `labelFilterNeedle` (not here), `pb`, `tenantFilter`.
- Produces: media records whose `labels` round-trip through create and update; `data-testid="media-labels"` input.

- [ ] **Step 1: Write the failing E2E test**

Create `frontend/tests/e2e/media-labels.spec.ts` with the standard `getContext(page)` + `loginAsUser()`/`waitForDashboard()` setup used by `media.spec.ts`, then:

```ts
test('creates media with labels and persists them across reload', async ({ page }) => {
  await page.goto(ctx.frontendUrl + '/media/new');
  await page.locator('#media-file').setInputFiles('tests/fixtures/test-image.png');
  const labels = page.getByTestId('media-labels');
  await labels.fill('hero');
  await labels.press('Enter');
  await labels.fill('summer sale');
  await labels.press('Enter');
  await page.getByRole('button', { name: 'Upload' }).click();
  await page.waitForURL(/\/media\/(?!new$)[a-z0-9]+$/);
  await expect(page.getByTestId('media-labels-chip-hero')).toBeVisible();
  await expect(page.getByTestId('media-labels-chip-summer sale')).toBeVisible();
  await page.reload();
  await page.waitForSelector('h1:has-text("Edit Media")');
  await expect(page.getByTestId('media-labels-chip-hero')).toBeVisible();
  await expect(page.getByTestId('media-labels-chip-summer sale')).toBeVisible();
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd frontend && npx playwright test tests/e2e/media-labels.spec.ts`
Expected: FAIL — `media-labels` test id not found.

- [ ] **Step 3: Wire labels into `MediaEdit`**

- `formData` signal gains `labels: [] as string[]`.
- `applyRecord(record)` sets `labels: normalizeLabels(record.labels)`.
- `setFile()` leaves labels untouched.
- Add a `suggestions` resource: `pb.collection('media').getFullList<Media>({ fields: 'labels', filter: tenantFilter() })` mapped through `collectLabels`; source includes `tenantStore.version` so it refreshes on tenant change. Reuse it in Tasks 4/5 via the same query (copy the small function; do not create a store yet).
- Render in the details card, above the metadata grid:

```tsx
<div>
  <label class="block text-sm font-medium ...">{i18nStore.t('media.labels')}</label>
  <LabelInput
    id="media-labels"
    testId="media-labels"
    labels={formData().labels}
    suggestions={suggestions()}
    onChange={(labels) => setFormData(d => ({ ...d, labels }))}
  />
  <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('media.labelsHint')}</p>
</div>
```

- Update path: include `labels: formData().labels` in `updateData`.
- Create path: `form.append('labels', JSON.stringify(formData().labels))` **before** `pb.collection('media').create(form)`. If the e2e test still shows no labels after upload, change the create path to: create the record, then `pb.collection('media').update(created.id, { labels: formData().labels })` before navigating.

- [ ] **Step 4: Re-run the test**

Run: `cd frontend && npx playwright test tests/e2e/media-labels.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/MediaEdit.tsx frontend/tests/e2e/media-labels.spec.ts
git commit -m "feat(media): edit and persist labels"
```

---

### Task 4: Media list label filter, column and search

**Files:**
- Modify: `frontend/src/pages/MediaList.tsx`
- Test: `frontend/tests/e2e/media-labels.spec.ts` (extend)

**Interfaces:**
- Consumes: `LabelInput`, `labelFilterNeedle`, `collectLabels`, `normalizeLabels`.
- Produces: `data-testid="media-label-filter"`; search `?q` also matches labels.

- [ ] **Step 1: Extend the E2E spec with the list filter test**

Seed two media records via the admin API (as `media-edit.spec.ts` does), one with `labels: ['hero']` and one with `labels: ['cart']`, and expose their ids as `heroMediaId` / `cartMediaId` in the spec file:

```ts
// In beforeAll (or a shared seed helper): POST /api/collections/media/records
// multipart: { file, filename: 'hero-label.png', original_name: 'hero-label.png',
//              mime_type: 'image/png', labels: JSON.stringify(['hero']), tenant }
// same again for 'cart-label.png' with labels: JSON.stringify(['cart']).
```

Then:

```ts
test('media list filters by label and search matches labels', async ({ page }) => {
  await page.goto(ctx.frontendUrl + '/media');
  await page.getByTestId('media-label-filter').click();
  await page.getByTestId('media-label-filter-option-hero').click();
  await expect(page.locator('tbody')).toContainText('hero-label.png');
  await expect(page.locator('tbody')).not.toContainText('cart-label.png');

  await page.getByTestId('media-label-filter').fill('');
  await page.getByTestId('media-search').fill('hero');
  await expect(page.locator('tbody')).toContainText('hero-label.png');
});

test('label disappears from suggestions when no media uses it', async ({ page }) => {
  await page.goto(`${ctx.frontendUrl}/media/${heroMediaId}`);
  await page.getByTestId('media-labels-chip-hero').getByRole('button').click();
  await page.getByRole('button', { name: 'Save Changes' }).click();
  await expect(page.locator('text=Media saved successfully!')).toBeVisible();

  await page.goto(ctx.frontendUrl + '/media');
  await page.getByTestId('media-label-filter').click();
  await expect(page.getByTestId('media-label-filter-option-hero')).toHaveCount(0);
});
```

- [ ] **Step 2: Run it to verify it fails**

Run: `cd frontend && npx playwright test tests/e2e/media-labels.spec.ts`
Expected: FAIL — `media-label-filter` not found.

- [ ] **Step 3: Implement**

- `fetchMedia` source gains `label`; when set, push `pb.filter('labels ~ {:needle}', { needle: labelFilterNeedle(src.label) })`. Extend the text search to `(filename ?~ {:q} || original_name ?~ {:q} || labels ~ {:q})`.
- New signals `filterLabel`; reset `page` on change.
- Suggestion resource: same `getFullList({ fields: 'labels', filter: tenantFilter() })` aggregate, keyed on `tenantStore.version` and `sidebarStore.version` (so deletes/edits refresh).
- Add a `Combobox` labelled `media.filterByLabel`, `testId="media-label-filter"`, options from aggregated labels, `clearLabel={i18nStore.t('media.allLabels')}`, next to the type filter.
- Add a table column `labels` (label `i18nStore.t('media.labels')`) rendering chips (`inline-flex` small spans) or `-` when empty.

- [ ] **Step 4: Re-run the spec**

Run: `cd frontend && npx playwright test tests/e2e/media-labels.spec.ts`
Expected: PASS (both tests).

- [ ] **Step 5: Commit**

```bash
git add frontend/src/pages/MediaList.tsx frontend/tests/e2e/media-labels.spec.ts
git commit -m "feat(media): filter media list by label"
```

---

### Task 5: Label filter in product and category media pickers

**Files:**
- Modify: `frontend/src/pages/ProductEdit.tsx`
- Modify: `frontend/src/pages/CategoryEdit.tsx`
- Test: `frontend/tests/e2e/media-labels.spec.ts` (extend)

**Interfaces:**
- Consumes: `collectLabels`, `labelMatches`, `Combobox`.

- [ ] **Step 1: Extend the E2E spec**

```ts
test('product media picker filters by label', async ({ page }) => {
  await page.goto(ctx.frontendUrl + '/products/new');
  await page.waitForSelector('[data-testid="prod-media-picker"]');
  await page.getByTestId('prod-media-label-filter').click();
  await page.getByTestId('prod-media-label-filter-option-hero').click();
  await expect(page.getByTestId(`prod-media-pick-${heroMediaId}`)).toBeVisible();
  await expect(page.getByTestId(`prod-media-pick-${cartMediaId}`)).toHaveCount(0);
});
```

Add the analogous assertion path for `/categories/new` with `cat-media-label-filter`.

- [ ] **Step 2: Run it to verify it fails**

Run: `cd frontend && npx playwright test tests/e2e/media-labels.spec.ts`
Expected: FAIL — filter test ids not found.

- [ ] **Step 3: Implement in `ProductEdit`**

- Add `filterLabel` signal and a suggestions resource (same aggregate query, keyed on `tenantStore.version`).
- Above the grid (`data-testid="prod-media-picker"`), render a `Combobox` with `testId="prod-media-label-filter"` and `clearLabel={i18nStore.t('media.allLabels')}`.
- Wrap the `<For each={media()?.items || []}>` source in `createMemo` filtering by `labelMatches(m.labels, filterLabel())` when a label is set.

- [ ] **Step 4: Implement in `CategoryEdit`**

Same as Step 3 with ids `cat-media-label-filter`. Read the existing `media()` resource and picker markup first; the filter only affects the picker grid, not `selectedMedia()`.

- [ ] **Step 5: Re-run the spec**

Run: `cd frontend && npx playwright test tests/e2e/media-labels.spec.ts`
Expected: PASS (all four tests).

- [ ] **Step 6: Commit**

```bash
git add frontend/src/pages/ProductEdit.tsx frontend/src/pages/CategoryEdit.tsx frontend/tests/e2e/media-labels.spec.ts
git commit -m "feat(media): filter media pickers by label"
```

---

### Task 6: Documentation

**Files:**
- Modify: `site/src/content/docs/docs/catalog.md`
- Modify: `site/src/content/docs/docs/features.md`
- Modify: `site/src/pages/index.astro` (media card copy, only if it stays one sentence)

- [ ] **Step 1: Update `catalog.md`**

In the media section add a **Labels** subsection: chip input on create/edit, Enter/comma to create, suggestions from existing labels, max 5 × 40 chars, label filter on the media list, label filter above the product/category pickers, and that labels exist only while a media record uses them.

- [ ] **Step 2: Update `features.md`**

Add a "Media labels" row under Catalog: free-form labels per file, inline creation, filtered lists and pickers.

- [ ] **Step 3: Build the site**

Run: `cd site && npm run build`
Expected: build completes, `/docs/catalog/` and `/docs/features/` contain the new text.

- [ ] **Step 4: Commit**

```bash
git add site/src/content/docs/docs/catalog.md site/src/content/docs/docs/features.md site/src/pages/index.astro
git commit -m "docs(site): document media labels"
```

---

### Task 7: Full verification

- [ ] **Step 1: Run frontend checks**

Run: `cd frontend && npm run typecheck && npm test`
Expected: typecheck clean, all unit tests pass (including `labels.test.ts`).

- [ ] **Step 2: Run the affected E2E suites**

Run: `cd frontend && npm run build && npx playwright test tests/e2e/media-labels.spec.ts tests/e2e/media.spec.ts tests/e2e/media-edit.spec.ts tests/e2e/media-crop.spec.ts tests/e2e/products.spec.ts tests/e2e/categories.spec.ts`
Expected: PASS; ignore only pre-existing `toHaveScreenshot` pixel diffs in list-page snapshots.

- [ ] **Step 3: Verify the migration applies on a fresh container**

Confirm the e2e global setup boots a fresh PocketBase and the media creation test in Task 3 passes — that proves `1780003000_add_media_labels.js` ran. No separate command needed.

- [ ] **Step 4: Commit any fixes**

```bash
git add -A
git commit -m "test(media): stabilise label coverage"
```

- [ ] **Step 5: Note the OpenAPI spec**

The committed `site/public/openapi.json` is generated from migrations by `scripts/generate-openapi.sh`. Do **not** run it in this change; the `labels` field appears in the spec the next time the release process regenerates it.
