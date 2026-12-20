import { For, Show } from 'solid-js';
import { Tag } from '@lucide/solid';
import type { LabelCount } from '~/services/stats';
import { i18nStore } from '~/i18n';

interface LabelsSectionProps {
  total: number;
  top: LabelCount[];
}

/** Distinct label count + the five most used labels, per tenant. */
export default function LabelsSection(props: LabelsSectionProps) {
  const maxCount = () => Math.max(1, ...props.top.map((t) => t.count));

  return (
    <section>
      <h2 class="text-lg font-semibold text-gray-900 dark:text-white mb-3">{i18nStore.t('stats.labels')}</h2>
      <div class="grid grid-cols-1 md:grid-cols-3 gap-4">
        <div class="bg-white dark:bg-gray-800 rounded-lg p-4">
          <div class="flex items-center gap-3">
            <Tag size={22} class="text-cyan-600 dark:text-cyan-400" />
            <div>
              <div class="text-2xl font-bold text-gray-900 dark:text-white">{props.total}</div>
              <div class="text-xs text-gray-500 dark:text-gray-400">{i18nStore.t('stats.distinctLabels')}</div>
            </div>
          </div>
        </div>

        <div class="bg-white dark:bg-gray-800 rounded-lg p-4 md:col-span-2">
          <h3 class="text-sm font-semibold text-gray-900 dark:text-white mb-3">{i18nStore.t('stats.topLabels')}</h3>
          <Show
            when={props.top.length > 0}
            fallback={<p class="text-gray-500 dark:text-gray-400 text-sm">{i18nStore.t('stats.noLabels')}</p>}
          >
            <div class="space-y-2">
              <For each={props.top}>
                {(item) => (
                  <div>
                    <div class="flex items-center justify-between text-xs mb-1">
                      <span class="inline-flex max-w-[60%] truncate bg-blue-600/15 text-blue-700 dark:text-blue-300 px-1.5 py-0.5 rounded-full">
                        {item.label}
                      </span>
                      <span class="text-gray-500 dark:text-gray-400">
                        {i18nStore.t('stats.mediaUsing', { n: item.count })}
                      </span>
                    </div>
                    <div class="bg-gray-100 dark:bg-gray-700 h-2 rounded">
                      <div
                        class="bg-cyan-500 h-2 rounded"
                        style={{ width: `${(item.count / maxCount()) * 100}%`, 'min-width': '2px' }}
                      />
                    </div>
                  </div>
                )}
              </For>
            </div>
          </Show>
        </div>
      </div>
    </section>
  );
}
