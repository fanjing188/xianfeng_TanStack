import { readFileSync } from 'node:fs';
import type { CompilerOptions } from '@inlang/paraglide-js';
import type { Plugin } from 'vite';

export const paraglideOptions = {
  project: './project.inlang',
  outdir: './src/paraglide',
  outputStructure: 'message-modules',
  cookieName: 'PARAGLIDE_LOCALE',
  strategy: ['url', 'cookie', 'baseLocale'],
  routeStrategies: [
    { match: '/admin/:path(.*)?', strategy: ['url', 'baseLocale'] },
  ],
  urlPatterns: [
    // Resolve the admin URL as Chinese while routing links from either
    // site locale to the same dashboard.
    {
      pattern: '/admin/:path(.*)?',
      localized: [
        ['zh', '/admin/:path(.*)?'],
        ['en', '/admin/:path(.*)?'],
      ],
    },
    // API endpoints are never locale-prefixed.
    {
      pattern: '/api/:path(.*)?',
      localized: [
        ['en', '/api/:path(.*)?'],
        ['zh', '/api/:path(.*)?'],
      ],
    },
    // Bare locale homes match without a trailing-slash redirect.
    {
      pattern: '/',
      localized: [
        ['zh', '/zh'],
        ['en', '/'],
      ],
    },
    // "as-needed" prefix: zh under /zh, en (default) unprefixed.
    {
      pattern: '/:path(.*)?',
      localized: [
        ['zh', '/zh/:path(.*)?'],
        ['en', '/:path(.*)?'],
      ],
    },
  ],
} satisfies CompilerOptions;

// These dashboard namespaces also supply user-facing credits and rewards.
export function isDashboardOnlyMessage(key: string) {
  return (
    (key.startsWith('admin.') || key.startsWith('ops.')) &&
    !key.startsWith('admin.credits.') &&
    !key.startsWith('admin.aiTools.tool.') &&
    key !== 'ops.v5.publicVerify'
  );
}

export function splitMessages(): Plugin {
  const shared = '\0public-catalog';
  const admin = '\0dashboard-catalog';
  const editor = '\0editor-ssr';
  return {
    name: 'split-client-messages',
    apply: 'build',
    enforce: 'pre',
    resolveId(id, importer) {
      if (this.environment.name !== 'client') {
        if (
          id === './rich-text-editor-client' &&
          importer?.endsWith('/src/components/rich-text-editor.tsx')
        )
          return editor;
        return;
      }
      if (id !== '@/paraglide/messages.js') return;
      if (importer?.endsWith('/src/core/i18n/admin-messages.ts')) return admin;
      if (
        importer?.includes('/src/routes/admin/') ||
        importer?.includes('/src/components/admin/') ||
        importer?.includes('/src/blocks/admin-')
      )
        return this.resolve('/src/core/i18n/admin-messages.ts', importer);
      // Both consumers index m at runtime, which otherwise retains every key.
      if (
        importer?.endsWith('/src/core/i18n/dynamic.ts') ||
        importer?.endsWith('/src/product/landing-faq.ts')
      )
        return shared;
    },
    load(id) {
      if (id === editor)
        return 'export function RichTextEditorClient(){return null}';
      if (id !== shared && id !== admin) return;
      const keys = Object.keys(
        JSON.parse(readFileSync('messages/en.json', 'utf8'))
      );
      const entries = keys
        .filter(
          (key) =>
            key !== '$schema' && (id === admin || !isDashboardOnlyMessage(key))
        )
        .map((key) => JSON.stringify(key))
        .map((key) => key + ':all[' + key + ']');
      return (
        "import {m as all} from '/src/paraglide/messages.js'; export const m={" +
        entries.join(',') +
        '};'
      );
    },
    transform(code, id) {
      if (
        this.environment.name === 'client' &&
        id.includes('/src/paraglide/messages/')
      )
        return { code, map: null, moduleSideEffects: false };
    },
  };
}
