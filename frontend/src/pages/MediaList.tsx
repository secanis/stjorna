import { createSignal, createMemo, Show, For, onSettled, Loading, Errored, refresh } from 'solid-js';
import LoadError from '~/components/ui/LoadError';
import { useNavigate } from '@solidjs/router';
import { FileText, Video, Globe } from '@lucide/solid';
import Table, { Column } from '~/components/ui/Table';
import { i18nStore } from '~/i18n';
import { pb, tenantFilter, toSortExpr } from '~/services/pocketbase';
import { authStore } from '~/stores/auth';
import { sidebarStore } from '~/stores/sidebar';
import { tenantStore } from '~/stores/tenant';
import { getMediaFileUrl, isAwaitingFileToken } from '~/utils/mediaUrl';
import { collectLabels, labelFilterNeedle, normalizeLabels } from '~/utils/labels';
import { ENTITY_TYPE_BUTTON_CLASSES } from '~/styles/colors';
import Combobox from '~/components/ui/Combobox';
import type { Media } from '~/types';
import { confirmDialog, alertDialog } from '~/components/ui/ConfirmDialog';
import { errorMessage } from '~/utils/errors';

const PER_PAGE = 50;

async function fetchMedia(src: { page: number; sortKey: string; sortDir: 'asc' | 'desc'; filterType: string; search: string; label: string }) {
  const parts: string[] = [];
  const tf = tenantFilter();
  if (tf) parts.push(tf);
  if (src.filterType === 'image') parts.push(`mime_type ?~ "image/"`);
  if (src.filterType === 'video') parts.push(`mime_type ?~ "video/"`);
  if (src.label) parts.push(pb.filter('labels ~ {:needle}', { needle: labelFilterNeedle(src.label) }));
  const q = src.search.trim();
  if (q) parts.push(pb.filter('(filename ?~ {:q} || original_name ?~ {:q} || labels ~ {:q})', { q }));
  return await pb.collection('media').getList<Media>(src.page, PER_PAGE, {
    filter: parts.join(' && '),
    sort: toSortExpr(src.sortKey, src.sortDir, 'id'),
  });
}

async function fetchLabelOptions(): Promise<string[]> {
  const records = await pb.collection('media').getFullList<Media>({
    fields: 'labels',
    filter: tenantFilter(),
  });
  return collectLabels(records);
}

export default function MediaList() {
  const navigate = useNavigate();

  onSettled(() => {
  void Promise.resolve().then(async () => {
    if (!authStore.isAuthenticated()) {
      navigate('/login', { replace: true });
      return;
    }
    if (authStore.isPBAdmin) {
      navigate('/', { replace: true });
      return;
    }
  });
});

  let searchInputRef: HTMLInputElement | undefined;
  onSettled(() => searchInputRef?.focus());

  const [page, setPage] = createSignal(1);
  const [sortKey, setSortKey] = createSignal('created');
  const [sortDir, setSortDir] = createSignal<'asc' | 'desc'>('desc');
  const [filterType, setFilterType] = createSignal('');
  const [filterLabel, setFilterLabel] = createSignal('');
  const [search, setSearch] = createSignal('');

  const labelOptions = createMemo(
    async () => {
      void tenantStore.version;
      void sidebarStore.version;
      try {
        return await fetchLabelOptions();
      } catch (e: unknown) {
        console.warn('[MediaList] failed to load labels:', errorMessage(e));
        return [] as string[];
      }
    },
    { loadingValue: [] as string[] },
  );

  // tenantStore.version inside the source accessor makes the resource
  // re-fire whenever the active tenant changes — without this, the
  // imperative getCurrentTenant() call inside fetchMedia wouldn't
  // trigger a refetch and the page would still show the previous
  // tenant's records after the user switched tenant via the header.
  const dataKey = () => ({
    page: page(),
    sortKey: sortKey(),
    sortDir: sortDir(),
    filterType: filterType(),
    search: search(),
    label: filterLabel(),
    tenantVersion: tenantStore.version,
  });
  const data = createMemo(() => fetchMedia(dataKey()));

  const handleSort = (key: string, dir: 'asc' | 'desc') => {
    setSortKey(key);
    setSortDir(dir);
    setPage(1);
  };

  const handleDelete = async (id: string) => {
    if (!(await confirmDialog({ message: i18nStore.t('media.deleteConfirm'), danger: true }))) return;
    try {
      await pb.collection('media').delete(id);
      sidebarStore.bump();
      await refresh(data);
    } catch (e: unknown) {
      void alertDialog(i18nStore.t('common.failedToDelete', { msg: errorMessage(e) }));
    }
  };

  const columns = createMemo<Column[]>(() => [
    {
      key: 'file',
      label: i18nStore.t('media.preview'),
      render: (v, row) => {
        const m = row as unknown as Media;
        const file = v as string;
        return (
          <div class="relative w-12 h-12 bg-gray-50 dark:bg-gray-700 rounded flex items-center justify-center overflow-hidden bg-gray-900 dark:bg-black">
            <Show when={m.public}>
              <Globe size={12} class="absolute bottom-0 right-0 text-green-600 dark:text-green-400" />
            </Show>
            <Show when={m.mime_type?.startsWith('image/') && file}>
              <img
                src={getMediaFileUrl(m.id, file, { thumb: '100x100' })}
                alt={m.filename || ''}
                class="w-full h-full object-cover"
                onError={(e) => { const el = e.currentTarget as HTMLImageElement; if (!isAwaitingFileToken(el.src)) el.style.display = 'none'; }}
              />
            </Show>
            <Show when={m.mime_type?.startsWith('video/') && file && !m.mime_type?.startsWith('image/')}>
              <div class="relative w-full h-full flex items-center justify-center">
                <video
                  src={getMediaFileUrl(m.id, file)}
                  class="w-full h-full object-cover"
                  muted
                  playsinline
                  preload="metadata"
                  onError={(e) => { const el = e.currentTarget as HTMLVideoElement; if (!isAwaitingFileToken(el.src)) el.style.display = 'none'; }}
                />
                <Video size={20} class="absolute text-gray-900 dark:text-white drop-shadow pointer-events-none" />
              </div>
            </Show>
            <Show when={!file || (!m.mime_type?.startsWith('image/') && !m.mime_type?.startsWith('video/'))}>
              <FileText size={16} class="text-gray-500 dark:text-gray-400" />
            </Show>
          </div>
        );
      },
    },
    { key: 'filename', label: i18nStore.t('media.filename'), sortable: true },
    {
      key: 'labels',
      label: i18nStore.t('media.labels'),
      render: (_, row) => {
        const labels = normalizeLabels((row as unknown as Media).labels);
        return (
          <div class="flex flex-wrap gap-1">
            <Show when={labels.length > 0} fallback={<span class="text-gray-500 dark:text-gray-400">-</span>}>
              <For each={labels}>
                {(label) => (
                  <span class="inline-flex max-w-[140px] truncate bg-blue-600/15 text-blue-700 dark:text-blue-300 text-[11px] px-1.5 py-0.5 rounded-full">
                    {label}
                  </span>
                )}
              </For>
            </Show>
          </div>
        );
      },
    },
    { key: 'mime_type', label: i18nStore.t('common.type') },
    {
      key: 'size',
      label: i18nStore.t('common.size'),
      sortable: true,
      render: (v) => v ? `${(Number(v) / 1024).toFixed(1)} KB` : '-',
    },
    {
      key: 'created',
      label: i18nStore.t('common.created'),
      sortable: true,
      render: (v) => v ? new Date(v as string | number).toLocaleDateString() : '-',
    },
    {
      key: 'actions',
      label: i18nStore.t('common.actions'),
      render: (_, row) => (
        <div class="flex gap-2">
          <button
            onClick={(e) => { e.stopPropagation(); navigate(`/media/${row.id}`); }}
            class="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 text-sm"
          >
            {i18nStore.t('common.edit')}
          </button>
          <Show when={authStore.isEditorOrAbove()}>
            <button
              onClick={(e) => { e.stopPropagation(); handleDelete(String(row.id)); }}
              class="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 text-sm"
            >
              {i18nStore.t('common.delete')}
            </button>
          </Show>
        </div>
      ),
    },
  ]);

  return (
    <div class="space-y-4">
      <div class="flex items-center justify-between">
        <h1 class="text-2xl font-bold text-gray-900 dark:text-white">{i18nStore.t('media.title')}</h1>
        <Show when={authStore.isEditorOrAbove()}>
          <a href="/media/new" class={`${ENTITY_TYPE_BUTTON_CLASSES.media} px-4 py-2 rounded font-medium transition-colors`}>
            {i18nStore.t('media.addMedia')}
          </a>
        </Show>
      </div>

      <div class="flex flex-wrap items-end gap-3">
        <div class="flex-1 min-w-[200px]">
          <label for="media-search" class="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('common.search')}</label>
          <input
            id="media-search"
            data-testid="media-search"
            ref={searchInputRef}
            type="text"
            value={search()}
            onInput={(e) => { setSearch(e.currentTarget.value); setPage(1); }}
            placeholder={i18nStore.t('media.searchPlaceholder')}
            class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white text-sm focus:outline-none focus:border-blue-500"
          />
        </div>
        <div class="w-56">
          <label for="media-type" class="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('common.type')}</label>
          <Combobox
            id="media-type"
            testId="media-type"
            value={filterType()}
            onChange={(v) => { setFilterType(v); setPage(1); }}
            options={[
              { value: 'image', label: i18nStore.t('common.images') },
              { value: 'video', label: i18nStore.t('common.videos') },
            ]}
            placeholder={i18nStore.t('common.allTypes')}
            clearLabel={i18nStore.t('common.allTypes')}
          />
        </div>
        <div class="w-56">
          <label for="media-label-filter" class="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('media.filterByLabel')}</label>
          <Combobox
            id="media-label-filter"
            testId="media-label-filter"
            value={filterLabel()}
            onChange={(v) => { setFilterLabel(v); setPage(1); }}
            options={labelOptions().map((label) => ({ value: label, label }))}
            placeholder={i18nStore.t('media.allLabels')}
            clearLabel={i18nStore.t('media.allLabels')}
          />
        </div>
      </div>

      <Errored fallback={(err) => <LoadError error={err()} />}>
        <Loading on={dataKey()} fallback={<div class="text-gray-500 dark:text-gray-400">{i18nStore.t('media.loading')}</div>}>
          <div class="bg-white dark:bg-gray-800 rounded-lg overflow-hidden">
          <Table
            columns={columns()}
            data={(data().items || []) as unknown as Record<string, unknown>[]}
            sortKey={sortKey()}
            sortDir={sortDir()}
            onSort={handleSort}
            onRowClick={(row) => navigate(`/media/${row.id}`)}
            emptyMessage={i18nStore.t('media.empty')}
          />
        </div>

        <Show when={data().totalPages && data().totalPages > 1}>
          <div class="flex gap-2">
            <button
              onClick={() => setPage(p => Math.max(1, p - 1))}
              disabled={page() === 1}
              class="px-3 py-1 bg-gray-50 dark:bg-gray-700 rounded text-gray-900 dark:text-white disabled:opacity-50"
            >
              {i18nStore.t('common.previous')}
            </button>
            <span class="text-gray-500 dark:text-gray-400 py-1 px-3">
              {i18nStore.t('common.pageOf', { page: page(), total: data().totalPages || 1 })}
            </span>
            <button
              onClick={() => setPage(p => p + 1)}
              disabled={page() >= (data().totalPages || 1)}
              class="px-3 py-1 bg-gray-50 dark:bg-gray-700 rounded text-gray-900 dark:text-white disabled:opacity-50"
            >
              {i18nStore.t('common.next')}
            </button>
          </div>
        </Show>
        </Loading>
      </Errored>
    </div>
  );
}