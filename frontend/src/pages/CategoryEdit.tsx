import { createSignal, createMemo, For, Show, onSettled, Loading, Errored } from 'solid-js';
import LoadError from '~/components/ui/LoadError';
import { useNavigate, useParams, useLocation } from '@solidjs/router';
import { ClientResponseError } from 'pocketbase';
import { pb, getCurrentTenant, tenantFilter } from '~/services/pocketbase';
import { authStore } from '~/stores/auth';
import { sidebarStore } from '~/stores/sidebar';
import { tenantStore } from '~/stores/tenant';
import { slugify } from '~/utils/slug';
import { collectLabels, labelMatches } from '~/utils/labels';
import { getMediaFileUrl, isAwaitingFileToken } from '~/utils/mediaUrl';
import { errorMessage } from '~/utils/errors';
import MediaThumb from '~/components/media/MediaThumb';
import ActiveBadge from '~/components/ui/ActiveBadge';
import Combobox from '~/components/ui/Combobox';
import type { Media } from '~/types';
import { PRIMARY_BUTTON_CLASSES } from '~/styles/colors';
import { i18nStore } from '~/i18n';

async function fetchMedia() {
  const tenant = getCurrentTenant();
  const filter = tenantFilter(tenant);
  return await pb.collection('media').getList<Media>(1, 200, { filter, sort: '-created' });
}

async function fetchLabelOptions(): Promise<string[]> {
  const records = await pb.collection('media').getFullList<Media>({
    fields: 'labels',
    filter: tenantFilter(),
  });
  return collectLabels(records);
}

export default function CategoryEdit() {
  const navigate = useNavigate();
  const params = useParams();
  const location = useLocation();

  const [formData, setFormData] = createSignal({
    name: '',
    slug: '',
    description: '',
    active: true,
    sort_order: 0,
    media: '',
  });
  const [slugManuallyEdited, setSlugManuallyEdited] = createSignal(false);
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  // Only a failed load hides the form; save errors keep it editable.
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [success, setSuccess] = createSignal(false);

  const media = createMemo(() => fetchMedia());
  const [filterLabel, setFilterLabel] = createSignal('');
  const labelOptions = createMemo(
    async () => {
      void tenantStore.version;
      try {
        return await fetchLabelOptions();
      } catch (e: unknown) {
        console.warn('[CategoryEdit] failed to load labels:', errorMessage(e));
        return [] as string[];
      }
    },
    { loadingValue: [] as string[] },
  );
  const pickerMedia = () =>
    media().items.filter(
      (m) => !filterLabel() || labelMatches(m.labels, filterLabel()),
    );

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
    if (!authStore.isEditorOrAbove()) {
      navigate('/', { replace: true });
      return;
    }

    if ((location.state as { saved?: boolean } | null)?.saved) {
      setSuccess(true);
    }

    const tenant = getCurrentTenant();
    if (!tenant && !authStore.isPBAdmin) {
      setError(i18nStore.t('common.noTenantSelected'));
      setLoading(false);
      return;
    }

    const isNewCategory = params.id === 'new' || location.pathname.endsWith('/new');
    if (params.id && !isNewCategory) {
      try {
        const category = await pb.collection('categories').getOne(params.id, { expand: 'media' });
        setFormData({
          name: category.name || '',
          slug: category.slug || '',
          description: category.description || '',
          active: category.active ?? true,
          sort_order: category.sort_order ?? 0,
          media: category.media || '',
        });
        setSlugManuallyEdited(true);
      } catch (e: unknown) {
        setLoadFailed(true);
        setError(errorMessage(e, i18nStore.t('categories.failedToLoad')));
      }
    }
    setLoading(false);
  });
});

  const selectedMedia = (): Media | null => {
    const id = formData().media;
    if (!id) return null;
    return media().items.find((m) => m.id === id) || null;
  };

  const handleNameChange = (name: string) => {
    setFormData(d => ({
      ...d,
      name,
      slug: slugManuallyEdited() ? d.slug : slugify(name),
    }));
  };

  const handleSlugChange = (slug: string) => {
    setSlugManuallyEdited(true);
    setFormData(d => ({ ...d, slug: slugify(slug) }));
  };

  const handleSelectMedia = (m: Media) => {
    setFormData(d => ({ ...d, media: m.id }));
  };

  const handleClearMedia = () => {
    setFormData(d => ({ ...d, media: '' }));
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess(false);

    let tenant = getCurrentTenant();
    if (!tenant && authStore.isPBAdmin) {
      try {
        const tenants = await pb.collection('tenants').getList(1, 1);
        if (tenants.items.length > 0) {
          tenant = tenants.items[0].id;
        }
      } catch {}
    }

    const isNewCategory = params.id === 'new' || location.pathname.endsWith('/new');

    try {
      const payload: Record<string, unknown> = {
        name: formData().name,
        slug: formData().slug,
        description: formData().description,
        active: formData().active,
        sort_order: formData().sort_order,
      };
      // Only include the media field when the user has actually picked one.
      // Use null (not '') for a relation field — PB treats '' as a value
      // for a text field, not a relation unset. For edit mode, omitting
      // the field entirely would also work (PB would not touch it), but
      // being explicit makes the intent clear.
      if (formData().media) {
        payload.media = formData().media;
      } else {
        payload.media = null;
      }

      if (isNewCategory && tenant) {
        payload.tenant = tenant;
      }

      if (isNewCategory) {
        const created = await pb.collection('categories').create(payload);
        sidebarStore.bump();
        // Stay in the editor on the new record instead of bouncing to the
        // list; the route state carries the saved confirmation across the
        // remount.
        navigate(`/categories/${created.id}`, { replace: true, state: { saved: true } });
        return;
      }

      await pb.collection('categories').update(params.id!, payload);
      sidebarStore.bump();
      setSuccess(true);
    } catch (e: unknown) {
      // Show the actual PB error response (e.response.message has the real
      // server-side reason, e.message is usually the generic SDK fallback).
      const detail = errorMessage(e, i18nStore.t('common.failedToSave'));
      const responseData = e instanceof ClientResponseError ? e.response?.data : undefined;
      const fields = responseData ? ` (${Object.keys(responseData).join(', ')})` : '';
      setError(`${detail}${fields}`);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="space-y-6 max-w-2xl">
      <div class="flex items-center gap-4">
        <button
          onClick={() => navigate('/categories')}
          class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:text-white"
        >
          {i18nStore.t('common.back')}
        </button>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-white">
          {location.pathname.endsWith('/new') ? i18nStore.t('categories.newCategory') : i18nStore.t('categories.editCategory')}
        </h1>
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
          {i18nStore.t('categories.saved')}
        </div>
      </Show>

      <Show when={!loading() && !loadFailed()}>
        <form onSubmit={handleSubmit} class="bg-white dark:bg-gray-800 rounded-lg p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="cat-name">{i18nStore.t('common.name')}</label>
            <input
              id="cat-name"
              type="text"
              placeholder={i18nStore.t('categories.categoryName')}
              value={formData().name}
              onInput={(e) => handleNameChange(e.currentTarget.value)}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
              required
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="cat-slug">
              {i18nStore.t('common.slug')}
              <Show when={!slugManuallyEdited()}>
                <span class="ml-2 text-xs text-gray-600 dark:text-gray-500">{i18nStore.t('categories.autoSlug')}</span>
              </Show>
            </label>
            <input
              id="cat-slug"
              type="text"
              placeholder="category-slug"
              value={formData().slug}
              onInput={(e) => handleSlugChange(e.currentTarget.value)}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
              required
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="cat-desc">{i18nStore.t('common.description')}</label>
            <input
              id="cat-desc"
              type="text"
              placeholder={i18nStore.t('categories.optionalDescription')}
              value={formData().description}
              onInput={(e) => setFormData(d => ({ ...d, description: e.currentTarget.value }))}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div class="flex items-center gap-4">
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">{i18nStore.t('common.active')}</label>
            <ActiveBadge
              active={formData().active}
              size="md"
              onClick={() => setFormData(d => ({ ...d, active: !d.active }))}
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('common.sortOrder')}</label>
            <input
              type="number"
              value={formData().sort_order}
              onInput={(e) => setFormData(d => ({ ...d, sort_order: parseInt(e.currentTarget.value) || 0 }))}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <Errored fallback={(err) => <LoadError error={err()} />}>
              <Loading
                fallback={
                  <div class="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-sm py-4">
                    <div class="w-4 h-4 border-2 border-gray-300 dark:border-gray-600 border-t-blue-500 rounded-full animate-spin" />
                    {i18nStore.t('categories.loadingMediaLibrary')}
                  </div>
                }
              >
            <div class="flex items-center justify-between mb-2">
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">{i18nStore.t('common.media')}</label>
              <Show when={selectedMedia()}>
                <button
                  type="button"
                  onClick={handleClearMedia}
                  class="text-xs text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300"
                >
                  {i18nStore.t('common.remove')}
                </button>
              </Show>
            </div>

            <Show when={selectedMedia()}>
              <div
                data-testid="cat-selected-media"
                data-loaded={selectedMedia()!.mime_type?.startsWith('image/') || selectedMedia()!.mime_type?.startsWith('video/') ? 'pending' : 'no'}
                class="bg-gray-50 dark:bg-gray-700 rounded p-3 mb-3 flex items-center gap-3 min-h-24"
              >
                <Show
                  when={selectedMedia()!.mime_type?.startsWith('image/')}
                  fallback={
                    <Show
                      when={selectedMedia()!.mime_type?.startsWith('video/') && selectedMedia()!.file}
                      fallback={
                        <div
                          data-testid="cat-selected-media-fallback"
                          class="w-24 h-24 bg-gray-100 dark:bg-gray-600 rounded flex items-center justify-center text-xs text-gray-700 dark:text-gray-300 p-2 text-center"
                        >
                          {selectedMedia()!.filename}
                        </div>
                      }
                    >
                      <video
                        src={getMediaFileUrl(selectedMedia()!.id, selectedMedia()!.file || '')}
                        class="w-24 h-24 object-cover rounded bg-gray-900 dark:bg-black"
                        muted
                        playsinline
                        preload="metadata"
                        onLoadedMetadata={(e) => {
                          (e.currentTarget.parentElement as HTMLElement).dataset.loaded = 'yes';
                        }}
                        onError={(e) => {
                          const v = e.currentTarget as HTMLVideoElement;
                          if (isAwaitingFileToken(v.src)) return;
                          const parent = v.parentElement as HTMLElement;
                          if (!parent) return;
                          parent.dataset.loaded = 'error';
                          const placeholder = document.createElement('div');
                          placeholder.setAttribute('data-testid', 'cat-selected-media-fallback');
                          placeholder.className = 'w-24 h-24 bg-gray-100 dark:bg-gray-600 rounded flex items-center justify-center text-xs text-gray-700 dark:text-gray-300 p-2 text-center';
                          placeholder.textContent = selectedMedia()!.filename || '';
                          v.replaceWith(placeholder);
                        }}
                      />
                    </Show>
                  }
                >
                  <img
                    src={getMediaFileUrl(selectedMedia()!.id, selectedMedia()!.file || '', { thumb: '200x200' })}
                    alt={selectedMedia()!.filename || ''}
                    class="w-24 h-24 object-cover rounded"
                    onLoad={(e) => {
                      (e.currentTarget.parentElement as HTMLElement).dataset.loaded = 'yes';
                    }}
                    onError={(e) => {
                      const img = e.currentTarget as HTMLImageElement;
                      if (isAwaitingFileToken(img.src)) return;
                      const parent = img.parentElement as HTMLElement;
                      if (!parent) return;
                      parent.dataset.loaded = 'error';
                      const placeholder = document.createElement('div');
                      placeholder.setAttribute('data-testid', 'cat-selected-media-fallback');
                      placeholder.className = 'w-24 h-24 bg-gray-100 dark:bg-gray-600 rounded flex items-center justify-center text-xs text-gray-700 dark:text-gray-300 p-2 text-center';
                      placeholder.textContent = selectedMedia()!.filename || '';
                      img.replaceWith(placeholder);
                    }}
                  />
                </Show>
                <div class="flex-1 min-w-0">
                  <div class="text-gray-900 dark:text-white text-sm truncate">{selectedMedia()!.filename}</div>
                  <div class="text-gray-500 dark:text-gray-400 text-xs">{selectedMedia()!.mime_type}</div>
                </div>
              </div>
            </Show>

            <Show when={media().items.length > 0}>
              <div class="mb-2 w-64">
                <label for="cat-media-label-filter" class="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('media.filterByLabel')}</label>
                <Combobox
                  id="cat-media-label-filter"
                  testId="cat-media-label-filter"
                  value={filterLabel()}
                  onChange={setFilterLabel}
                  options={labelOptions().map((label) => ({ value: label, label }))}
                  placeholder={i18nStore.t('media.allLabels')}
                  clearLabel={i18nStore.t('media.allLabels')}
                />
              </div>
              <div
                data-testid="cat-media-picker"
                class="border border-gray-200 dark:border-gray-700 rounded bg-white/80 dark:bg-gray-900/40 max-h-96 overflow-y-auto p-2"
              >
                <p class="text-xs text-gray-600 dark:text-gray-500 mb-2 sticky top-0 bg-white/95 dark:bg-gray-900/95 py-1 -mt-1 z-10">
                  {i18nStore.t('categories.pickOne')}
                </p>
                <div class="grid grid-cols-6 gap-2">
                <For each={pickerMedia()}>
                  {(m) => (
                    <Show when={m.file}>
                      <button
                        type="button"
                        onClick={() => handleSelectMedia(m)}
                        data-testid={`cat-media-pick-${m.id}`}
                        class={`relative border-2 rounded overflow-hidden ${
                          formData().media === m.id
                            ? 'border-blue-500 opacity-50'
                            : 'border-gray-300 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-400'
                        }`}
                        title={m.filename}
                      >
                        <MediaThumb media={m} thumb="100x100" class="w-full h-16 object-cover" />
                      </button>
                    </Show>
                  )}
                </For>
                </div>
              </div>
            </Show>

            <Show when={media().items.length === 0}>
              <p class="text-gray-500 dark:text-gray-400 text-sm">
                {i18nStore.t('categories.noMediaYet')} <a href="/media/new" class="text-blue-600 dark:text-blue-400 hover:underline">{i18nStore.t('categories.uploadFirst')}</a> {i18nStore.t('categories.first')}
              </p>
            </Show>
              </Loading>
            </Errored>
          </div>

          <div class="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={saving()}
              class={`${PRIMARY_BUTTON_CLASSES} text-gray-900 dark:text-white font-medium py-2 px-6 rounded disabled:opacity-50`}
            >
              {saving() ? i18nStore.t('common.saving') : i18nStore.t('categories.saveCategory')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/categories')}
              class="bg-gray-50 dark:bg-gray-700 hover:bg-gray-200 dark:hover:bg-gray-600 text-gray-900 dark:text-white font-medium py-2 px-6 rounded"
            >
              {i18nStore.t('common.cancel')}
            </button>
          </div>
        </form>
      </Show>
    </div>
  );
}
