import { createSignal, createMemo, For, Show } from 'solid-js';
import { X } from '@lucide/solid';
import { fuzzyScore } from '~/utils/fuzzy';
import { MAX_LABELS, addLabel, normalizeLabel, removeLabel } from '~/utils/labels';
import { i18nStore } from '~/i18n';

interface LabelInputProps {
  labels: string[];
  suggestions: string[];
  onChange: (labels: string[]) => void;
  id?: string;
  testId?: string;
  disabled?: boolean;
}

/**
 * Multi-value label input: chips + fuzzy suggestions + inline creation.
 * A typed label that does not exist yet is created on Enter or comma.
 */
export default function LabelInput(props: LabelInputProps) {
  const [query, setQuery] = createSignal('');
  const [open, setOpen] = createSignal(false);
  const [activeIdx, setActiveIdx] = createSignal(0);
  const [navigated, setNavigated] = createSignal(false);
  let inputRef: HTMLInputElement | undefined;
  let blurTimer: ReturnType<typeof setTimeout> | undefined;
  const listId = createMemo(() => `label-input-list-${props.id || props.testId || 'default'}`);

  const full = () => props.labels.length >= MAX_LABELS;
  const isDisabled = () => props.disabled || full();

  const selectedKeys = createMemo(
    () => new Set(props.labels.map((l) => l.toLowerCase())),
  );

  const normalizedQuery = () => normalizeLabel(query());
  const queryIsNew = () => {
    const q = normalizedQuery();
    return !!q && !selectedKeys().has(q.toLowerCase());
  };

  const matches = createMemo(() => {
    const q = query().trim().toLowerCase();
    return props.suggestions
      .filter((s) => !selectedKeys().has(s.toLowerCase()))
      .map((s) => ({ s, score: q ? fuzzyScore(s, q) : 0 }))
      .filter((x) => !q || x.score >= 0)
      .sort((a, b) => (q ? b.score - a.score : a.s.localeCompare(b.s)))
      .map((x) => x.s);
  });

  // Create row first so Enter on freshly typed text creates the label.
  const items = createMemo<string[]>(() => {
    if (queryIsNew()) return [normalizedQuery(), ...matches()];
    return matches();
  });

  const commit = (value: string) => {
    if (isDisabled()) return;
    const next = addLabel(props.labels, value);
    if (next.length !== props.labels.length) props.onChange(next);
    setQuery('');
    setActiveIdx(0);
    setNavigated(false);
    setOpen(false);
    inputRef?.focus();
  };

  const remove = (label: string) => {
    if (props.disabled) return;
    props.onChange(removeLabel(props.labels, label));
    inputRef?.focus();
  };

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter' || e.key === ',') {
      e.preventDefault();
      // With an empty query, only commit a suggestion the user explicitly
      // arrow-keyed to — never the first item on a bare Enter.
      const canPickHighlighted = !!query().trim() || (open() && navigated());
      const item = canPickHighlighted ? items()[activeIdx()] : undefined;
      const fallback = normalizedQuery();
      if (item) commit(item);
      else if (fallback) commit(fallback);
    } else if (e.key === 'Backspace' && !query()) {
      const last = props.labels[props.labels.length - 1];
      if (last) {
        e.preventDefault();
        remove(last);
      }
    } else if (e.key === 'ArrowDown') {
      e.preventDefault();
      setOpen(true);
      setNavigated(true);
      setActiveIdx((i) => Math.min(i + 1, Math.max(0, items().length - 1)));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setOpen(true);
      setNavigated(true);
      setActiveIdx((i) => Math.max(0, i - 1));
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  const showDropdown = () =>
    open() && !isDisabled() && (items().length > 0 || props.suggestions.length > 0);

  return (
    <div class="space-y-1">
      <div class="flex flex-wrap items-center gap-1.5 bg-gray-50 dark:bg-gray-700 border border-gray-300 dark:border-gray-600 rounded px-2 py-1.5">
        <For each={props.labels}>
          {(label) => (
            <span
              data-testid={props.testId ? `${props.testId}-chip-${label}` : undefined}
              class="inline-flex items-center gap-1 bg-blue-600 text-white text-xs px-2 py-0.5 rounded-full max-w-full"
            >
              <span class="truncate">{label}</span>
              <Show when={!props.disabled}>
                <button
                  type="button"
                  onClick={() => remove(label)}
                  class="text-white/80 hover:text-white"
                  aria-label={`${i18nStore.t('common.remove')} ${label}`}
                >
                  <X size={12} />
                </button>
              </Show>
            </span>
          )}
        </For>
        <div class="relative flex-1 min-w-[120px]">
          <input
            ref={inputRef}
            id={props.id}
            data-testid={props.testId}
            type="text"
            role="combobox"
            autocomplete="off"
            spellcheck={false}
            disabled={isDisabled()}
            value={query()}
            placeholder={full() ? '' : i18nStore.t('media.addLabel')}
            aria-expanded={showDropdown() ? 'true' : 'false'}
            aria-controls={listId()}
            aria-autocomplete="list"
            aria-activedescendant={
              showDropdown() && items()[activeIdx()]
                ? `${listId()}-option-${activeIdx()}`
                : undefined
            }
            onInput={(e) => {
              setQuery(e.currentTarget.value);
              setActiveIdx(0);
              setNavigated(false);
              setOpen(true);
            }}
            onClick={() => setOpen(true)}
            onBlur={() => {
              blurTimer = setTimeout(() => setOpen(false), 120);
            }}
            onKeyDown={onKeyDown}
            class="w-full bg-transparent text-sm text-gray-900 dark:text-white placeholder:text-gray-500 dark:placeholder:text-gray-400 focus:outline-none disabled:opacity-60"
          />
          <Show when={showDropdown()}>
            <ul
              id={listId()}
              class="absolute left-0 top-full mt-1 z-50 max-h-60 w-64 overflow-y-auto bg-white dark:bg-gray-800 border border-gray-300 dark:border-gray-600 rounded shadow-lg"
              role="listbox"
            >
              <For each={items()}>
                {(item, i) => {
                  const isCreate = () => queryIsNew() && i() === 0;
                  return (
                    <li
                      id={`${listId()}-option-${i()}`}
                      role="option"
                      aria-selected={i() === activeIdx() ? 'true' : 'false'}
                      data-testid={isCreate() && props.testId ? `${props.testId}-create` : undefined}
                      class={{
                        'px-3 py-2 cursor-pointer text-sm': true,
                        'bg-blue-600 text-white': i() === activeIdx(),
                        'text-gray-800 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700': i() !== activeIdx(),
                        'italic': isCreate(),
                      }}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        if (blurTimer) clearTimeout(blurTimer);
                      }}
                      onMouseEnter={() => setActiveIdx(i())}
                      onClick={() => commit(item)}
                    >
                      {isCreate()
                        ? i18nStore.t('media.createLabel', { label: item })
                        : item}
                    </li>
                  );
                }}
              </For>
            </ul>
          </Show>
        </div>
      </div>
      <Show when={full()}>
        <p class="text-xs text-gray-500 dark:text-gray-400">
          {i18nStore.t('media.labelLimit', { n: MAX_LABELS })}
        </p>
      </Show>
    </div>
  );
}
