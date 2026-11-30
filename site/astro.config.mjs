// @ts-check
import { defineConfig } from 'astro/config';
import starlight from '@astrojs/starlight';
import tailwindcss from '@tailwindcss/vite';

// Served from the custom domain stjorna.secanis.ch (see public/CNAME), so
// the site is rooted at `/`. GitHub Pages redirects secanis.github.io/stjorna
// to the custom domain when a CNAME is present.
export default defineConfig({
  site: 'https://stjorna.secanis.ch',
  integrations: [
    starlight({
      title: 'STJÓRNA',
      description: 'Multi-tenant product management with a read-only REST API.',
      logo: {
        src: './src/assets/logo.png',
        replacesTitle: true,
      },
      favicon: '/favicon.svg',
      head: [
        {
          tag: 'meta',
          attrs: { name: 'theme-color', content: '#0f172a' },
        },
        // Ryni analytics (https://stats.secanis.ch). Direct embed: the site
        // is served from GitHub Pages, which cannot proxy /ryni.js and /t/
        // to the tracker origin. Adblockers may block it; switch to the
        // proxy variant once the site is fronted by a server/worker.
        {
          tag: 'script',
          attrs: {
            async: true,
            src: 'https://stats.secanis.ch/ryni.js',
            'data-ryni-server': 'https://stats.secanis.ch',
            'data-ryni-site': 'cae3ygy1',
          },
        },
      ],
      customCss: ['./src/styles/global.css'],
      social: [
        {
          icon: 'github',
          label: 'GitHub',
          href: 'https://github.com/secanis/stjorna',
        },
      ],
      editLink: {
        baseUrl: 'https://github.com/secanis/stjorna/edit/main/site/',
      },
      sidebar: [
        {
          label: 'Start here',
          items: [
            { slug: 'docs', label: 'Overview' },
            { slug: 'docs/features', label: 'Feature overview' },
            { slug: 'docs/getting-started', label: 'Getting started' },
            { slug: 'docs/installation', label: 'Installation' },
          ],
        },
        {
          label: 'Guides',
          items: [
            { slug: 'docs/configuration', label: 'Configuration' },
            { slug: 'docs/catalog', label: 'Catalog management' },
            { slug: 'docs/administration', label: 'Administration' },
            { slug: 'docs/auth-roles', label: 'Authentication & roles' },
            { slug: 'docs/api-keys', label: 'API keys' },
            { slug: 'docs/embedding-media', label: 'Embedding media' },
            { slug: 'docs/oidc', label: 'OIDC / SSO' },
            { slug: 'docs/storage', label: 'Storage' },
            { slug: 'docs/telemetry', label: 'Telemetry' },
          ],
        },
        {
          label: 'Reference',
          items: [
            { label: 'API reference (Swagger)', link: '/docs/api/' },
            { slug: 'docs/development', label: 'Development' },
            {
              label: 'Helm chart',
              link: 'https://artifacthub.io/packages/helm/stjorna/stjorna',
              attrs: { target: '_blank' },
            },
            {
              label: 'GitHub',
              link: 'https://github.com/secanis/stjorna',
              attrs: { target: '_blank' },
            },
          ],
        },
      ],
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
