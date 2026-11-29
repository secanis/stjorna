---
title: Catalog management
description: Manage media, categories and products in the STJÓRNA admin UI.
---

Everything in this page is scoped to the tenant currently selected in the header. Switch tenants
with the header selector; the app returns to the dashboard after a switch so no record from the
previous tenant stays on screen.

## Media

**Media** is the central library. Products and categories reference media records instead of
uploading their own files.

### Upload

Open **Media → Upload** and drag a file onto the drop zone or pick one with the file browser.

- Images: JPEG, PNG, WebP, GIF.
- Videos: MP4, WebM.
- Maximum size: 500 MiB per file.
- Every upload is stored via the configured storage backend (local disk or S3).

After saving, the editor shows the stored file, its MIME type, size, the protected file and
thumbnail URLs, and (for images) an **Edit image** button that opens the cropper. Applying a crop
replaces the file and regenerates thumbnails.

### Edit and organise

The media list supports free-text search over the filename and original name, an all/image/video
type filter, sortable columns and pagination. Thumbnails are generated on demand.

On a media record you can:

- Rename the display `filename` and adjust the MIME type and size metadata.
- Replace the file with a new upload.
- See **Used in**: every product and category of the tenant that references the media.
- Delete the record. If it is still referenced, the confirmation warns before removing it.

### Labels

Every media record can carry up to **5 free-form labels** (40 characters each), for example
`hero`, `summer sale` or `logo`.

- On the create and edit views, type a label into the **Labels** field and press **Enter** or
  **,**. A label that does not exist yet is created automatically; existing labels are suggested
  as you type.
- Remove a chip with its **×**, or press **Backspace** in the empty input.
- The media list has a **Filter by label** control and a Labels column; the free-text search also
  matches labels.
- The media pickers in product and category editors have the same label filter above the grid.
- Labels are stored on the media record itself, so a label disappears from the suggestions as soon
  as no media record uses it — there is no separate label list to clean up.

### Public links

Tick **Public** on a media record to make that one file anonymously readable through

```
GET /api/stjorna/media/{id}/file
```

The editor shows a copy button for the stable public URL once the record is saved. `?thumb=WxH`
returns a thumbnail. Files that are not marked public stay behind the protected-file endpoint,
which requires a short-lived file token. See
[Embedding media](/docs/embedding-media/#b-single-file-embed-public-url).

The media list shows a globe badge on public records.

## Categories

**Categories** group products and can carry a single cover image.

- Fields: name, slug (auto-generated from the name until you edit it), description, cover media,
  active flag and sort order.
- Pick the cover from the media library; clear it to remove the reference.
- The list searches across name, slug and description, filters by active/inactive, and can be sorted
  and paginated.
- Deactivating a category keeps it and its products in the database but hides it from consumers
  that filter on `active`.

## Products

**Products** are the main catalog entity.

- Fields: name, slug, category, price, description, active flag, sort order and custom fields.
- The category picker is a searchable combobox over the current tenant's categories.
- **Custom fields** are a JSON object, for example:

  ```json
  { "color": "black", "material": "steel", "warranty_years": 2 }
  ```

  Invalid JSON blocks the save with an inline error.
- **Media gallery**: pick any number of items from the media library, then drag the selected
  thumbnails to set their order. The order is stored as-is and the first item is the cover.
- The product list supports search over name, slug and description, a category filter, an
  active/inactive filter, sortable columns and pagination.

## After saving

Saving keeps you in the editor and confirms the save with a banner. Creating a new record redirects
to that record's edit page instead of jumping back to the list, so you can keep working without
losing context.
