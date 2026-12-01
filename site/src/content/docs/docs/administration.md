---
title: Administration
description: Tenants, users, statistics, backups and instance settings.
---

The admin UI is role-aware: members see the sections their role allows, superusers see the
instance-wide tools. Every tenant-scoped screen follows the tenant selected in the header.

## Dashboard

The dashboard shows counters for products, categories, media and users in the selected tenant,
plus the latest activity events. Rows link to the affected record, so the dashboard doubles as a
quick "what changed" view.

## Statistics

**Statistics** opens a snapshot for the selected tenant:

- Record counts: products, categories, media, users.
- Labels: the number of distinct labels in use and the five most-used labels, with how many media
  records carry each one.
- Storage: total bytes, average file size, the largest file and a per-file-type breakdown.
- Activity in the last 30 days: products created/updated, media uploaded, categories created.

Superusers get the same snapshot from **Tenants → Statistics** for any tenant, regardless of the
currently selected scope.

## Activity log

**Activities** is the audit trail. It records create, update and delete events with the entity
type, the acting user, a timestamp and a link to the record. Filters cover the action, a date range
and a name search; the list refreshes on demand.

## Tenants (superusers)

**Tenants** lists every tenant with its record counts. From a tenant you can:

- Edit the company name, slug, plan label and custom domain.
- Set the tenant logo by media record ID and choose the header background colours for light and
  dark mode. The header of the app picks these up for that tenant.
- Manage the tenant's members and their roles.
- Open the tenant's statistics.

New tenants are created from the same page; the slug is generated from the name until you change
it.

## Users and roles

Tenant **admins** and superusers manage memberships under **Users**:

- **Invite user** (superuser): creates a new account with a password and attaches it to the
  selected tenant.
- **Add existing user**: searches accounts by email and attaches one to the tenant.
- Change a member's role between `viewer`, `editor` and `admin`.
- Remove a membership without deleting the account.
- The table shows whether an account authenticates locally or via SSO, and all of its tenant
  memberships.

Superusers also manage **Superusers** (instance operators): add an account, change its password,
enable or disable it, or delete it.

See [Authentication & roles](/docs/auth-roles/) for what each role may do.

## Settings

Superusers get the instance settings; tenant admins get the tenant settings page.

| Page | What it controls |
|---|---|
| Instance | Instance name and the superuser IP allowlist. |
| SMTP | Outgoing mail server (host, port, credentials, auth method, TLS, sender name/address) with a test send. Used for OTP codes and verification emails. |
| Security | Enable email OTP for superusers and enforce MFA for regular users. |
| Backup | Create, download and delete backups; enable scheduled backups with a cron expression and a maximum number of kept files. |
| OIDC | Identity provider configuration and group mapping. See [OIDC / SSO](/docs/oidc/). |
| Storage | Local filesystem or S3-compatible bucket. See [Storage](/docs/storage/). |

API keys are managed separately under **API Keys**; see [API keys](/docs/api-keys/).

## Personal preferences

**Profile** shows the account details and memberships, lets the user change their password, and
sets the appearance: light, dark or follow the system theme. The header language switcher toggles
the UI between English, German and French; the choice is stored in the browser.
