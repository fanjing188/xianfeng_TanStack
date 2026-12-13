import type { CompilerOptions } from '@inlang/paraglide-js';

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
