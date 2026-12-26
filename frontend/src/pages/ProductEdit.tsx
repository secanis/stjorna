import { createSignal, createMemo, For, Show, onSettled, Loading, Errored } from 'solid-js';
import LoadError from '~/components/ui/LoadError';
import { useNavigate, useParams, useLocation } from '@solidjs/router';
import { pb, getCurrentTenant, tenantFilter } from '~/services/pocketbase';
import { authStore } from '~/stores/auth';
import { sidebarStore } from '~/stores/sidebar';
import { tenantStore } from '~/stores/tenant';
import { slugify } from '~/utils/slug';
import { collectLabels, labelMatches } from '~/utils/labels';
import MediaThumb from '~/components/media/MediaThumb';
import Combobox from '~/components/ui/Combobox';
import ActiveBadge from '~/components/ui/ActiveBadge';
import { formatCustomFields, parseCustomFields } from '~/utils/customFields';
import { errorMessage } from '~/utils/errors';
import type { Product, Category, Media } from '~/types';
import { PRIMARY_BUTTON_CLASSES } from '~/styles/colors';
import { i18nStore } from '~/i18n';

async function fetchCategories() {
  const tenant = getCurrentTenant();
  const filter = tenantFilter(tenant);
  return await pb.collection('categories').getList<Category>(1, 200, { filter, sort: 'name' });
}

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

export default function ProductEdit() {
  const navigate = useNavigate();
  const params = useParams();
  const location = useLocation();

  const isNew = () => params.id === 'new' || location.pathname.endsWith('/new');

  const [formData, setFormData] = createSignal({
    name: '',
    slug: '',
    category: '',
    price: 0,
    description: '',
    media: [] as string[],
    active: true,
    sort_order: 0,
    custom_fields: '',
  });
  const [slugManuallyEdited, setSlugManuallyEdited] = createSignal(false);
  const [selectedMediaIds, setSelectedMediaIds] = createSignal<string[]>([]);
  const [selectedMediaRecords, setSelectedMediaRecords] = createSignal<Media[]>([]);
  const [mediaLoading, setMediaLoading] = createSignal(true);
  const [loading, setLoading] = createSignal(true);
  const [saving, setSaving] = createSignal(false);
  const [error, setError] = createSignal('');
  // Only a failed load hides the form; save errors keep it editable.
  const [loadFailed, setLoadFailed] = createSignal(false);
  const [success, setSuccess] = createSignal(false);
  const [dragOverIndex, setDragOverIndex] = createSignal<number | null>(null);

  const categories = createMemo(
    async () => {
      try {
        return (await fetchCategories()).items;
      } catch (e: unknown) {
        console.warn('[ProductEdit] failed to load categories:', errorMessage(e));
        return [] as Category[];
      }
    },
    { loadingValue: [] as Category[] },
  );
  const media = createMemo(() => fetchMedia());
  const [filterLabel, setFilterLabel] = createSignal('');
  const labelOptions = createMemo(
    async () => {
      void tenantStore.version;
      try {
        return await fetchLabelOptions();
      } catch (e: unknown) {
        console.warn('[ProductEdit] failed to load labels:', errorMessage(e));
        return [] as string[];
      }
    },
    { loadingValue: [] as string[] },
  );
  const pickerMedia = () =>
    media().items.filter(
      (m) => !filterLabel() || labelMatches(m.labels, filterLabel()),
    );

  let dragSourceIndex: number | null = null;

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
    if (!tenant) {
      setError(i18nStore.t('common.noTenantSelected'));
      setLoading(false);
      setMediaLoading(false);
      return;
    }

    if (params.id && !isNew()) {
      try {
        const product = await pb.collection('products').getOne<Product>(params.id);
        setFormData({
          name: product.name || '',
          slug: product.slug || '',
          category: product.category || '',
          price: product.price ?? 0,
          description: product.description || '',
          media: product.media || [],
          active: product.active ?? true,
          sort_order: product.sort_order ?? 0,
          custom_fields: formatCustomFields(product.custom_fields),
        });
        setSlugManuallyEdited(true);

        if (product.media && product.media.length > 0) {
          const records = await Promise.all(
            product.media.map((id: string) =>
              pb.collection('media').getOne<Media>(id).catch(() => null)
            )
          );
          const valid = records.filter((r): r is Media => r !== null);
          setSelectedMediaIds(valid.map(r => r.id));
          setSelectedMediaRecords(valid);
        }
      } catch (e: unknown) {
        setLoadFailed(true);
        setError(errorMessage(e, i18nStore.t('products.failedToLoad')));
      }
    }
    setLoading(false);
    setMediaLoading(false);
  });
});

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

  const handleToggleMedia = (m: Media) => {
    if (selectedMediaIds().includes(m.id)) {
      setSelectedMediaIds(prev => prev.filter(id => id !== m.id));
      setSelectedMediaRecords(prev => prev.filter(r => r.id !== m.id));
    } else {
      setSelectedMediaIds(prev => [...prev, m.id]);
      setSelectedMediaRecords(prev => [...prev, m]);
    }
  };

  const handleRemoveSelected = (id: string) => {
    setSelectedMediaIds(prev => prev.filter(i => i !== id));
    setSelectedMediaRecords(prev => prev.filter(r => r.id !== id));
  };

  const handleDragStart = (index: number) => (e: DragEvent) => {
    dragSourceIndex = index;
    if (e.dataTransfer) e.dataTransfer.effectAllowed = 'move';
  };

  const handleDragOver = (index: number) => (e: DragEvent) => {
    e.preventDefault();
    setDragOverIndex(index);
    if (e.dataTransfer) e.dataTransfer.dropEffect = 'move';
  };

  const handleDragLeave = () => setDragOverIndex(null);

  const handleDrop = (targetIndex: number) => (e: DragEvent) => {
    e.preventDefault();
    setDragOverIndex(null);
    const source = dragSourceIndex;
    if (source === null || source === targetIndex) {
      dragSourceIndex = null;
      return;
    }
    setSelectedMediaIds(prev => {
      const next = [...prev];
      const [moved] = next.splice(source, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    setSelectedMediaRecords(prev => {
      const next = [...prev];
      const [moved] = next.splice(source, 1);
      next.splice(targetIndex, 0, moved);
      return next;
    });
    dragSourceIndex = null;
  };

  const handleDragEnd = () => {
    dragSourceIndex = null;
    setDragOverIndex(null);
  };

  const handleSubmit = async (e: Event) => {
    e.preventDefault();
    setSaving(true);
    setError('');
    setSuccess(false);

    const tenant = getCurrentTenant();
    if (!tenant) {
      setError(i18nStore.t('common.noTenantSelected'));
      setSaving(false);
      return;
    }

    const customFields = parseCustomFields(formData().custom_fields);
    if (!customFields.ok) {
      setError(customFields.error);
      setSaving(false);
      return;
    }

    try {
      const payload: Record<string, unknown> = {
        name: formData().name,
        slug: formData().slug,
        category: formData().category || null,
        price: formData().price,
        description: formData().description,
        media: selectedMediaIds(),
        active: formData().active,
        sort_order: formData().sort_order,
        custom_fields: customFields.value,
      };

      if (isNew()) {
        payload.tenant = tenant;
        const created = await pb.collection('products').create<Product>(payload);
        sidebarStore.bump();
        // Stay in the editor on the new record instead of bouncing to the
        // list; the route state carries the saved confirmation across the
        // remount.
        navigate(`/products/${created.id}`, { replace: true, state: { saved: true } });
        return;
      }

      await pb.collection('products').update(params.id!, payload);
      sidebarStore.bump();
      setSuccess(true);
    } catch (e: unknown) {
      setError(errorMessage(e, i18nStore.t('common.failedToSave')));
    } finally {
      setSaving(false);
    }
  };

  return (
    <div class="space-y-6 max-w-2xl">
      <div class="flex items-center gap-4">
        <button
          onClick={() => navigate('/products')}
          class="text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:text-white"
        >
          {i18nStore.t('common.back')}
        </button>
        <h1 class="text-2xl font-bold text-gray-900 dark:text-white">
          {isNew() ? i18nStore.t('products.newProduct') : i18nStore.t('products.editProduct')}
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
          {i18nStore.t('products.saved')}
        </div>
      </Show>

      <Show when={!loading() && !loadFailed()}>
        <form onSubmit={handleSubmit} class="bg-white dark:bg-gray-800 rounded-lg p-6 space-y-4">
          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-name">{i18nStore.t('common.name')}</label>
            <input
              id="prod-name"
              type="text"
              placeholder={i18nStore.t('products.productName')}
              value={formData().name}
              onInput={(e) => handleNameChange(e.currentTarget.value)}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
              required
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-slug">
              {i18nStore.t('common.slug')}
              <Show when={!slugManuallyEdited()}>
                <span class="ml-2 text-xs text-gray-600 dark:text-gray-500">{i18nStore.t('products.autoSlug')}</span>
              </Show>
            </label>
            <input
              id="prod-slug"
              type="text"
              placeholder="product-slug"
              value={formData().slug}
              onInput={(e) => handleSlugChange(e.currentTarget.value)}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
              required
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-category">{i18nStore.t('common.category')}</label>
            <Combobox
              id="prod-category"
              testId="prod-category"
              value={formData().category}
              onChange={(v) => setFormData(d => ({ ...d, category: v }))}
              options={categories().map(c => ({ value: c.id, label: c.name }))}
              placeholder={i18nStore.t('products.typeToSearchCategories')}
              emptyMessage={i18nStore.t('products.noMatchingCategory')}
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-price">{i18nStore.t('common.price')}</label>
            <input
              id="prod-price"
              type="number"
              step="0.01"
              value={formData().price}
              onInput={(e) => setFormData(d => ({ ...d, price: parseFloat(e.currentTarget.value) || 0 }))}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-desc">{i18nStore.t('common.description')}</label>
            <textarea
              id="prod-desc"
              placeholder={i18nStore.t('products.productDescription')}
              value={formData().description}
              onInput={(e) => setFormData(d => ({ ...d, description: e.currentTarget.value }))}
              rows="4"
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
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-sort">{i18nStore.t('common.sortOrder')}</label>
            <input
              id="prod-sort"
              type="number"
              value={formData().sort_order}
              onInput={(e) => setFormData(d => ({ ...d, sort_order: parseInt(e.currentTarget.value) || 0 }))}
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <label class="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1" for="prod-custom-fields">{i18nStore.t('products.customFields')}</label>
            <textarea
              id="prod-custom-fields"
              placeholder='{"key": "value"}'
              value={formData().custom_fields}
              onInput={(e) => setFormData(d => ({ ...d, custom_fields: e.currentTarget.value }))}
              rows="3"
              class="w-full bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-3 py-2 text-gray-900 dark:text-white font-mono text-sm focus:outline-none focus:border-blue-500"
            />
          </div>

          <div>
            <div class="flex items-center justify-between mb-2">
              <label class="block text-sm font-medium text-gray-700 dark:text-gray-300">{i18nStore.t('common.media')}</label>
              <Show when={selectedMediaRecords().length > 0}>
                <span class="text-xs text-gray-600 dark:text-gray-500">
                  {i18nStore.t('products.selectedCount', { n: selectedMediaRecords().length })}
                </span>
              </Show>
            </div>

            <Show when={mediaLoading()}>
              <div class="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-sm py-4">
                <div class="w-4 h-4 border-2 border-gray-300 dark:border-gray-600 border-t-blue-500 rounded-full animate-spin" />
                {i18nStore.t('products.loadingMedia')}
              </div>
            </Show>

            <Show when={!mediaLoading() && selectedMediaRecords().length > 0}>
              <div
                data-testid="prod-selected-media"
                class="grid grid-cols-4 gap-2 mb-4"
              >
                <For each={selectedMediaRecords()}>
                  {(m, i) => (
                    <div
                      data-testid={`prod-selected-media-${m.id}`}
                      draggable="true"
                      onDragStart={(e) => handleDragStart(i())(e)}
                      onDragOver={(e) => handleDragOver(i())(e)}
                      onDragLeave={handleDragLeave}
                      onDrop={(e) => handleDrop(i())(e)}
                      onDragEnd={handleDragEnd}
                      class={`relative group cursor-move bg-gray-50 dark:bg-gray-700 rounded border-2 ${
                        dragOverIndex() === i() ? 'border-blue-500' : 'border-transparent'
                      }`}
                    >
                      <MediaThumb media={m} thumb="200x200" class="w-full h-20 object-cover rounded" />
                      <button
                        type="button"
                        onClick={() => handleRemoveSelected(m.id)}
                        class="absolute top-1 right-1 bg-red-600 text-gray-900 dark:text-white text-xs px-1.5 py-0.5 rounded opacity-0 group-hover:opacity-100"
                        title={i18nStore.t('common.remove')}
                      >
                        ×
                      </button>
                      <span class="absolute bottom-0 left-0 right-0 bg-gray-900 dark:bg-black/60 text-gray-900 dark:text-white text-[10px] text-center px-1 truncate">
                        {i() + 1}. {m.filename}
                      </span>
                    </div>
                  )}
                </For>
              </div>
            </Show>

            <Show when={!mediaLoading()}>
              <Errored fallback={(err) => <LoadError error={err()} />}>
                <Loading
                  fallback={
                    <div class="flex items-center gap-2 text-gray-500 dark:text-gray-400 text-sm py-4">
                      <div class="w-4 h-4 border-2 border-gray-300 dark:border-gray-600 border-t-blue-500 rounded-full animate-spin" />
                      {i18nStore.t('products.loadingMedia')}
                    </div>
                  }
                >
              <div>
                <p class="text-xs text-gray-600 dark:text-gray-500 mb-2">
                  {i18nStore.t('products.pickFromLibrary')}
                </p>
                <Show
                  when={media().items.length > 0}
                  fallback={
                    <div class="bg-gray-100/50 dark:bg-gray-700/50 rounded p-4 text-center text-sm">
                      <p class="text-gray-500 dark:text-gray-400">
                        {i18nStore.t('products.noMediaYet')}
                      </p>
                      <a
                        href="/media/new"
                        class="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 underline"
                      >
                        {i18nStore.t('products.uploadFirst')}
                      </a>
                      <p class="text-gray-500 dark:text-gray-400">
                        {i18nStore.t('products.first')}
                      </p>
                    </div>
                  }
                >
                  <div class="mb-2 w-64">
                    <label for="prod-media-label-filter" class="block text-xs font-medium text-gray-700 dark:text-gray-300 mb-1">{i18nStore.t('media.filterByLabel')}</label>
                    <Combobox
                      id="prod-media-label-filter"
                      testId="prod-media-label-filter"
                      value={filterLabel()}
                      onChange={setFilterLabel}
                      options={labelOptions().map((label) => ({ value: label, label }))}
                      placeholder={i18nStore.t('media.allLabels')}
                      clearLabel={i18nStore.t('media.allLabels')}
                    />
                  </div>
                  <div
                    data-testid="prod-media-picker"
                    class="border border-gray-200 dark:border-gray-700 rounded bg-white/80 dark:bg-gray-900/40 max-h-96 overflow-y-auto p-2"
                  >
                    <div class="grid grid-cols-6 gap-2">
                    <For each={pickerMedia()}>
                      {(m) => (
                        <Show when={m.file}>
                          <button
                            type="button"
                            onClick={() => handleToggleMedia(m)}
                            data-testid={`prod-media-pick-${m.id}`}
                            class={`relative border-2 rounded overflow-hidden ${
                              selectedMediaIds().includes(m.id) ? 'border-blue-500 opacity-50' : 'border-gray-300 dark:border-gray-600 hover:border-gray-300 dark:hover:border-gray-400'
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
              </div>
                </Loading>
              </Errored>
            </Show>
          </div>

          <div class="flex gap-3 pt-2">
            <button
              type="submit"
              disabled={saving() || mediaLoading()}
              class={`${PRIMARY_BUTTON_CLASSES} text-gray-900 dark:text-white font-medium py-2 px-6 rounded disabled:opacity-50`}
            >
              {saving() ? i18nStore.t('common.saving') : i18nStore.t('products.saveProduct')}
            </button>
            <button
              type="button"
              onClick={() => navigate('/products')}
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
