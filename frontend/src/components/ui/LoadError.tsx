import { Show } from 'solid-js';
import { i18nStore } from '~/i18n';

export default function LoadError(props: { error: unknown; title?: string }) {
  const message = () => {
    const e = props.error;
    if (typeof e === 'string') return e;
    if (e && typeof e === 'object' && 'message' in e) {
      return String((e as { message?: unknown }).message ?? '');
    }
    return e == null ? '' : String(e);
  };

  return (
    <div class="bg-red-500/10 border border-red-500 rounded p-4 text-red-600 dark:text-red-400 text-sm">
      <div class="font-medium mb-1">{props.title ?? i18nStore.t('common.somethingWentWrong')}</div>
      <Show when={message()}>
        {(msg) => <code class="text-xs break-all">{msg()}</code>}
      </Show>
    </div>
  );
}
