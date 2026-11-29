# Media labels — design

Date: 2026-11-29
Status: awaiting approval

## Intent

Media records are currently identifiable only by an id-looking filename and the MIME type, which
makes searching and picking the right asset slow. Give every media record free-form **labels** so
people can find and filter assets by meaning ("hero", "summer-sale", "logo"), and reuse the same
labels as filters in the pickers used by products and categories.

## Goals

- Add/edit labels on the media create and edit views.
- Filter the media list by label.
- Filter the media picker grid in product and category editors by label.
- Create labels inline from the label input (typing a new label creates it).
- No label collection: labels live on the media record, so a label with no media records simply
  stops existing.

## Non-goals

- No global label management screen.
- No renaming/merging of labels across records.
- No per-tenant label colour or ordering metadata.
- No labels on products/categories themselves (only on media).

## Approaches considered

| Approach | Trade-off |
|---|---|
| **A. JSON array field `labels` on `media`** (chosen) | Clean `string[]` API shape, empty default, no extra collection. Filtering relies on PocketBase's `~` over the JSON column, anchored to a quoted element. |
| B. Comma-separated text field | Simpler LIKE filter, but the API returns a string, every consumer splits/joins, and substring collisions need delimiters. |
| C. Separate `labels` collection with a relation | Cleanest filtering and global rename, but introduces a collection, join queries and orphan cleanup — explicitly out of scope. |

## Data model

New migration `pocketbase/pb_migrations/1780003000_add_media_labels.js`:

- Add `labels` as `JSONField` (`maxSize: 16384`) to the `media` collection.
- Default value: empty JSON array (PB zero value `null` is read as `[]` in the frontend).
- Rollback: remove the field; no data migration needed.

`Media` type gains `labels: string[] | null`. All reads go through a helper that normalises
`null`/legacy values to `string[]`.

### Filtering

PocketBase resolves `~` on a JSON field as a LIKE over the serialized JSON. Wrapping the label in
quotes anchors the match to a whole array element:

```ts
pb.filter('labels ~ {:needle}', { needle: `"${label}"` })
```

Label text is restricted (see validation) so it cannot break the JSON or the quoted match. LIKE's
`%`/`_` are escaped by PocketBase's parameter handling.

## Label rules (frontend, `utils/labels.ts`)

- Trim surrounding whitespace, collapse internal whitespace runs to one space.
- Allow letters, digits, spaces and common punctuation; strip `"`, `\` and control characters.
- Max 40 characters, max 5 labels per media record.
- Deduplicate case-insensitively per record (keep the first casing the user typed).
- Empty input does nothing.

Helpers (unit-tested): `normalizeLabel`, `normalizeLabels`, `addLabel`, `removeLabel`,
`labelMatches`, `collectLabels(records)` (flatten + case-insensitive dedupe + sort).

## UX

### Media create/edit

- New `LabelInput` component (`components/ui/LabelInput.tsx`): chips with a remove button, a text
  input, a suggestion dropdown of existing tenant labels filtered fuzzily, and
  "create `<typed>`" behaviour on Enter or comma.
- Backspace on an empty input removes the last chip.
- Props: `labels`, `suggestions`, `onChange`, `disabled`, `id`/`testId`.
- Suggestions come from all media labels in the current tenant
  (`getFullList({ fields: 'labels', filter: tenantFilter() })`, aggregated client-side). Because
  there is no label collection, a label disappears from the suggestions when no record uses it.
- The label field appears in the details card of both create and edit.

### Media list

- Add a label filter combobox next to the type filter; empty means all labels.
- Add a **Labels** column rendering small chips.
- Free-text search also matches labels (`labels ~ {:q}`) alongside filename/original name.
- Suggestion list refreshes on tenant change and after saves/deletes (`tenantStore` +
  `sidebarStore` versions).

### Product and category editors

- Above the media picker grid, add a label filter combobox driven by the same aggregated options.
- Filtering is client-side over the already-fetched picker items (max 200); the selected-media
  area is unaffected.
- Matching is case-insensitive and exact per label.

## Save path

- Media edit: `labels` is sent on update.
- Media create: the multipart `FormData` gets `labels = JSON.stringify(labels)`. If PocketBase does
  not accept a JSON string in multipart for a JSON field, fall back to creating the record and
  immediately patching `labels` (verified in implementation; e2e covers it).

## i18n

New keys in `en.ts`, `de.ts`, `fr.ts` under `media`: `labels`, `labelsHint`, `addLabel`,
`filterByLabel`, `allLabels`, `noLabels`, `labelLimit`.

## Documentation

- `site/src/content/docs/docs/catalog.md`: label creation, chip input and filtering in the media
  section, plus the product/category picker filter.
- `site/src/content/docs/docs/features.md`: add a "Media labels" row.
- Landing page feature grid: mention labels in the catalog/media card if it does not crowd the copy.

## Tests

- Unit (`frontend/src/utils/labels.test.ts`): normalisation, dedupe, limit, collect/flatten,
  filter needle.
- E2E (`frontend/tests/e2e/media-labels.spec.ts`):
  1. Create media with two labels; reload and confirm chips persisted.
  2. Media list filters by label and search matches a label.
  3. Product editor media picker filters by label; selecting from a filtered grid still works.
  4. Removing a label from the last record removes it from the suggested options.
- Existing media specs keep passing (labels default to empty).

## Open decisions left to the builder

- Exact visual spacing of the chip row in the media table.
- Whether to show "create" as a distinct item in the dropdown or just add on Enter (both is best).
- Whether to regenerate `site/public/openapi.json` in this change or at release time; the spec is
  generated from migrations, so the new field appears when the script is next run.
