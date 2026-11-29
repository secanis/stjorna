---
title: Feature overview
description: Everything STJÓRNA ships with, and where to read more.
---

This page is the complete inventory of STJÓRNA's features. Each row links to the page that covers
it in detail.

## Catalog

| Feature | What it does |
|---|---|
| Products | Create, edit and delete products with name, slug, category, price, description, active flag, sort order, custom JSON fields and an ordered media gallery. See [Catalog management](/docs/catalog/#products). |
| Categories | Create, edit and delete categories with a name, slug, description, active flag, sort order and a single cover image. See [Catalog management](/docs/catalog/#categories). |
| Media library | Upload images and videos by drag-and-drop or file picker (up to 500 MiB), with automatic thumbnails, search, type filter and usage counts. See [Catalog management](/docs/catalog/#media). |
| Media labels | Up to 5 free-form labels per file, created inline while typing; labels filter the media list and the product/category pickers. |
| Image cropping | Crop an image in the browser before uploading or replace the stored file with the cropped version. |
| Ordered galleries | Pick media from the library and drag to reorder it per product; the first item is the cover. |
| Public media links | Opt a single image or video in as **public** and get a stable, token-free URL for embedding on any website. See [Embedding media](/docs/embedding-media/#b-single-file-embed-public-url). |
| Active flags | Products and categories can be deactivated without deleting them. |
| Custom fields | Attach arbitrary JSON key/value data to a product for storefront-specific attributes. |

## Dashboard and insight

| Feature | What it does |
|---|---|
| Dashboard | Counters for products, categories, media and users plus the most recent activity, scoped to the selected tenant. |
| Statistics | Per-tenant record counts, storage totals (total, average, largest file, per file type) and 30-day activity. Superusers can open the same snapshot for any tenant. |
| Activity log | Audit trail of create/update/delete events with filters (action, date range, name search) and links to the affected record. |

## Tenancy and access

| Feature | What it does |
|---|---|
| Multi-tenant isolation | Products, categories and media are scoped to a tenant and enforced by API rules, not only the UI. |
| Tenant switcher | Switch scope from the header. The choice is remembered per user, and switching always returns to the dashboard. |
| Tenant branding | Per-tenant logo (media record) and header background colours for light and dark mode. |
| Roles | `viewer`, `editor` and `admin` per tenant; only admins manage members, only editors and admins write content. See [Authentication & roles](/docs/auth-roles/). |
| User management | Invite a new user or attach an existing one, assign a tenant role, change roles and remove memberships. |
| Superusers | Instance operators with their own account list, password changes and enable/disable switch. |
| API keys | Read-only, single-tenant keys for storefronts and backends, with revocation. See [API keys](/docs/api-keys/). |
| OIDC / SSO | Map identity-provider groups to tenants and roles on every login. See [OIDC / SSO](/docs/oidc/). |

## Security and operations

| Feature | What it does |
|---|---|
| Email OTP / MFA | Superuser email one-time codes, optional enforcement for regular users. Configured in **Settings → Security**. |
| Superuser IP allowlist | Restrict superuser logins to IP ranges, via environment variable or instance settings. |
| SMTP | Outgoing mail server with test send, used for OTP codes and verification emails. |
| Backups | Create, download and delete PocketBase backups, plus scheduled backups on a cron expression with a retention limit. |
| Storage | Local filesystem or S3-compatible bucket (AWS S3, Cloudflare R2, Backblaze B2, MinIO). See [Storage](/docs/storage/). |
| Setup wizard | Four guided steps from an empty instance to the first tenant and admin account. See [Getting started](/docs/getting-started/). |

## Developer and UX

| Feature | What it does |
|---|---|
| REST API | PocketBase collection API with tenant-aware access rules. |
| OpenAPI + Swagger UI | Live OpenAPI 3.0 spec on every instance in three tiers (public, private, admin). See [API reference](/docs/api/). |
| Storefront demo | A small SolidJS storefront in `demo/` showing the API-key + media flow. See [Embedding media](/docs/embedding-media/). |
| Languages | English, German and French UI, switchable at runtime. |
| Theme | Light, dark or follow-the-system appearance, stored in the browser. |
