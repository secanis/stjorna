import { createSignal, Show, For, onSettled } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { pb } from '~/services/pocketbase';
import type { AuthCollectionModel } from 'pocketbase';
import { authStore } from '~/stores/auth';
import { i18nStore } from '~/i18n';
import { Save, Copy, Check, Info } from '@lucide/solid';
import { PRIMARY_BUTTON_CLASSES } from '~/styles/colors';
import DescriptionBlock from '~/components/settings/DescriptionBlock';
import Combobox from '~/components/ui/Combobox';
import { getConfiguredPbUrl } from '~/services/config';
import { errorMessage } from '~/utils/errors';

interface OidcFormData {
  enabled: boolean;
  providerName: string;
  displayName: string;
  clientId: string;
  clientSecret: string;
  authUrl: string;
  tokenUrl: string;
  userInfoUrl: string;
  scopes: string;
  pkce: boolean;
  groupClaim: string;
  groupPrefix: string;
  groupSeparator: string;
  defaultRole: string;
  roleMapping: string;
  denyOnNoGroup: boolean;
  syncMode: string;
  allowUnverifiedEmail: boolean;
  disablePasswordLogin: boolean;
}

const DEFAULT_ROLE_MAPPING = '_admin:admin,_editor:editor,_viewer:viewer';

interface OidcProviderConfig {
  name?: string;
  displayName?: string;
  clientId?: string;
  clientSecret?: string;
  authURL?: string;
  tokenURL?: string;
  userInfoURL?: string;
  scopes?: string[] | string;
  pkce?: boolean;
  enabled?: boolean;
  extra?: Record<string, unknown>;
}

interface OidcOAuth2Config {
  enabled?: boolean;
  mappedFields?: Record<string, string>;
  providers?: OidcProviderConfig[];
}



function parseRoleMapping(input: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of input.split(',')) {
    const kv = part.split(':');
    if (kv.length === 2) {
      out[String(kv[0]).trim()] = String(kv[1]).trim();
    }
  }
  return out;
}

// OIDC configuration section. Now rendered as a standalone settings sub-page.
export default function OidcSettings() {
  const navigate = useNavigate();
  const [form, setForm] = createSignal<OidcFormData>({
    enabled: false,
    providerName: 'oidc',
    displayName: 'Sign in with OIDC',
    clientId: '',
    clientSecret: '',
    authUrl: '',
    tokenUrl: '',
    userInfoUrl: '',
    scopes: 'openid,email,profile,groups',
    pkce: true,
    groupClaim: 'groups',
    groupPrefix: '',
    groupSeparator: '_',
    defaultRole: 'viewer',
    roleMapping: DEFAULT_ROLE_MAPPING,
    denyOnNoGroup: true,
    syncMode: 'replace-oidc',
    allowUnverifiedEmail: false,
    disablePasswordLogin: false,
  });

  const [settingsId, setSettingsId] = createSignal<string | null>(null);
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  const [success, setSuccess] = createSignal(false);
  const [hasExistingSecret, setHasExistingSecret] = createSignal(false);
  const [tenantSlugs, setTenantSlugs] = createSignal<string[]>([]);
  const [copiedGroup, setCopiedGroup] = createSignal('');

  // Live preview of the group names the hook expects, derived from the
  // current (possibly unsaved) form values. Mirrors resolveGroupMembership()
  // in oidc_groups.pb.js: strip prefix, split at the LAST separator, map the
  // suffix through the role mapping; unknown suffixes fall back to the
  // default role.
  const groupExamples = () => {
    const f = form();
    const mapping = parseRoleMapping(f.roleMapping || DEFAULT_ROLE_MAPPING);
    const suffixes = Object.keys(mapping);
    const slugs = tenantSlugs().length > 0 ? tenantSlugs().slice(0, 3) : ['<tenant-slug>'];
    return slugs.map((slug) => ({
      slug,
      groups: suffixes.map((suffix) => ({
        group: `${f.groupPrefix}${slug}${suffix}`,
        role: mapping[suffix],
      })),
    }));
  };

  const copyGroup = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedGroup(text);
      setTimeout(() => setCopiedGroup((cur) => (cur === text ? '' : cur)), 1500);
    } catch {
      /* clipboard unavailable (non-secure context) — ignore */
    }
  };

  onSettled(() => {
  void Promise.resolve().then(async () => {
    if (!authStore.isAuthenticated()) {
      navigate('/login', { replace: true });
      return;
    }
    if (!authStore.isPBAdmin) {
      navigate('/', { replace: true });
      return;
    }

    try {
      // Load instance_settings OIDC mapping config.
      const settingsRes = await pb.collection('instance_settings').getList(1, 1);
      let providerName = 'oidc';
      if (settingsRes.items.length > 0) {
        const s = settingsRes.items[0];
        setSettingsId(s.id);
        providerName = String(s.oidc_provider_name || 'oidc');
        const rm = String(s.oidc_role_mapping || '');
        setForm({
          enabled: !!s.oidc_enabled,
          providerName,
          displayName: String(s.oidc_display_name || 'Sign in with OIDC'),
          clientId: String(s.oidc_client_id || ''),
          clientSecret: '',
          authUrl: String(s.oidc_auth_url || ''),
          tokenUrl: String(s.oidc_token_url || ''),
          userInfoUrl: String(s.oidc_user_info_url || ''),
          scopes: String(s.oidc_scopes || 'openid,email,profile,groups'),
          pkce: true,
          groupClaim: String(s.oidc_group_claim || 'groups'),
          groupPrefix: String(s.oidc_group_prefix || ''),
          groupSeparator: String(s.oidc_group_separator || '_'),
          defaultRole: String(s.oidc_default_role || 'viewer'),
          roleMapping: rm || DEFAULT_ROLE_MAPPING,
          denyOnNoGroup: s.oidc_deny_on_no_group !== false,
          syncMode: String(s.oidc_sync_mode || 'replace-oidc'),
          allowUnverifiedEmail: !!s.oidc_allow_unverified_email,
          disablePasswordLogin: !!s.oidc_disable_password_login,
        });
      }

      // Load the actual OIDC provider config from the users auth collection.
      const usersColl = await pb.collections.getOne<AuthCollectionModel>('users');
      const oauth2 = usersColl.oauth2 as unknown as OidcOAuth2Config;
      const provider = (oauth2.providers ?? []).find((p) =>
        p.name === providerName || p.name === 'oidc'
      );
      if (provider) {
        setForm((f) => ({
          ...f,
          providerName: String(provider.name || f.providerName),
          displayName: String(provider.displayName || f.displayName),
          clientId: String(provider.clientId || f.clientId || ''),
          authUrl: String(provider.authURL || f.authUrl || ''),
          tokenUrl: String(provider.tokenURL || f.tokenUrl || ''),
          userInfoUrl: String(provider.userInfoURL || f.userInfoUrl || ''),
          scopes: Array.isArray(provider.scopes) ? provider.scopes.join(',') : f.scopes,
          pkce: provider.pkce !== false,
          enabled: !!provider.enabled || f.enabled,
        }));
        setHasExistingSecret(!!provider.clientSecret);
      }

      // Reflect current password auth state.
      setForm((f) => ({ ...f, disablePasswordLogin: usersColl.passwordAuth.enabled === false }));
    } catch (e: unknown) {
      setError(errorMessage(e, i18nStore.t('oidc.failedToLoad')));
    } finally {
      // Tenant slugs for the group-format preview box (superuser-only page).
      try {
        const tenantsRes = await pb.collection('tenants').getList(1, 50, { sort: 'name' });
        setTenantSlugs(tenantsRes.items.map((t) => String(t.slug || '')).filter(Boolean));
      } catch {
        /* preview falls back to a placeholder slug */
      }

      setLoading(false);
    }
  });
});

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess(false);

    const f = form();

    if (f.enabled) {
      if (!f.clientId) { setError(i18nStore.t('oidc.clientIdRequired')); setSaving(false); return; }
      if (!f.authUrl) { setError(i18nStore.t('oidc.authUrlRequired')); setSaving(false); return; }
      if (!f.tokenUrl) { setError(i18nStore.t('oidc.tokenUrlRequired')); setSaving(false); return; }
      // PocketBase requires a client secret even for the generic OIDC slot
      // when PKCE is enabled, so we enforce it unconditionally.
      if (!f.clientSecret && !hasExistingSecret()) {
        setError(i18nStore.t('oidc.clientSecretRequired'));
        setSaving(false);
        return;
      }
      const mapping = parseRoleMapping(f.roleMapping);
      if (!mapping['_admin'] || !mapping['_editor'] || !mapping['_viewer']) {
        setError(i18nStore.t('oidc.roleMappingRequired'));
        setSaving(false);
        return;
      }
    }

    if (f.disablePasswordLogin && !f.enabled) {
      setError(i18nStore.t('oidc.cannotDisablePassword'));
      setSaving(false);
      return;
    }

    try {
      // Save instance_settings mapping config.
      //
      // T-07.1: the client secret is NEVER written to instance_settings
      // (its oidc_client_secret column was dropped in migration
      // 1770001600). The only copy lives on the `users` auth collection's
      // oauth2.providers[] entry, updated further below and only when the
      // user typed a new value. On a fresh install with no existing
      // secret, clientSecret is validated as required by the check above
      // (hasExistingSecret is false).
      const instancePayload: Record<string, unknown> = {
        oidc_enabled: f.enabled,
        oidc_provider_name: f.providerName,
        oidc_display_name: f.displayName,
        oidc_client_id: f.clientId,
        oidc_auth_url: f.authUrl,
        oidc_token_url: f.tokenUrl,
        oidc_user_info_url: f.userInfoUrl,
        oidc_scopes: f.scopes,
        oidc_group_claim: f.groupClaim,
        oidc_group_prefix: f.groupPrefix,
        oidc_group_separator: f.groupSeparator,
        oidc_default_role: f.defaultRole,
        oidc_role_mapping: f.roleMapping,
        oidc_deny_on_no_group: f.denyOnNoGroup,
        oidc_sync_mode: f.syncMode,
        oidc_allow_unverified_email: f.allowUnverifiedEmail,
        oidc_disable_password_login: f.disablePasswordLogin,
      };
      if (settingsId()) {
        await pb.collection('instance_settings').update(settingsId()!, instancePayload);
      } else {
        const created = await pb.collection('instance_settings').create(instancePayload);
        setSettingsId(created.id);
      }

      // Update the OIDC provider config on the users auth collection.
      const usersColl = await pb.collections.getOne<AuthCollectionModel>('users');
      const oauth2 = usersColl.oauth2 as unknown as OidcOAuth2Config;
      const mappedFields = oauth2.mappedFields ?? { id: '', name: 'name', username: '', avatarURL: '' };

      const providers = (oauth2.providers ?? []).filter((p) => p.name !== f.providerName);

      const newProvider: OidcProviderConfig = {
        name: f.providerName,
        clientId: f.clientId,
        authURL: f.authUrl,
        tokenURL: f.tokenUrl,
        userInfoURL: f.userInfoUrl,
        displayName: f.displayName,
        pkce: f.pkce,
        extra: {},
      };
      // Only send a new secret when the user typed one. Omitting it keeps the
      // existing secret on the server.
      if (f.clientSecret) {
        newProvider.clientSecret = f.clientSecret;
      }
      if (f.scopes) {
        newProvider.scopes = f.scopes.split(',').map((s) => s.trim()).filter(Boolean);
      }
      if (f.enabled) {
        providers.push(newProvider);
      }

      await pb.collections.update(usersColl.id, {
        oauth2: {
          enabled: f.enabled,
          mappedFields,
          providers,
        },
        passwordAuth: {
          enabled: !f.disablePasswordLogin,
          identityFields: ['email'],
        },
      });

      setHasExistingSecret(f.enabled && (!!f.clientSecret || hasExistingSecret()));
      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (err: unknown) {
      setError(errorMessage(err, i18nStore.t('oidc.failedToSave')));
    } finally {
      setSaving(false);
    }
  };

  const redirectUrl = () => {
    const base = getConfiguredPbUrl() || window.location.origin;
    return `${base}/api/oauth2-redirect`;
  };

  return (
    <div class="space-y-6 max-w-3xl">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white">{i18nStore.t('oidc.title')}</h1>

      <DescriptionBlock>
        <p>{i18nStore.t('oidc.description')}</p>
      </DescriptionBlock>

      <Show when={loading()}>
        <div class="text-gray-500 dark:text-gray-400">{i18nStore.t('common.loading')}</div>
      </Show>

      <Show when={error() && !loading()}>
        <div class="bg-red-500/10 border border-red-500 rounded p-4 text-red-600 dark:text-red-400 text-sm">
          {error()}
        </div>
      </Show>

      <Show when={success()}>
        <div class="bg-green-500/10 border border-green-500 rounded p-4 text-green-600 dark:text-green-400 text-sm">
          {i18nStore.t('oidc.saved')}
        </div>
      </Show>

      <Show when={!loading()}>
        <form onSubmit={handleSubmit} class="bg-white dark:bg-gray-800 rounded-lg p-6 space-y-6">
          <div>
            <label class="flex items-center gap-3">
              <input
                type="checkbox"
                checked={form().enabled}
                onChange={(e) => setForm((f) => ({ ...f, enabled: e.currentTarget.checked }))}
              />
              <span class="text-gray-900 dark:text-white font-medium">{i18nStore.t('oidc.enable')}</span>
            </label>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.providerSlot')}</label>
              <input
                type="text"
                value={form().providerName}
                onInput={(e) => setForm((f) => ({ ...f, providerName: e.currentTarget.value.trim() }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('oidc.providerSlotHint')}</p>
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.displayName')}</label>
              <input
                type="text"
                value={form().displayName}
                onInput={(e) => setForm((f) => ({ ...f, displayName: e.currentTarget.value }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.clientId')}</label>
              <input
                type="text"
                value={form().clientId}
                onInput={(e) => setForm((f) => ({ ...f, clientId: e.currentTarget.value.trim() }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.clientSecret')}</label>
              <input
                type="password"
                value={form().clientSecret}
                placeholder={hasExistingSecret() ? '••••••••' : ''}
                onInput={(e) => setForm((f) => ({ ...f, clientSecret: e.currentTarget.value }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {hasExistingSecret() && !form().clientSecret
                  ? i18nStore.t('oidc.leaveBlankSecret')
                  : i18nStore.t('oidc.secretRequiredHint')}
              </p>
            </div>
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.authUrl')}</label>
            <input
              type="url"
              value={form().authUrl}
              onInput={(e) => setForm((f) => ({ ...f, authUrl: e.currentTarget.value.trim() }))}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
            />
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.tokenUrl')}</label>
              <input
                type="url"
                value={form().tokenUrl}
                onInput={(e) => setForm((f) => ({ ...f, tokenUrl: e.currentTarget.value.trim() }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
            </div>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.userInfoUrl')}</label>
              <input
                type="url"
                value={form().userInfoUrl}
                onInput={(e) => setForm((f) => ({ ...f, userInfoUrl: e.currentTarget.value.trim() }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('oidc.userInfoHint')}</p>
            </div>
          </div>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.scopes')}</label>
              <input
                type="text"
                value={form().scopes}
                onInput={(e) => setForm((f) => ({ ...f, scopes: e.currentTarget.value }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('oidc.scopesHint')}</p>
            </div>

            <div class="flex items-center">
              <label class="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={form().pkce}
                  onChange={(e) => setForm((f) => ({ ...f, pkce: e.currentTarget.checked }))}
                />
                <span class="text-gray-900 dark:text-white font-medium">{i18nStore.t('oidc.usePkce')}</span>
              </label>
            </div>
          </div>

          <div class="border-t border-gray-200 dark:border-gray-700 pt-6">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-4">{i18nStore.t('oidc.groupMapping')}</h2>

            <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.groupsClaim')}</label>
                <input
                  type="text"
                  value={form().groupClaim}
                  onInput={(e) => setForm((f) => ({ ...f, groupClaim: e.currentTarget.value.trim() }))}
                  class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
                />
              </div>

              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.groupPrefix')}</label>
                <input
                  type="text"
                  value={form().groupPrefix}
                  onInput={(e) => setForm((f) => ({ ...f, groupPrefix: e.currentTarget.value.trim() }))}
                  class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
                />
                <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('oidc.groupPrefixHint')}</p>
              </div>

              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.separator')}</label>
                <input
                  type="text"
                  value={form().groupSeparator}
                  onInput={(e) => setForm((f) => ({ ...f, groupSeparator: e.currentTarget.value }))}
                  class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
                />
              </div>

              <div>
                <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.defaultRole')}</label>
                <Combobox
                  value={form().defaultRole}
                  onChange={(v) => setForm((f) => ({ ...f, defaultRole: v }))}
                  options={[
                    { value: 'viewer', label: i18nStore.t('common.viewer') },
                    { value: 'editor', label: i18nStore.t('common.editor') },
                    { value: 'admin', label: i18nStore.t('common.admin') },
                  ]}
                  placeholder={i18nStore.t('common.selectRole')}
                  allowClear={false}
                />
              </div>
            </div>

            <div class="mt-4">
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.roleMapping')}</label>
              <input
                type="text"
                value={form().roleMapping}
                onInput={(e) => setForm((f) => ({ ...f, roleMapping: e.currentTarget.value }))}
                class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white"
              />
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('oidc.roleMappingHint')}</p>
            </div>

            <div class="mt-4 bg-blue-50 dark:bg-blue-900/20 border border-blue-200 dark:border-blue-800 rounded p-4">
              <div class="flex items-start gap-2">
                <Info size={16} class="text-blue-600 dark:text-blue-400 mt-0.5 flex-shrink-0" />
                <div class="text-sm text-blue-900 dark:text-blue-200 space-y-2 min-w-0">
                  <p>
                    {i18nStore.t('oidc.expectedGroupFormat')}{' '}
                    <code class="font-mono bg-blue-100 dark:bg-blue-900/40 px-1 rounded">
                      {form().groupPrefix || ''}&lt;tenant-slug&gt;&lt;suffix&gt;
                    </code>
                  </p>
                  <p class="text-xs text-blue-800 dark:text-blue-300">
                    {i18nStore.t('oidc.groupFormatHint')}{' '}
                    <code class="font-mono">{form().groupSeparator || '_'}</code>. {i18nStore.t('oidc.createGroupsHint')}
                  </p>
                  <For each={groupExamples()}>
                    {(ex) => (
                      <div class="space-y-1">
                        <For each={ex.groups}>
                          {(g) => (
                            <div class="flex items-center gap-2">
                              <code class="font-mono text-xs bg-white dark:bg-gray-800 border border-blue-200 dark:border-blue-800 rounded px-2 py-1 break-all">
                                {g.group}
                              </code>
                              <span class="text-xs text-blue-800 dark:text-blue-300">→ {g.role}</span>
                              <button
                                type="button"
                                title={i18nStore.t('oidc.copyGroupName')}
                                onClick={() => copyGroup(g.group)}
                                class="text-blue-600 dark:text-blue-400 hover:text-blue-800 dark:hover:text-blue-200"
                              >
                                <Show when={copiedGroup() === g.group} fallback={<Copy size={14} />}>
                                  <Check size={14} />
                                </Show>
                              </button>
                            </div>
                          )}
                        </For>
                      </div>
                    )}
                  </For>
                  <p class="text-xs text-blue-800 dark:text-blue-300">
                    {i18nStore.t('oidc.unknownSuffixHint', { role: form().defaultRole })}{' '}
                    {form().denyOnNoGroup ? i18nStore.t('oidc.areDeniedLogin') : i18nStore.t('oidc.getNoTenantAccess')}.
                  </p>
                </div>
              </div>
            </div>

            <div class="mt-4 flex flex-col gap-3">
              <label class="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={form().denyOnNoGroup}
                  onChange={(e) => setForm((f) => ({ ...f, denyOnNoGroup: e.currentTarget.checked }))}
                />
                <span class="text-gray-900 dark:text-white font-medium">{i18nStore.t('oidc.denyOnNoGroup')}</span>
              </label>
            </div>
          </div>

          <div class="border-t border-gray-200 dark:border-gray-700 pt-6">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-4">{i18nStore.t('oidc.syncSecurity')}</h2>

            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('oidc.syncMode')}</label>
              <Combobox
                value={form().syncMode}
                onChange={(v) => setForm((f) => ({ ...f, syncMode: v }))}
                options={[
                  { value: 'replace-oidc', label: i18nStore.t('oidc.syncModeReplace') },
                  { value: 'additive', label: i18nStore.t('oidc.syncModeAdditive') },
                ]}
                placeholder={i18nStore.t('oidc.selectSyncMode')}
                allowClear={false}
              />
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {i18nStore.t('oidc.syncModeHint')}
              </p>
            </div>

            <div class="mt-4">
              <label class="flex items-center gap-3">
                <input
                  type="checkbox"
                  checked={form().allowUnverifiedEmail}
                  onChange={(e) => setForm((f) => ({ ...f, allowUnverifiedEmail: e.currentTarget.checked }))}
                />
                <span class="text-gray-900 dark:text-white font-medium">{i18nStore.t('oidc.allowUnverified')}</span>
              </label>
              <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {i18nStore.t('oidc.allowUnverifiedHint')}{' '}
                <code class="font-mono">email_verified: true</code>. {i18nStore.t('oidc.accountTakeoverTail')}
              </p>
            </div>
          </div>

          <div class="border-t border-gray-200 dark:border-gray-700 pt-6">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-4">{i18nStore.t('oidc.passwordLogin')}</h2>
            <label class="flex items-center gap-3">
              <input
                type="checkbox"
                checked={form().disablePasswordLogin}
                onChange={(e) => setForm((f) => ({ ...f, disablePasswordLogin: e.currentTarget.checked }))}
              />
              <span class="text-gray-900 dark:text-white font-medium">{i18nStore.t('oidc.disablePasswordLogin')}</span>
            </label>
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {i18nStore.t('oidc.disablePasswordHint')}
            </p>
          </div>

          <div class="border-t border-gray-200 dark:border-gray-700 pt-6">
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-2">{i18nStore.t('oidc.redirectUrl')}</h2>
            <p class="text-sm text-gray-600 dark:text-gray-400 break-all font-mono bg-gray-50 dark:bg-gray-700 rounded p-2">
              {redirectUrl()}
            </p>
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">{i18nStore.t('oidc.redirectHint')}</p>
          </div>

          <button
            type="submit"
            disabled={saving()}
            class={`${PRIMARY_BUTTON_CLASSES} text-gray-900 dark:text-white font-medium py-2 px-6 rounded disabled:opacity-50 flex items-center gap-2`}
          >
            <Save size={16} />
            {saving() ? i18nStore.t('settings.saving') : i18nStore.t('oidc.saveOidcSettings')}
          </button>
        </form>
      </Show>
    </div>
  );
}
