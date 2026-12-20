import { createSignal, Show, onSettled } from 'solid-js';
import { useNavigate } from '@solidjs/router';
import { pb } from '~/services/pocketbase';
import { authStore } from '~/stores/auth';
import { i18nStore } from '~/i18n';
import { Save, RefreshCw, Copy, Check } from '@lucide/solid';
import { PRIMARY_BUTTON_CLASSES } from '~/styles/colors';
import DescriptionBlock from '~/components/settings/DescriptionBlock';
import { errorMessage } from '~/utils/errors';

interface InstanceSettings {
  id?: string;
  instance_name: string;
}

export default function InstanceSettings() {
  const navigate = useNavigate();

  const [formData, setFormData] = createSignal<InstanceSettings>({
    instance_name: 'STJÓRNA',
  });
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  const [success, setSuccess] = createSignal(false);
  const [superuserIPs, setSuperuserIPs] = createSignal('');

  const [telemetryLoading, setTelemetryLoading] = createSignal(true);
  const [telemetryLoaded, setTelemetryLoaded] = createSignal(false);
  const [telemetryId, setTelemetryId] = createSignal<string | null>(null);
  // Default false: the toggle must never read "enabled" before a successful
  // load proves it (a failed load would otherwise invert the real opt-out).
  const [telemetryEnabled, setTelemetryEnabled] = createSignal(false);
  const [telemetryInstanceId, setTelemetryInstanceId] = createSignal('');
  const [telemetryLastPing, setTelemetryLastPing] = createSignal('');
  const [telemetrySaving, setTelemetrySaving] = createSignal(false);
  const [telemetryRotating, setTelemetryRotating] = createSignal(false);
  const [telemetryStatus, setTelemetryStatus] = createSignal('');
  const [telemetryError, setTelemetryError] = createSignal('');
  const [copiedId, setCopiedId] = createSignal(false);

  const loadTelemetry = async () => {
    try {
      const res = await pb.collection('instance_settings').getList(1, 1);
      if (res.items.length > 0) {
        const s = res.items[0];
        setTelemetryId(s.id);
        setTelemetryEnabled(s.telemetry_disabled !== true);
        setTelemetryInstanceId(String(s.telemetry_instance_id || ''));
        setTelemetryLastPing(String(s.telemetry_last_ping || ''));
      } else {
        setTelemetryId(null);
        setTelemetryEnabled(true);
        setTelemetryInstanceId('');
        setTelemetryLastPing('');
      }
      setTelemetryLoaded(true);
    } catch (e: unknown) {
      setTelemetryError(errorMessage(e, i18nStore.t('instanceSettings.telemetryFailedToLoad')));
    } finally {
      setTelemetryLoading(false);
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

    // Telemetry state is independent of the app-name form; load it in
    // parallel so the card doesn't wait on the settings call above.
    loadTelemetry();

    try {
      // T-22: PocketBase's meta.appName is the single source of truth for
      // the instance name (instance_settings.instance_name was dropped).
      const settings = await pb.settings.getAll();
      setFormData({ instance_name: settings.meta?.appName || 'STJÓRNA' });
      const ips = Array.isArray(settings.superuserIPs) ? settings.superuserIPs : [];
      setSuperuserIPs(ips.join('\n'));
    } catch (e: unknown) {
      console.warn('Failed to load instance settings:', errorMessage(e));
    } finally {
      setLoading(false);
    }
  });
});

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess(false);

    try {
      // The instance name is PocketBase's app name (used in system emails).
      const settings = await pb.settings.getAll();
      const ips = superuserIPs()
        .split(/[\s,]+/)
        .map((ip) => ip.trim())
        .filter(Boolean);
      await pb.settings.update({
        meta: {
          ...settings.meta,
          appName: formData().instance_name,
        },
        superuserIPs: ips,
      });

      setSuccess(true);
      setTimeout(() => setSuccess(false), 3000);
    } catch (e: unknown) {
      setError(errorMessage(e, i18nStore.t('common.failedToSave')));
    } finally {
      setSaving(false);
    }
  };

  const handleTelemetryToggle = async (checked: boolean) => {
    setTelemetryEnabled(checked);
    setTelemetrySaving(true);
    setTelemetryStatus('');
    setTelemetryError('');
    try {
      if (telemetryId()) {
        await pb.collection('instance_settings').update(telemetryId()!, {
          telemetry_disabled: !checked,
        });
      } else {
        const created = await pb.collection('instance_settings').create({
          telemetry_disabled: !checked,
        });
        setTelemetryId(created.id);
      }
      setTelemetryStatus(i18nStore.t('instanceSettings.saved'));
      setTimeout(() => setTelemetryStatus(''), 3000);
    } catch (e: unknown) {
      // Revert the optimistic toggle so the UI matches the DB.
      setTelemetryEnabled(!checked);
      setTelemetryError(errorMessage(e, i18nStore.t('common.failedToSave')));
    } finally {
      setTelemetrySaving(false);
    }
  };

  const generateInstanceId = (): string => {
    const bytes = crypto.getRandomValues(new Uint8Array(16));
    return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
  };

  const handleRotateInstanceId = async () => {
    if (!window.confirm(i18nStore.t('instanceSettings.telemetryRotateConfirm'))) return;

    setTelemetryRotating(true);
    setTelemetryStatus('');
    setTelemetryError('');
    try {
      const id = generateInstanceId();
      // Rotation is an explicit "yes, report" action: it re-enables
      // telemetry and resets last-ping so the new identity is registered
      // immediately instead of waiting for the 20 h boot guard.
      if (telemetryId()) {
        await pb.collection('instance_settings').update(telemetryId()!, {
          telemetry_instance_id: id,
          telemetry_last_ping: '',
          telemetry_disabled: false,
        });
      } else {
        const created = await pb.collection('instance_settings').create({
          telemetry_instance_id: id,
          telemetry_last_ping: '',
          telemetry_disabled: false,
        });
        setTelemetryId(created.id);
      }
      setTelemetryEnabled(true);
      setTelemetryInstanceId(id);
      setTelemetryLastPing('');
      setTelemetryStatus(i18nStore.t('instanceSettings.telemetryRotated'));
      setTimeout(() => setTelemetryStatus(''), 3000);

      // Send the new identity right away. The endpoint still honours the
      // env kill switch and returns a skipped result.
      const res = await pb.send('/api/stjorna/telemetry/ping', {
        method: 'POST',
        body: { force: true },
      });
      if (res && res.ok) {
        await loadTelemetry();
      } else {
        setTelemetryError(String((res && res.error) || i18nStore.t('common.somethingWentWrong')));
      }
    } catch (e: unknown) {
      setTelemetryError(errorMessage(e, i18nStore.t('common.failedToSave')));
    } finally {
      setTelemetryRotating(false);
    }
  };

  const copyInstanceId = async () => {
    try {
      await navigator.clipboard.writeText(telemetryInstanceId());
      setCopiedId(true);
      setTimeout(() => setCopiedId(false), 1500);
    } catch {
      /* clipboard unavailable (non-secure context) — ignore */
    }
  };

  const formattedLastPing = () => {
    const raw = telemetryLastPing();
    if (!raw) return i18nStore.t('instanceSettings.telemetryNever');
    const d = new Date(raw);
    if (Number.isNaN(d.getTime())) return i18nStore.t('instanceSettings.telemetryNever');
    return d.toLocaleString();
  };

  return (
    <div class="space-y-6 max-w-3xl">
      <h1 class="text-2xl font-bold text-gray-900 dark:text-white">{i18nStore.t('instanceSettings.title')}</h1>

      <DescriptionBlock>
        <p>{i18nStore.t('instanceSettings.description')}</p>
      </DescriptionBlock>

      <div class="bg-white dark:bg-gray-800 rounded-lg p-6 space-y-4">
        <div>
          <h2 class="text-lg font-semibold text-gray-900 dark:text-white">{i18nStore.t('instanceSettings.backup')}</h2>
          <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
            {i18nStore.t('instanceSettings.backupHint')}
          </p>
        </div>
      </div>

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
          {i18nStore.t('instanceSettings.saved')}
        </div>
      </Show>

      <Show when={!loading()}>
        <form onSubmit={handleSubmit} class="bg-white dark:bg-gray-800 rounded-lg p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('instanceSettings.instanceName')}</label>
            <input
              type="text"
              value={formData().instance_name}
              onInput={(e) => setFormData(d => ({ ...d, instance_name: e.currentTarget.value }))}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {i18nStore.t('instanceSettings.superuserIps')}
              <span class="text-xs text-gray-500 dark:text-gray-400 font-normal ml-1">({i18nStore.t('common.optional')})</span>
            </label>
            <textarea
              value={superuserIPs()}
              onInput={(e) => setSuperuserIPs(e.currentTarget.value)}
              rows={4}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
              placeholder="127.0.0.1&#10;10.0.0.0/8"
            />
            <p class="text-xs text-gray-500 dark:text-gray-400 mt-1">
              {i18nStore.t('instanceSettings.superuserIpsHint')}
            </p>
          </div>

          <button
            type="submit"
            disabled={saving()}
            class={`${PRIMARY_BUTTON_CLASSES} text-gray-900 dark:text-white font-medium py-2 px-6 rounded disabled:opacity-50 flex items-center gap-2`}
          >
            <Save size={16} />
            {saving() ? i18nStore.t('settings.saving') : i18nStore.t('instanceSettings.saveInstanceSettings')}
          </button>
        </form>
      </Show>

      <Show when={!telemetryLoading()}>
        <div class="bg-white dark:bg-gray-800 rounded-lg p-6 space-y-4 border border-gray-200 dark:border-gray-700">
          <div>
            <h2 class="text-lg font-semibold text-gray-900 dark:text-white">
              {i18nStore.t('instanceSettings.telemetryTitle')}
            </h2>
            <p class="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {i18nStore.t('instanceSettings.telemetryDescription')}
            </p>
          </div>

          <div class="flex items-center gap-3">
            <input
              id="telemetry-enabled"
              type="checkbox"
              checked={telemetryEnabled()}
              onChange={(e) => handleTelemetryToggle(e.currentTarget.checked)}
              disabled={telemetrySaving() || !telemetryLoaded()}
              class="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500"
            />
            <label for="telemetry-enabled" class="text-sm font-medium text-gray-700 dark:text-gray-300">
              {i18nStore.t('instanceSettings.telemetryEnabled')}
            </label>
          </div>

          <p class="text-xs text-gray-500 dark:text-gray-400">
            {i18nStore.t('instanceSettings.telemetryEnvOverride')}
          </p>

          <div class="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {i18nStore.t('instanceSettings.telemetryInstanceId')}
              </label>
              <div class="flex items-center gap-2 bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded px-3 py-2">
                <code class="flex-1 text-xs text-gray-700 dark:text-gray-300 break-all font-mono">
                  {telemetryInstanceId() || i18nStore.t('common.none')}
                </code>
                <Show when={telemetryInstanceId()}>
                  <button
                    type="button"
                    onClick={copyInstanceId}
                    class="shrink-0 text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:text-white"
                    title={i18nStore.t('apiKeys.copy')}
                  >
                    <Show when={copiedId()} fallback={<Copy size={14} />}>
                      <Check size={14} class="text-green-600 dark:text-green-400" />
                    </Show>
                  </button>
                </Show>
              </div>
            </div>
            <div>
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                {i18nStore.t('instanceSettings.telemetryLastPing')}
              </label>
              <div class="bg-gray-50 dark:bg-gray-900 border border-gray-200 dark:border-gray-700 rounded px-3 py-2 text-sm text-gray-900 dark:text-white">
                {formattedLastPing()}
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center gap-3">
            <button
              type="button"
              onClick={handleRotateInstanceId}
              disabled={telemetryRotating() || !telemetryLoaded() || telemetrySaving()}
              class="bg-gray-100 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-900 dark:text-white font-medium py-2 px-4 rounded disabled:opacity-50 flex items-center gap-2"
            >
              <RefreshCw size={16} />
              {telemetryRotating() ? i18nStore.t('common.loading') : i18nStore.t('instanceSettings.telemetryRotate')}
            </button>
          </div>

          <Show when={telemetryError()}>
            <div class="bg-red-500/10 border border-red-500 rounded p-3 text-sm text-red-600 dark:text-red-400">
              {telemetryError()}
            </div>
          </Show>
          <Show when={telemetryStatus()}>
            <div class="bg-green-500/10 border border-green-500 rounded p-3 text-sm text-green-600 dark:text-green-400">
              {telemetryStatus()}
            </div>
          </Show>
        </div>
      </Show>
    </div>
  );
}