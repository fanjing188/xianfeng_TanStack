# 目录与公共能力

## Engine overview

This is a **headless SaaS engine** — pre-wired business logic (payments, credits, subscriptions, auth, RBAC) with minimal UI. Users build their product pages on top of it.

## Tech Stack

- **Framework:** TanStack Start (RC, Vite 8 + nitro, React 19, TypeScript strict). File-based routing under `src/routes/`. No React Server Components, no `"use client"` directives — all components are regular React; loaders and server functions handle server-side work.
- **UI:** shadcn/ui v4 (Base Nova style, Tailwind CSS 4, oklch colors)
- **Data fetching:** TanStack Query (react-query) v5 over a typed `@/lib/api-client` — no raw `fetch` in components.
- **Forms:** TanStack Form v1 + zod v4 validation, via the `TextField` helper in `@/components/form-field`.
- **Tables:** `@/components/data-table` (backed by `@tanstack/react-table`, manual pagination).
- **i18n:** Paraglide JS (`@inlang/paraglide-js` 2.x) — compiled message functions, flat dot-keyed JSON.
- **Auth:** better-auth with Drizzle adapter
- **Database:** Drizzle ORM — supports PostgreSQL, MySQL, SQLite, Turso, Cloudflare D1
- **All code is self-contained** — no external packages for business logic. Payment, email, storage, AI, auth, and utils are inlined in `src/core/` and `src/lib/`.

## Architecture

```
src/
├── core/                        # Infrastructure — every project uses this
│   ├── db/                      # Multi-DB (PostgreSQL, MySQL, SQLite, D1)
│   ├── auth/                    # better-auth (server + client) + RBAC
│   ├── i18n/                    # navigation.tsx (locale-aware Link/router) + dynamic.ts (tDynamic)
│   ├── payment/                 # Payment providers (Stripe, PayPal, Creem)
│   ├── email/                   # Email providers (Resend)
│   ├── storage/                 # Storage providers (S3, R2)
│   └── ai/                     # AI providers (Replicate, Gemini, Fal, Kie)
│
├── modules/                     # Business logic — independently removable
│   ├── payment/service.ts       # Checkout, webhook, order + subscription + credit atomicity
│   ├── subscriptions/service.ts # Subscription lifecycle (CRUD, status transitions)
│   ├── credits/service.ts       # FIFO consumption, expiration, revocation, auto-grant
│   ├── apikeys/service.ts       # API key CRUD + validation
│   ├── rbac/service.ts          # Role/permission checks, wildcard matching
│   ├── config/service.ts        # DB key-value config with 1h cache
│   ├── tasks/service.ts         # Shared task runs, lifecycle events, and rejected requests
│   ├── ai-tasks/service.ts      # AI task tracking with credit deduction/revocation
│   ├── notify/service.ts        # Bot notifications (paid orders) + client-safe templates.ts
│   ├── guest-posts/service.ts   # Paid guest posts: pay → review → publish (refund on reject)
│   └── events/service.ts        # Product events (recordEvent) shown in the admin user timeline
│
├── config/
│   ├── index.ts                 # All env vars (app, db, auth, stripe, resend, storage, ai, locale)
│   ├── db/schema.ts             # All table definitions (built-in + custom tables)
│   └── locale/index.ts          # localeNames map for the language-switcher UI (locales live in project.inlang)
│
├── messages/{en,zh}.json        # Translation source — flat dot-keyed (e.g. "landing.hero.headline")
├── project.inlang/settings.json # Inlang project config (locales, baseLocale, plugins)
├── paraglide/  (src/paraglide/) # Generated message fns + runtime — gitignored, rebuilt by the vite plugin
│
├── server.ts                    # Nitro entry — wraps the handler in paraglideMiddleware (locale via AsyncLocalStorage)
├── router.tsx                   # getRouter — creates the router instance + rewrite (deLocalizeUrl/localizeUrl)
├── routeTree.gen.ts             # Generated route tree (do not edit by hand)
├── routes/                      # File-based routes (pages + API) — locale-free paths; URL prefix handled by rewrite
│   ├── __root.tsx               # HTML shell: QueryClientProvider, fonts, ThemeProvider, Toaster, Analytics, hreflang, notFound
│   ├── index.tsx                # Homepage
│   ├── pricing.tsx              # e.g. createFileRoute('/pricing') — no locale segment
│   ├── (auth)/                  # Sign-in, sign-up (route group)
│   ├── (pages)/                 # MDX static pages: <slug>.tsx routes + -static-page.tsx factory
│   ├── settings/                # User dashboard pages (route.tsx = layout + nav)
│   ├── admin/                   # Admin panel pages (route.tsx = layout + nav)
│   └── api/                     # Server routes — REST endpoints
│
├── content/pages/               # MDX content for static pages (<slug>.{en,zh}.mdx)
├── hooks/                       # Shared react-query hooks (use-public-config, use-user-permissions, use-mobile)
├── blocks/                      # Zero-config page sections: read i18n, wire data into components
│                                # e.g. hero, features, pricing-section, header, footer
├── components/                  # Reusable UI: all content via props, no i18n reads
│   │                            # e.g. site-header, site-footer, pricing, app-sidebar
│   ├── data-table.tsx           # Paginated table (TanStack Table, manual pagination, `loading` prop)
│   ├── form-field.tsx           # TextField — TanStack Form field wired to a labeled Input
│   ├── mdx-components.tsx        # MDX element styling (mdxComponents for MDXProvider)
│   └── ui/                      # shadcn/ui primitives (add via `npx shadcn add`)
├── styles/globals.css           # Theme tokens (oklch CSS variables)
└── lib/                         # Utilities (api-client, query-client, hash, resp, cookie, cache, rate-limit, time, env, cn)
```

Key entry files:

- `vite.config.ts` — plugins: mdx → tailwindcss → **paraglideVitePlugin** (outdir `./src/paraglide`, `strategy: ['url','cookie','baseLocale']`, `urlPatterns` for the `/zh` prefix) → tanstackStart → viteReact → nitro. Calls `loadEnvFiles()` so server-side `process.env` is populated from `.env.{NODE_ENV}`.
- `src/server.ts` — Nitro fetch entry; wraps the request in `paraglideMiddleware` so `getLocale()` resolves server-side.
- `src/router.tsx` — exports `getRouter`; its `rewrite` runs Paraglide `deLocalizeUrl`/`localizeUrl` so routes stay locale-free while URLs gain the `/zh` prefix.
- `src/routes/__root.tsx` — HTML shell (`QueryClientProvider` + `ReactQueryDevtools` in dev, fonts via `@fontsource` + a Google Fonts `<link>` for Noto Serif SC, `ThemeProvider`/`Toaster`/`GoogleOneTap`/`Analytics`, hreflang `<link>`s, `notFoundComponent`).
- `src/routeTree.gen.ts` — generated; never edit by hand.

## Inlined Modules (src/core/ and src/lib/)

All functionality is self-contained — no external packages needed.

| Location                  | Key Exports                                                                                   |
| ------------------------- | --------------------------------------------------------------------------------------------- |
| `@/core/payment`          | `PaymentManager`, `StripeProvider`, `PayPalProvider`, `CreemProvider`                         |
| `@/core/email`            | `EmailManager`, `ResendProvider`                                                              |
| `@/core/storage`          | `StorageManager`, `S3Provider`, `R2Provider`                                                  |
| `@/core/ai`               | `AIManager`, `ReplicateProvider`, `GeminiProvider`, `FalProvider`, `KieProvider`              |
| `@/core/auth/rbac`        | `matchPermission`, `matchAnyPermission`, `ROLES`                                              |
| `@/core/db`               | `db()` singleton, `createDb` (multi-dialect)                                                  |
| `@/lib/hash`              | `getUuid`, `getSnowId`, `getUniSeq`, `getNonceStr`, `md5`                                     |
| `@/lib/resp`              | `respData`, `respOk`, `respErr`                                                               |
| `@/lib/cookie`            | `getCookie`, `setCookie`, `getCookieFromCtx`                                                  |
| `@/lib/rate-limit`        | `enforceMinIntervalRateLimit`                                                                 |
| `@/lib/cache`             | `cacheGet`, `cacheSet`, `cacheRemove`                                                         |
| `@/lib/time`              | `getTimestamp`, `getIsoTimestr`                                                               |
| `@/lib/api-client`        | `apiGet`, `apiPost`, `apiPut`, `apiPatch`, `apiDelete`, `pageQuery`, `PageResult`, `ApiError` |
| `@/lib/query-client`      | `getQueryClient`, `makeQueryClient`                                                           |
| `@/paraglide/messages.js` | `m` — compiled message functions (`m['ns.key']()`)                                            |
| `@/paraglide/runtime.js`  | `getLocale`, `setLocale`, `localizeHref`, `localizeUrl`, `locales`, `baseLocale`              |
| `@/core/i18n/navigation`  | `Link`, `useRouter`, `usePathname` (locale-aware)                                             |
| `@/core/i18n/dynamic`     | `tDynamic` (runtime-built message keys)                                                       |
