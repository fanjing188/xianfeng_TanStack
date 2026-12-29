# 目录与公共能力

## Engine overview

Node.js runs as a persistent server, directly or in Docker. `src/lib/capability-dependencies.mjs` resolves site flags for both the CLI and application. `src/lib/site-access.ts` applies path gates before dispatch.

This is a **headless SaaS & tool-site engine** — pre-wired business logic (payments, credits, subscriptions, auth, RBAC, shared tasks, AI moderation/polling, guest access, tool workspace) with minimal UI. Products build their own pages, tools, and branding on top of it.

## Tech Stack

- **Framework:** TanStack Start (RC, Vite 8 + nitro, React 19, TypeScript strict). File-based routing under `src/routes/`. No React Server Components, no `"use client"` directives — all components are regular React; loaders, server functions, and API routes handle server-side work.
- **UI:** shadcn/ui v4 (Base Nova style, Tailwind CSS 4, oklch colors)
- **Data fetching:** TanStack Query (react-query) v5 over a typed `@/lib/api-client` — no raw `fetch` in components.
- **Forms:** TanStack Form v1 + zod v4 validation, via the `TextField` helper in `@/components/form-field`.
- **Tables:** `@/components/data-table` (backed by `@tanstack/react-table`, manual pagination).
- **i18n:** Paraglide JS (`@inlang/paraglide-js` 2.x) — compiled message functions, flat dot-keyed JSON.
- **Auth:** better-auth with Drizzle adapter
- **Database:** Drizzle ORM — supports PostgreSQL, MySQL, SQLite, Turso
- **All code is self-contained** — no external packages for business logic. Payment, email, storage, AI, moderation, notify, auth, and utils are inlined in `src/core/` and `src/lib/`.

## Architecture

```
src/
├── core/                        # Infrastructure adapters — no business rules
│   ├── db/                      # Multi-DB (PostgreSQL, MySQL, SQLite, Turso, D1) + atomic() & guard()
│   ├── auth/                    # better-auth (server + client) + RBAC matching helpers
│   ├── i18n/                    # navigation.tsx (locale-aware Link/router) + dynamic.ts (tDynamic)
│   ├── payment/                 # Stripe, PayPal, Creem, Waffo, Alipay, WeChat
│   ├── email/                   # Resend, Cloudflare Email
│   ├── storage/                 # S3, R2
│   ├── ai/                      # Replicate, Gemini, Fal, Kie, APIMart
│   ├── moderation/              # Text/image moderation providers + webp review
│   ├── notify/                  # Bot notification senders (Telegram/Feishu/WeCom/Webhook)
│   ├── tasks/                   # Low-level shared task persistence primitives
│   └── guest-ledger.ts          # Guest free-trial budget & reservation ledger
│
├── modules/                     # Single-domain business services
│   ├── admin-access/service.ts  # Admin access & account helpers
│   ├── ai-tasks/service.ts      # AI task persistence + credit deduction/revocation
│   ├── analytics/service.ts     # Dashboard stats & metrics
│   ├── apikeys/service.ts       # User API key CRUD + validation
│   ├── config/service.ts        # DB key-value config (1h cache) + settings.ts + settings-test.ts
│   ├── credits/service.ts       # FIFO consumption, expiration, revocation, auto-grant
│   ├── events/service.ts        # Product events (recordEvent) for admin user timeline
│   ├── guest-posts/service.ts   # Paid guest posts: pay → review → publish (refund on reject)
│   ├── invite-codes/service.ts  # Invite code generation & redemption
│   ├── moderation/service.ts    # Content moderation orchestration & records
│   ├── notify/service.ts        # Order/event notifications + client-safe templates.ts
│   ├── payment/service.ts       # Checkout, webhook, order + subscription + credit atomicity
│   ├── posts/service.ts         # Blog & content CRUD
│   ├── rbac/service.ts          # Role/permission checks, wildcard matching
│   ├── rewards/service.ts       # Reward campaigns, atomic claims and claim history
│   ├── site-ops/service.ts      # Versioned launch progress and search delivery leases
│   ├── storage/service.ts       # Upload policy, storage access & records
│   ├── subscriptions/service.ts # Subscription lifecycle (CRUD, status transitions)
│   ├── tasks/service.ts         # Shared task runs, lifecycle events, and rejected requests
│   ├── taxonomy/service.ts      # Categories & tags
│   ├── tickets/service.ts       # Support tickets & messages
│   ├── traffic/service.ts       # First-party visits, bot signals and traffic reporting
│   └── user/profile.ts          # Owner-scoped profile updates and email verification status
│
├── server/                      # Cross-module server orchestration (never imported by client)
│   ├── admin/                   # runAdminRoute (execute.ts), handlers.ts + handlers/*.ts, auth.ts,
│   │                            # ceiling.ts, operation-access.ts, page-access.ts, timeline-sources.ts, mcp.ts
│   │                            # handlers for logs, rewards and traffic
│   ├── ai-tasks/                # submitModeratedTask (moderation.ts), image-providers.server.ts,
│   │                            # createModeratedTaskPoller (polling.ts), private-preview.ts
│   ├── guest/                   # businessSession (identity.ts), quote/admit/settlement (activity.ts),
│   │                            # guest inputs (inputs.ts) & shared helpers
│   ├── guest-posts/             # api.ts, settings.ts
│   ├── payment/                 # charge.ts and pack-offers.ts
│   ├── rewards/                 # Reward claim and identity orchestration
│   ├── traffic/                 # Collection, crawler/edge verification and Google read-only reports
│   ├── user/                    # Owner-scoped order and credit history, shared pagination
│   └── user-features.ts         # userFeatureEnabled() server-side feature gate
│
├── product/                     # Site-specific product layer (preserved across template upgrades)
│   ├── site.json                # Explicit use or compatible preset + overrides, optional examples
│   ├── capabilities.ts          # Compatibility exports from src/lib/capabilities.ts
│   ├── access.ts                # productPathAllowed() can further restrict engine access
│   ├── pricing.ts               # Site catalog and server-side terms
│   ├── tasks.ts                 # Site task declarations
│   ├── events.ts                # Site event declarations
│   ├── ai.ts                    # Image tools and model defaults
│   ├── tools.ts                 # productTools registry, validation, bilingual tool metadata
│   ├── head.ts                  # toolHead(id) — SEO meta, canonical, hreflang, JSON-LD
│   ├── navigation.ts            # Product navigation entries
│   ├── traffic.ts               # Allowed public path groups and events
│   └── design.css               # Site design tokens (:root / .dark, pairs with root DESIGN.md)
│
├── config/
│   ├── index.ts                 # All env vars exposed via envConfigs
│   ├── db/schema.ts             # Active DB schema working copy (gitignored; templates in schema.*.ts)
│   ├── pricing.ts               # Server-side pricing catalog (plans, credits, guest posts)
│   ├── tasks.ts                 # Task type registry (defineTaskType)
│   ├── events.ts                # Product event kinds & client reporting allowlist
│   ├── moderation.ts            # Moderation provider combinations
│   ├── payment-providers.ts     # Payment provider metadata & currencies
│   ├── user-features.ts         # USER_FEATURES defaults (user-center switches)
│   ├── appearance.ts            # Theme/font/sidebar presets & defaults
│   ├── admin-panel.ts           # Admin path & panel config
│   ├── waffo.ts                 # Waffo provider config
│   └── locale/index.ts          # localeNames map for language switcher (locales in project.inlang)
│
├── paraglide/                   # Generated message fns + runtime — gitignored, rebuilt by Vite
│
├── server.ts                    # Nitro entry — enforces sitePathAccess + paraglideMiddleware
├── router.tsx                   # getRouter — Paraglide deLocalizeUrl/localizeUrl rewrite
├── routeTree.gen.ts             # Generated route tree (do not edit by hand)
├── routes/                      # File-based routes (pages + API) — locale-free paths
│   ├── __root.tsx               # HTML shell: QueryClientProvider, fonts, ThemeProvider, Toaster, Analytics, hreflang
│   ├── index.tsx                # Homepage
│   ├── tools/                   # Product tool pages (/tools/<id>)
│   ├── pricing.tsx              # e.g. createFileRoute('/pricing') — no locale segment
│   ├── (auth)/                  # Sign-in, sign-up, verify-email, password reset, redeem-invite
│   ├── (pages)/                 # MDX static pages: <slug>.tsx routes + -static-page.tsx factory
│   ├── settings/                # User dashboard pages (route.tsx = layout + nav, -feature-gate.tsx)
│   ├── admin/                   # Admin panel pages (route.tsx = layout + nav)
│   └── api/                     # Thin HTTP routes: tools/, admin/, auth/, payment/, user/, guest.ts, <feature>.ts
│
├── content/pages/               # MDX content for static pages (<slug>.{en,zh}.mdx)
├── hooks/                       # Shared client hooks (use-public-config, use-user-permissions,
│                                # use-user-features, use-visitor, use-appearance, use-confirm, use-mobile)
├── blocks/                      # Zero-config page sections: read i18n, wire data into components
├── components/                  # Reusable UI: all content via props, no i18n reads
│   ├── tools/                   # Shared tool workspace (ToolFrame, ToolWorkspace, ParameterPanel,
│   │                            # FileUploader, ResultPanel, ResultActions, states, tool-api.server.ts)
│   ├── guest-challenge.tsx      # Optional Turnstile challenge widget for guest free trials
│   ├── data-table.tsx           # Paginated table (TanStack Table, manual pagination, `loading` prop)
│   ├── form-field.tsx           # TextField — TanStack Form field wired to a labeled Input
│   ├── mdx-components.tsx       # MDX element styling (mdxComponents for MDXProvider)
│   └── ui/                      # shadcn/ui primitives (add via `npx shadcn add`)
├── styles/globals.css           # Base theme tokens (oklch CSS variables)
└── lib/                         # Pure utilities (api-client, query-client, resp, hash, rate-limit,
                                 # cache, cookie, crypto, time, track, admin-operations, guest-policy, etc.)

messages/{en,zh}.json            # Translation source at repository root, flat dot-keyed JSON
project.inlang/settings.json     # Inlang project config at repository root
```

Key entry files:

- `vite.config.ts` — plugins: mdx → tailwindcss → **paraglideVitePlugin** (outdir `./src/paraglide`, `strategy: ['url','cookie','baseLocale']`, `urlPatterns` for the `/zh` prefix) → tanstackStart → viteReact → nitro. Calls `loadEnvFiles()` to populate server-side `process.env` in the order listed under [local setup](setup.md#手动初始化全新本地-saas-演示).
- `src/server.ts` — Nitro fetch entry; enforces `sitePathAccess` and wraps the request in `paraglideMiddleware` so `getLocale()` resolves server-side.
- `src/router.tsx` — exports `getRouter`; its `rewrite` runs Paraglide `deLocalizeUrl`/`localizeUrl` so routes stay locale-free while URLs gain the `/zh` prefix.
- `src/routes/__root.tsx` — HTML shell (`QueryClientProvider` + `ReactQueryDevtools` in dev, fonts via `@fontsource`, `ThemeProvider`/`Toaster`/`GoogleOneTap`/`Analytics`, hreflang `<link>`s, `notFoundComponent`).
- `src/routeTree.gen.ts` — generated; never edit by hand.

## Inlined Modules (`src/core/` and `src/lib/`)

All functionality is self-contained — no external packages needed.

| Location                                           | Key Exports                                                                                                                                                                  |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@/core/db` & `@/core/db/atomic`                   | `db()`, `createDb`, `atomic`, `guard`, `AtomicGuardError`                                                                                                                    |
| `@/core/auth` & `@/core/auth/rbac`                 | `getAuth`, `useSession`, `matchPermission`, `matchAnyPermission`, `ROLES`                                                                                                    |
| `@/core/payment`                                   | `PaymentManager`, `StripeProvider`, `PayPalProvider`, `CreemProvider`, `WaffoProvider`, `AlipayProvider`, `WechatPayProvider`                                                |
| `@/core/email`                                     | `EmailManager`, `ResendProvider`, `CloudflareEmailProvider`                                                                                                                  |
| `@/core/storage`                                   | `StorageManager`, `S3Provider`, `R2Provider`                                                                                                                                 |
| `@/core/ai`                                        | `AIManager`, `ReplicateProvider`, `GeminiProvider`, `FalProvider`, `KieProvider`, `APIMartProvider`                                                                          |
| `@/core/moderation`                                | Moderation adapters & image/text review helpers                                                                                                                              |
| `@/core/notify`                                    | `sendTelegram`, `sendFeishu`, `sendWecom`, `sendWebhook`, `sendToChannels`                                                                                                   |
| `@/core/tasks`                                     | `beginTaskRequest`, `rejectTaskRequest`, `createTaskRun`, `findTaskRun`, `transitionTask`, `recordTaskEvent`, `reportTaskProgress`, `completeTask`, `failTask`, `cancelTask` |
| `@/core/i18n/navigation` & `dynamic`               | `Link`, `useRouter`, `usePathname`, `tDynamic`                                                                                                                               |
| `@/paraglide/messages.js` & `runtime.js`           | `m`, `getLocale`, `setLocale`, `localizeHref`, `localizeUrl`, `locales`, `baseLocale`                                                                                        |
| `@/lib/api-client` & `query-client`                | `apiGet`, `apiPost`, `apiPut`, `apiPatch`, `apiDelete`, `apiGetAll`, `uploadImageFile`, `pageQuery`, `PageResult`, `ApiError`, `getQueryClient`                              |
| `@/lib/resp`                                       | `respData`, `respOk`, `respErr`, `respPage`, `respJson`                                                                                                                      |
| `@/lib/hash`                                       | `getUuid`, `getSnowId`, `getUniSeq`, `getNonceStr`, `md5`                                                                                                                    |
| `@/lib/rate-limit`                                 | `enforceMinIntervalRateLimit`                                                                                                                                                |
| `@/lib/cache`, `cookie`, `crypto`, `time`, `track` | `cacheGet`/`Set`/`Remove`, `getCookie`/`setCookie`, `track`, timestamp helpers                                                                                               |
| `@/components/tools/tool-api.server`               | `toolRateLimit`, `readToolJson`, `toolError`                                                                                                                                 |

站点上线清单、搜索提交、显式权限与定时任务见[站点运营与 Node 调度](site-ops.md)。
