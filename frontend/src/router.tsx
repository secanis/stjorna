import { lazy } from 'solid-js';
import type { ParentProps } from 'solid-js';
import { createRouter, defineRoutes } from '@solidjs/router';
import Layout from '~/components/layout/Layout';
import RequireAuth from '~/components/auth/RequireAuth';
import CornerLanguageSwitcher from '~/components/ui/CornerLanguageSwitcher';
import { i18nStore } from '~/i18n';

const Setup = lazy(() => import('~/pages/Setup'));
const Login = lazy(() => import('~/pages/Login'));
const Dashboard = lazy(() => import('~/pages/Dashboard'));
const MediaList = lazy(() => import('~/pages/MediaList'));
const MediaEdit = lazy(() => import('~/pages/MediaEdit'));
const CategoryList = lazy(() => import('~/pages/CategoryList'));
const CategoryEdit = lazy(() => import('~/pages/CategoryEdit'));
const ProductList = lazy(() => import('~/pages/ProductList'));
const ProductEdit = lazy(() => import('~/pages/ProductEdit'));
const Settings = lazy(() => import('~/pages/Settings'));
const InstanceSettings = lazy(() => import('~/pages/InstanceSettings'));
const BackupSettings = lazy(() => import('~/pages/BackupSettings'));
const OidcSettings = lazy(() => import('~/pages/OidcSettings'));
const SmtpSettings = lazy(() => import('~/pages/SmtpSettings'));
const SecuritySettingsPage = lazy(() => import('~/pages/SecuritySettingsPage'));
const UserManagement = lazy(() => import('~/pages/UserManagement'));
const TenantList = lazy(() => import('~/pages/TenantList'));
const TenantSettings = lazy(() => import('~/pages/TenantSettings'));
const ApiDocs = lazy(() => import('~/pages/ApiDocs'));
const Activities = lazy(() => import('~/pages/Activities'));
const Profile = lazy(() => import('~/pages/Profile'));
const ApiKeys = lazy(() => import('~/pages/ApiKeys'));
const Stats = lazy(() => import('~/pages/Stats'));
const TenantStats = lazy(() => import('~/pages/TenantStats'));
const SuperuserManagement = lazy(() => import('~/pages/SuperuserManagement'));
const SuperuserLogin = lazy(() => import('~/pages/SuperuserLogin'));
const About = lazy(() => import('~/pages/About'));
const Developers = lazy(() => import('~/pages/Developers'));

// Everything inside the app shell requires a verified session.
const ProtectedLayout = (props: ParentProps) => (
    <RequireAuth>
        <Layout>{props.children}</Layout>
    </RequireAuth>
);

function NotFound() {
    return (
        <div class="min-h-screen bg-gray-50 dark:bg-gray-900 flex items-center justify-center">
            <CornerLanguageSwitcher />
            <div class="text-gray-900 dark:text-white text-2xl">{i18nStore.t('notFound.title')}</div>
        </div>
    );
}

const routes = defineRoutes([
    { path: '/setup', component: Setup },
    { path: '/login', component: Login },
    { path: '/superlogin', component: SuperuserLogin },
    {
        path: '/',
        component: ProtectedLayout,
        children: [
            { path: '/', component: Dashboard },
            { path: '/media/new', component: MediaEdit },
            { path: '/media/:id', component: MediaEdit },
            { path: '/media', component: MediaList },
            { path: '/categories', component: CategoryList },
            { path: '/categories/new', component: CategoryEdit },
            { path: '/categories/:id', component: CategoryEdit },
            { path: '/products/new', component: ProductEdit },
            { path: '/products/:id', component: ProductEdit },
            { path: '/products', component: ProductList },
            { path: '/settings', component: Settings },
            { path: '/settings/general', component: InstanceSettings },
            { path: '/settings/backup', component: BackupSettings },
            { path: '/settings/oidc', component: OidcSettings },
            { path: '/settings/smtp', component: SmtpSettings },
            { path: '/settings/security', component: SecuritySettingsPage },
            { path: '/users', component: UserManagement },
            { path: '/tenants', component: TenantList },
            { path: '/tenants/new', component: TenantSettings },
            { path: '/tenants/:id', component: TenantSettings },
            { path: '/tenants/:id/stats', component: TenantStats },
            { path: '/stats', component: Stats },
            { path: '/superusers', component: SuperuserManagement },
            { path: '/api-docs', component: ApiDocs },
            { path: '/activities', component: Activities },
            { path: '/profile', component: Profile },
            { path: '/api-keys', component: ApiKeys },
            { path: '/about', component: About },
            { path: '/developers', component: Developers },
        ],
    },
    { path: '*', component: NotFound },
]);

export const Router = createRouter({ routes });
