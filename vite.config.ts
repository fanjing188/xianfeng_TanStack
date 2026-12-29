import { fileURLToPath } from 'node:url';
import { tanstackStart } from '@tanstack/react-start/plugin/vite';
import { paraglideVitePlugin } from '@inlang/paraglide-js';
import mdx from '@mdx-js/rollup';
import tailwindcss from '@tailwindcss/vite';
import viteReact from '@vitejs/plugin-react';
import { nitro } from 'nitro/vite';
import { defineConfig, type PluginOption } from 'vite';

import { paraglideOptions, splitMessages } from './paraglide.config';
import { loadEnvFiles } from './src/lib/env';

// Populate process.env from .env.local / .env.{NODE_ENV} / .env for the
// dev server and build process (Vite only exposes VITE_* via import.meta.env;
// server code reads secrets from process.env). In production, env comes
// from the actual host/container environment.
loadEnvFiles();

const reviewWasm = fileURLToPath(
  new URL('./src/core/moderation/codec/webp-review.wasm', import.meta.url)
);

function nitroWithVersionedAssets(): PluginOption {
  const assets = new Set<string>();
  const versionedName = /^assets\/[^/]+-[\w-]{8}\.(?!html?$|map$)\w+$/;
  return [
    {
      name: 'versioned-client-assets',
      config: () => ({
        environments: {
          client: {
            build: {
              // Disable Nitro's blanket /assets/** rule without renaming Vite output.
              assetsDir: '',
              rollupOptions: {
                output: {
                  entryFileNames: 'assets/[name]-[hash].js',
                  chunkFileNames: 'assets/[name]-[hash].js',
                  assetFileNames: 'assets/[name]-[hash].[ext]',
                },
              },
            },
          },
        },
      }),
      generateBundle: {
        order: 'post',
        handler(_options, bundle) {
          if (this.environment.name !== 'client') return;
          for (const file of Object.keys(bundle)) {
            if (versionedName.test(file)) assets.add('/' + file);
          }
        },
      },
    },
    nitro({
      plugins: [
        fileURLToPath(
          new URL('./src/server/versioned-asset-cache.ts', import.meta.url)
        ),
        fileURLToPath(
          new URL('./src/server/scheduler-plugin.ts', import.meta.url)
        ),
      ],
      virtual: {
        '#versioned-client-assets': () =>
          `export default ${JSON.stringify([...assets].sort())}`,
      },
    }),
  ];
}

export default defineConfig(({ command }) => ({
  define: {
    __MODERATION_WORKER_BUILD__: 'false',
    __BUNDLED_WEBP_REVIEW__: JSON.stringify(command === 'build'),
  },
  optimizeDeps: { exclude: ['moderation-review:webp.wasm?module'] },
  server: {
    port: 3000,
    // Cloud sandboxes (e2b) proxy the dev server through a
    // per-sandbox subdomain; without this Vite's host check blocks the
    // preview with "Blocked request. This host is not allowed."
    allowedHosts: ['.e2b.app'],
  },
  resolve: {
    tsconfigPaths: true,
  },
  plugins: [
    splitMessages(),
    {
      // Nitro embeds the review codec in the Node bundle.
      name: 'moderation-review-wasm',
      enforce: 'pre',
      apply: 'build',
      resolveId(id) {
        if (id === 'moderation-review:webp.wasm?module') {
          return this.environment.name === 'nitro'
            ? reviewWasm + '?module'
            : { id, external: true };
        }
      },
    },

    // MDX must run before the react plugin so JSX in compiled MDX gets transformed.
    // .claude/ holds agent skills served verbatim (`?raw`) — never compile them.
    {
      enforce: 'pre',
      ...mdx({
        providerImportSource: '@mdx-js/react',
        exclude: /\/\.claude\//,
      }),
    },
    tailwindcss(),
    paraglideVitePlugin(paraglideOptions),
    tanstackStart({
      srcDirectory: 'src',
    }),
    viteReact(),
    command === 'build'
      ? nitroWithVersionedAssets()
      : nitro({
          routeRules: { '/**': { headers: { connection: 'close' } } },
          handlers: [
            {
              route: '/api/**',
              handler: fileURLToPath(
                new URL('./src/core/runtime/dev-api.ts', import.meta.url)
              ),
            },
          ],
        }),
  ],
}));
