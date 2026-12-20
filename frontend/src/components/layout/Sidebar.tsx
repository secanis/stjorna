import { createSignal, createMemo, Show, For, createEffect } from 'solid-js';
import { useLocation } from '@solidjs/router';
import { LayoutDashboard, Settings, Users, Building2, Folder, Image, Package, BookOpen, History, KeyRound, BarChart3, Info, Shield, ChevronRight, ChevronDown, Code, type LucideIcon } from '@lucide/solid';
import { authStore } from '~/stores/auth';
import { sidebarStore } from '~/stores/sidebar';
import { tenantStore } from '~/stores/tenant';
import { i18nStore } from '~/i18n';
import { pb, getCurrentTenant, tenantFilter } from '~/services/pocketbase';
import { errorMessage } from '~/utils/errors';

type NavItem = {
    path?: string;
    label: string;
    icon: LucideIcon;
    roles?: readonly ('editor' | 'admin' | 'pb_admin')[];
    showCount?: boolean;
    children?: Omit<NavItem, 'icon' | 'children' | 'showCount'>[];
};

const baseNavItems: NavItem[] = [
    { path: '/', label: 'nav.dashboard', icon: LayoutDashboard },
    { path: '/media', label: 'nav.media', icon: Image, showCount: true, roles: ['editor', 'admin'] as const },
    { path: '/categories', label: 'nav.categories', icon: Folder, showCount: true, roles: ['editor', 'admin'] as const },
    { path: '/products', label: 'nav.products', icon: Package, showCount: true, roles: ['editor', 'admin'] as const },
    { path: '/stats', label: 'nav.statistics', icon: BarChart3, roles: ['editor', 'admin'] as const },
    { path: '/activities', label: 'nav.activities', icon: History, roles: ['editor', 'admin', 'pb_admin'] as const },
    { path: '/api-docs', label: 'nav.apiDocs', icon: BookOpen, roles: ['editor', 'admin', 'pb_admin'] as const },
    { path: '/developers', label: 'nav.developers', icon: Code, roles: ['editor', 'admin', 'pb_admin'] as const },
    { path: '/users', label: 'nav.users', icon: Users, roles: ['admin', 'pb_admin'] as const, showCount: true },
    { path: '/tenants', label: 'nav.tenants', icon: Building2, roles: ['pb_admin'] as const, showCount: true },
    { path: '/api-keys', label: 'nav.apiKeys', icon: KeyRound, roles: ['pb_admin'] as const, showCount: true },
    { path: '/superusers', label: 'nav.superusers', icon: Shield, roles: ['pb_admin'] as const, showCount: true },
];

const settingsItem = (): NavItem => {
    if (authStore.isPBAdmin) {
        return {
            path: '/settings/general',
            label: 'nav.settings',
            icon: Settings,
            children: [
                { path: '/settings/general', label: 'nav.general' },
                { path: '/settings/backup', label: 'nav.backup' },
                { path: '/settings/oidc', label: 'nav.oidc' },
                { path: '/settings/smtp', label: 'nav.smtp' },
                { path: '/settings/security', label: 'nav.security' },
            ],
        };
    }
    return { path: '/settings', label: 'nav.settings', icon: Settings };
};

export default function Sidebar() {
    const location = useLocation();
    const [mediaCount, setMediaCount] = createSignal<number | null>(null);
    const [usersCount, setUsersCount] = createSignal<number | null>(null);
    const [categoriesCount, setCategoriesCount] = createSignal<number | null>(null);
    const [productsCount, setProductsCount] = createSignal<number | null>(null);
    const [tenantsCount, setTenantsCount] = createSignal<number | null>(null);
    const [apiKeysCount, setApiKeysCount] = createSignal<number | null>(null);

    // Sequence guard: a slow response for a previous tenant must not
    // overwrite the badges of the current one.
    let countsSeq = 0;
    const fetchCounts = async (flags: { isPBAdmin: boolean; isEditorOrAbove: boolean }) => {
        const seq = ++countsSeq;
        const ok = () => seq === countsSeq;

        const tenant = getCurrentTenant();

        if (flags.isPBAdmin) {
            try {
                const tenants = await pb.collection('tenants').getList(1, 1);
                ok() && setTenantsCount(tenants.totalItems);
            } catch (e: unknown) {
                console.warn('[Sidebar] tenants count:', errorMessage(e));
            }
            try {
                const ut = await pb.collection('user_tenants').getList(1, 1);
                ok() && setUsersCount(ut.totalItems);
            } catch (e: unknown) {
                console.warn('[Sidebar] users count:', errorMessage(e));
            }
            try {
                const products = await pb.collection('products').getList(1, 1);
                ok() && setProductsCount(products.totalItems);
            } catch (e: unknown) {
                console.warn('[Sidebar] products count:', errorMessage(e));
            }
            try {
                // Custom hook — totalItems in the response body, same shape as the
                // SDK's getList result so the UI doesn't need a new component.
                const r = await pb.send('/api/stjorna/api-keys', { method: 'GET', query: { perPage: '1' } });
                ok() && setApiKeysCount(Number(r?.totalItems ?? 0));
            } catch (e: unknown) {
                console.warn('[Sidebar] api keys count:', errorMessage(e));
            }
        } else {
            const filter = tenantFilter(tenant);
            if (flags.isEditorOrAbove) {
                try {
                    const media = await pb.collection('media').getList(1, 1, { filter });
                    ok() && setMediaCount(media.totalItems);
                } catch (e: unknown) {
                    console.warn('[Sidebar] media count:', errorMessage(e));
                }
                try {
                    const categories = await pb.collection('categories').getList(1, 1, { filter });
                    ok() && setCategoriesCount(categories.totalItems);
                } catch (e: unknown) {
                    console.warn('[Sidebar] categories count:', errorMessage(e));
                }
                try {
                    const products = await pb.collection('products').getList(1, 1, { filter });
                    ok() && setProductsCount(products.totalItems);
                } catch (e: unknown) {
                    console.warn('[Sidebar] products count:', errorMessage(e));
                }
            }
            try {
                const ut = await pb.collection('user_tenants').getList(1, 1, { filter });
                ok() && setUsersCount(ut.totalItems);
            } catch (e: unknown) {
                console.warn('[Sidebar] users count:', errorMessage(e));
            }
        }
    };

    // Fetch counts once on mount and again on any tenant change or CRUD
    // bump. tenantStore is bumped by switchTenant, login-time tenant
    // resolution and logout; sidebarStore by create/update/delete.
    createEffect(
        () => ({
            versions: [tenantStore.version, sidebarStore.version] as const,
            isPBAdmin: authStore.isPBAdmin,
            isEditorOrAbove: authStore.isEditorOrAbove(),
        }),
        ({ isPBAdmin, isEditorOrAbove }) => {
            void fetchCounts({ isPBAdmin, isEditorOrAbove });
        }
    );

    const visibleItems = createMemo(() => {
        const filtered = baseNavItems.filter((item) => {
            if (!item.roles) return true;
            const roles = [...item.roles];
            if (authStore.isPBAdmin) return roles.includes('pb_admin');
            const userRole = authStore.role;
            return userRole ? roles.includes(userRole as 'editor' | 'admin') : false;
        });
        // Insert Settings at the same position it used to have (after API Docs).
        const idx = filtered.findIndex((i) => i.path === '/users');
        if (idx >= 0) {
            filtered.splice(idx, 0, settingsItem());
        } else {
            filtered.push(settingsItem());
        }
        return filtered;
    });

    return (
        // Sticky + h-screen keeps the sidebar pinned to the viewport
        // instead of stretching with the page content. Previously
        // `min-h-screen` meant it grew as the main column grew, which
        // pushed the brand + footer link below the fold on tall pages.
        // `sticky top-0` so it stays visible while scrolling; the inner
        // `nav` uses `flex-1` + `overflow-y-auto` so a long nav list
        // still scrolls within the sidebar instead of overflowing the
        // viewport.
        <aside class="w-64 bg-white dark:bg-gray-800 sticky top-0 h-screen p-4 flex flex-col">
            <div class="text-2xl font-bold text-gray-900 dark:text-white mb-8">STJÓRNA</div>

            <nav class="flex-1 space-y-1 overflow-y-auto">
                <For each={visibleItems()}>
                    {(item) => {
                        const Icon = item.icon;
                        const itemPath = () => item.path || '';
                        const isActive = () => location.pathname === itemPath() || (itemPath() !== '/' && location.pathname.startsWith(itemPath()));
                        const isChildActive = () => item.children?.some((c) => location.pathname === c.path || (c.path !== '/' && location.pathname.startsWith(c.path || ''))) ?? false;
                        const parentActive = () => isActive() || isChildActive();

                        return (
                            <>
                                <a
                                    href={itemPath()}
                                    class={{
                                        'flex items-center gap-3 px-3 py-2 rounded-lg transition-colors': true,
                                        'bg-blue-600 text-gray-900 dark:text-white': parentActive(),
                                        'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700': !parentActive(),
                                    }}
                                >
                                <Icon size={20} />
                                <span class="flex-1">{i18nStore.t(item.label)}</span>
                                <Show when={item.children}>
                                    {parentActive() || isChildActive() ? (
                                        <ChevronDown size={16} class="text-gray-500 dark:text-gray-400" />
                                    ) : (
                                        <ChevronRight size={16} class="text-gray-500 dark:text-gray-400" />
                                    )}
                                </Show>
                                <Show when={item.showCount && item.path === '/media'}>
                                        <span
                                            class={{
                                                'text-xs px-2 py-0.5 rounded-full': true,
                                                'bg-blue-700 text-white': parentActive(),
                                                'bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400': !parentActive(),
                                            }}
                                        >
                                            {mediaCount() ?? '-'}
                                        </span>
                                    </Show>
                                    <Show when={item.showCount && item.path === '/categories'}>
                                        <span
                                            class={{
                                                'text-xs px-2 py-0.5 rounded-full': true,
                                                'bg-blue-700 text-white': parentActive(),
                                                'bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400': !parentActive(),
                                            }}
                                        >
                                            {categoriesCount() ?? '-'}
                                        </span>
                                    </Show>
                                    <Show when={item.showCount && item.path === '/products'}>
                                        <span
                                            class={{
                                                'text-xs px-2 py-0.5 rounded-full': true,
                                                'bg-blue-700 text-white': parentActive(),
                                                'bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400': !parentActive(),
                                            }}
                                        >
                                            {productsCount() ?? '-'}
                                        </span>
                                    </Show>
                                    <Show when={item.showCount && item.path === '/users'}>
                                        <span
                                            class={{
                                                'text-xs px-2 py-0.5 rounded-full': true,
                                                'bg-blue-700 text-white': parentActive(),
                                                'bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400': !parentActive(),
                                            }}
                                        >
                                            {usersCount() ?? '-'}
                                        </span>
                                    </Show>
                                    <Show when={item.showCount && item.path === '/tenants'}>
                                        <span
                                            class={{
                                                'text-xs px-2 py-0.5 rounded-full': true,
                                                'bg-blue-700 text-white': parentActive(),
                                                'bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400': !parentActive(),
                                            }}
                                        >
                                            {tenantsCount() ?? '-'}
                                        </span>
                                    </Show>
                                    <Show when={item.showCount && item.path === '/api-keys'}>
                                        <span
                                            class={{
                                                'text-xs px-2 py-0.5 rounded-full': true,
                                                'bg-blue-700 text-white': parentActive(),
                                                'bg-gray-50 dark:bg-gray-700 text-gray-500 dark:text-gray-400': !parentActive(),
                                            }}
                                        >
                                            {apiKeysCount() ?? '-'}
                                        </span>
                                    </Show>
                                </a>
                                <Show when={item.children && (parentActive() || isChildActive())}>
                                    <div class="ml-6 mt-1 space-y-1">
                                        <For each={item.children}>
                                            {(child) => {
                                                const childActive = () => location.pathname === child.path || (child.path !== '/' && location.pathname.startsWith(child.path || ''));
                                                return (
                                                    <a
                                                        href={child.path || ''}
                                                        class={{
                                                            'block px-3 py-1.5 rounded-lg text-sm transition-colors': true,
                                                            'bg-blue-600 text-gray-900 dark:text-white': childActive(),
                                                            'text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700': !childActive(),
                                                        }}
                                                    >
                                                        {i18nStore.t(child.label)}
                                                    </a>
                                                );
                                            }}
                                        </For>
                                    </div>
                                </Show>
                            </>
                        );
                    }}
                </For>
            </nav>

            {/* Small footer link to the About page. Lives below the main
                nav so it doesn't compete with the everyday actions; the
                text is dimmed and smaller to match "part of the product
                chrome" rather than a primary destination. */}
            <div class="pt-4 mt-4 border-t border-gray-200 dark:border-gray-700">
                <a
                    href="/about"
                    class={{
                        'flex items-center gap-2 px-3 py-1.5 rounded-md text-xs transition-colors': true,
                        'text-blue-600 dark:text-blue-400': location.pathname === '/about',
                        'text-gray-500 dark:text-gray-400 hover:text-gray-900 dark:hover:text-white': location.pathname !== '/about',
                    }}
                >
                    <Info size={14} />
                    <span>{i18nStore.t('nav.about')}</span>
                </a>
            </div>
        </aside>
    );
}
