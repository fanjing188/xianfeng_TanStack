# xianfeng_Tanstack — Agent Instructions

This is a **headless SaaS & tool-site engine** — pre-wired business logic (payments, credits, subscriptions, auth, RBAC, shared tasks, AI moderation/polling, tool workspace) with minimal UI. Products build their own pages, tools, and branding on top of it.

默认中文回复，先给可验证结果。开工先核对分支、worktree、未提交改动和 [项目进度](docs/PROGRESS.md)，保护用户未提交改动与未跟踪的 `src/config/db/schema.ts`。未经明确授权不得推送、合并共享历史、迁移生产库、改动敏感配置、执行真实付费/外部测试或发布。建站五阶段见 [tool-development.md](docs/tool-development.md)，服务自主配置见 [agent-configuration.md](docs/agent-configuration.md)，任务总导航见 [docs/README.md](docs/README.md)。

## Tech Stack

- **Framework:** TanStack Start (RC, Vite 8 + nitro, React 19, TypeScript strict). File-based routing under `src/routes/`. No React Server Components, no `"use client"` directives — all components are regular React; loaders, server functions, and API routes handle server-side work.
- **UI:** shadcn/ui v4 (Base Nova style, Tailwind CSS 4, oklch colors)
- **Data fetching:** TanStack Query (react-query) v5 over a typed `@/lib/api-client` — no raw `fetch` in components.
- **Forms:** TanStack Form v1 + zod v4 validation, via the `TextField` helper in `@/components/form-field`.
- **Tables:** `@/components/data-table` (backed by `@tanstack/react-table`, manual pagination).
- **i18n:** Paraglide JS (`@inlang/paraglide-js` 2.x) — compiled message functions, flat dot-keyed JSON.
- **Auth:** better-auth with Drizzle adapter
- **Database:** Drizzle ORM — supports PostgreSQL, MySQL, SQLite, Turso, Cloudflare D1
- **All code is self-contained** — no external packages for business logic. Payment, email, storage, AI, moderation, notify, auth, and utils are inlined in `src/core/` and `src/lib/`.

## Commands

- `pnpm dev` — Vite dev server (port 3000)
- `pnpm build` / `pnpm exec tsc --noEmit` — production build (regenerates routes & Paraglide messages) and typecheck
- `pnpm start` — Run the production server (`node .output/server/index.mjs`)
- `pnpm db:setup` — Copy schema template to `src/config/db/schema.ts` based on `DATABASE_PROVIDER` (overwrites working copy)
- `pnpm db:push` / `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:studio` — Drizzle schema workflows
- `pnpm rbac:init` — Initialize RBAC roles & permissions (authorized fresh DB only)
- `pnpm verify:fast` / `pnpm verify:product` / `pnpm verify:ui` / `pnpm verify:full` — tiered verification suites (see [docs/README.md](docs/README.md#最短验证路径))
- `pnpm check:guides` / `pnpm check:tasks` / `pnpm check:contracts` / `pnpm check:arch` / `pnpm design:check` — static checks for docs, task writes, admin/schema contracts, architecture layer/access/i18n boundaries, and design tokens
- `pnpm check:staged` / `pnpm check:all` — staged-snapshot and full index gate suites
- `pnpm test:tasks` / `pnpm test:admin` / `pnpm test:ai` / `pnpm test:moderation` / `pnpm test:payment` / `pnpm test:atomic` / `pnpm test:atomic:d1` / `pnpm test:guest-posts` — targeted test suites
- `pnpm site:create` / `pnpm site:doctor` / `pnpm template:status` / `pnpm template:diff` — derived site creation, diagnostics, and upstream sync preview

### First-time setup

For `light` / `server` sites, database and auth setup are skipped by default. For `saas` / `legacy` sites (details in [docs/setup.md](docs/setup.md)):

```bash
pnpm install                       # install dependencies (postinstall copies sqlite schema if missing)
cp .env.example .env.development   # set DATABASE_PROVIDER, DATABASE_URL, AUTH_SECRET, etc.
pnpm db:setup                      # copy matching dialect template (if not sqlite)
pnpm db:push                       # push schema on authorized disposable dev DB
pnpm dev                           # start dev server
```

**Env files:** `scripts/with-env.ts` and `vite.config.ts` (`loadEnvFiles()`) resolve `.env.{NODE_ENV}` before `.env.local`/`.env`, so `.env.development` is the canonical local file. Keep `.env.example` minimal; provider credentials live in `/admin/settings` (`config` table, encrypted when `CONFIG_ENCRYPTION_KEY` is set) and override env fallbacks (`{ ...envConfigs, ...dbConfigs }`).

### Schema change workflow

**Shared template changes:** update all three dialect templates (`src/config/db/schema.sqlite.ts`, `schema.postgres.ts`, `schema.mysql.ts`) in lockstep (`pnpm check:contracts` verifies column parity). Preserve the site's gitignored working copy `src/config/db/schema.ts`.

**Development** (authorized disposable dev DB only):

1. Edit `src/config/db/schema.ts`
2. `pnpm db:push`

**Production** (safe, reversible):

1. Edit `src/config/db/schema.ts`
2. `pnpm db:generate` — creates migration SQL in `/drizzle/`
3. Review the generated SQL for destructive operations and prepare rollback steps
4. Obtain authorization, then run `pnpm db:migrate`

## Architecture

Before creating any new service, helper, or API, check this map to reuse existing modules and avoid parallel implementations.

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
├── modules/                     # Single-domain business logic — independently removable (19 modules)
│   ├── admin-access/service.ts  # Admin access & account helpers
│   ├── ai-tasks/service.ts      # AI task persistence + credit deduction/revocation
│   ├── analytics/service.ts     # Dashboard stats & metrics
│   ├── apikeys/service.ts       # User API key CRUD + validation
│   ├── config/                  # DB key-value config (1h cache) + settings.ts + settings-test.ts
│   ├── credits/service.ts       # FIFO consumption, expiration, revocation, auto-grant
│   ├── events/service.ts        # Product events (recordEvent) for admin user timeline
│   ├── guest-posts/service.ts   # Paid guest posts: pay → review → publish (refund on reject)
│   ├── invite-codes/service.ts  # Invite code generation & redemption
│   ├── moderation/service.ts    # Content moderation orchestration & records
│   ├── notify/                  # Order/event notifications (service.ts) + client-safe templates.ts
│   ├── payment/service.ts       # Checkout, webhook, order + subscription + credit atomicity
│   ├── posts/service.ts         # Blog & content CRUD
│   ├── rbac/service.ts          # Role/permission checks, wildcard matching
│   ├── storage/service.ts       # Upload policy, storage access & records
│   ├── subscriptions/service.ts # Subscription lifecycle (CRUD, status transitions)
│   ├── tasks/service.ts         # Shared task runs, lifecycle events, and rejected requests
│   ├── taxonomy/service.ts      # Categories & tags
│   └── tickets/service.ts       # Support tickets & messages
│
├── server/                      # Cross-module server orchestration (never imported by client)
│   ├── admin/                   # runAdminRoute (execute.ts), handlers.ts + handlers/*.ts, auth.ts,
│   │                            # ceiling.ts, operation-access.ts, page-access.ts, timeline-sources.ts, mcp.ts
│   ├── ai-tasks/                # submitModeratedTask (moderation.ts), image-providers.server.ts,
│   │                            # createModeratedTaskPoller (polling.ts), private-preview.ts
│   ├── guest/                   # businessSession (identity.ts), quote/admit/settlement (activity.ts),
│   │                            # guest inputs (inputs.ts) & shared helpers
│   ├── guest-posts/             # api.ts, settings.ts
│   ├── payment/charge.ts        # Payment charge helpers
│   └── user-features.ts         # userFeatureEnabled() server-side feature gate
│
├── product/                     # Site-specific product layer (preserved across template upgrades)
│   ├── site.json                # Preset (legacy | saas | server | light), examples, overrides
│   ├── capabilities.ts          # Capability flags & dependency validation
│   ├── access.ts                # sitePathAccess() — route & /api/* allowlist gate for non-legacy sites
│   ├── tools.ts                 # productTools registry, validation, bilingual tool metadata
│   ├── head.ts                  # toolHead(id) — SEO meta, canonical, hreflang, JSON-LD
│   ├── navigation.ts            # Product navigation entries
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
├── messages/{en,zh}.json        # Translation source — flat dot-keyed JSON
├── project.inlang/settings.json # Inlang project config (locales, baseLocale, plugins)
├── paraglide/  (src/paraglide/) # Generated message fns + runtime — gitignored, rebuilt by Vite
│
├── server.ts                    # Nitro entry — paraglideMiddleware + sitePathAccess enforcement
├── router.tsx                   # getRouter — Paraglide deLocalizeUrl/localizeUrl rewrite
├── routeTree.gen.ts             # Generated route tree (never edit by hand)
├── routes/                      # File-based routes (locale-free paths; /zh prefix handled by rewrite)
│   ├── __root.tsx               # HTML shell: QueryClientProvider, fonts, ThemeProvider, Toaster, hreflang
│   ├── index.tsx                # Homepage
│   ├── tools/                   # Product tool pages (/tools/<id>)
│   ├── pricing.tsx              # e.g. createFileRoute('/pricing') — no locale segment
│   ├── (auth)/                  # Sign-in, sign-up, verify-email, password reset
│   ├── (pages)/                 # MDX static pages: <slug>.tsx + -static-page.tsx factory
│   ├── settings/                # User dashboard pages (route.tsx = layout + nav, -feature-gate.tsx)
│   ├── admin/                   # Admin panel pages (route.tsx = layout + nav)
│   └── api/                     # Thin HTTP routes: tools/, admin/, auth/, payment/, user/, <feature>.ts
│
├── content/pages/               # MDX content for static pages (<slug>.{en,zh}.mdx)
├── hooks/                       # Shared client hooks (use-public-config, use-user-permissions,
│                                # use-user-features, use-visitor, use-appearance, use-confirm, etc.)
├── blocks/                      # Zero-config page sections: read i18n, wire data into components
├── components/                  # Reusable UI: all content via props, no i18n reads
│   ├── tools/                   # Shared tool workspace (ToolFrame, ToolWorkspace, ParameterPanel,
│   │                            # FileUploader, ResultPanel, ResultActions, states, tool-api.server.ts)
│   ├── guest-challenge.tsx      # Optional Turnstile challenge widget for guest free trials
│   ├── data-table.tsx           # Paginated table (TanStack Table, manual pagination, `loading` prop)
│   ├── form-field.tsx           # TextField — TanStack Form field wired to a labeled Input
│   ├── mdx-components.tsx       # MDX element styling
│   └── ui/                      # shadcn/ui primitives (add via `npx shadcn add`)
├── styles/globals.css           # Base theme tokens (oklch CSS variables)
└── lib/                         # Pure utilities (api-client, query-client, resp, hash, rate-limit,
                                 # cache, cookie, crypto, time, track, admin-operations, guest-policy, etc.)
```

Key entry files:

- `vite.config.ts` — plugins: mdx → tailwindcss → **paraglideVitePlugin** (outdir `./src/paraglide`, `strategy: ['url','cookie','baseLocale']`, `urlPatterns` for `/zh`) → tanstackStart → viteReact → nitro. Calls `loadEnvFiles()`.
- `src/server.ts` — Nitro fetch entry; enforces `sitePathAccess` and wraps requests in `paraglideMiddleware`.
- `src/router.tsx` — exports `getRouter`; its `rewrite` runs `deLocalizeUrl`/`localizeUrl` so routes stay locale-free while URLs gain the `/zh` prefix.
- `src/routeTree.gen.ts` — generated; never edit by hand.

## Module System

Every module in `src/modules/` is a **standalone single-domain service** that:

- Imports only from `@/core/`, `@/config/`, `@/lib/`, or `drizzle-orm`
- Exports pure functions (no React, no route handlers, no `recordEvent`)
- Can be removed without breaking unrelated modules

### How layers connect

```
Single-domain:  Request → API Route (src/routes/api/*) → Module Service (src/modules/*) → DB
Cross-module:   Request → API Route (src/routes/api/*) → Server Orchestration (src/server/*) → Modules + Core → DB
Product tools:  Request → /tools/<id> + /api/tools/<id> → src/product/* (and src/server/* if stateful/AI)
```

API routes stay thin — rate-limit, verify capability/auth/permissions, parse & validate params, call `src/server/` or `src/modules/`, return `respData`/`respErr`. Do not write raw `db()` domain queries directly inside `src/routes/api/*`.

### Module dependency rules

- Modules depend on `core/`, `config/`, `lib/`, and `drizzle-orm` — never on other modules' internals. Put new cross-module orchestration in `src/server/<domain>/`.
- Documented exceptions (see [docs/backend.md](docs/backend.md)):
  - `payment/service.ts` calls `config/` (`getAllConfigs`), `credits/`, `subscriptions/`, `notify/`, and `guest-posts/` (`planGuestPostFulfillment`, `planGuestPostRefund`) to keep settlement atomic.
  - `ai-tasks/service.ts` calls `credits/` (`planConsume`, `planRevoke`) for consumption/revocation.
  - `notify/service.ts` and `storage/service.ts` read settings via `config/service.ts` (`getAllConfigs`).
- All other modules are fully independent.

### Shared task lifecycle

Route new work that has its own lifecycle through the [task system](docs/task-system.md).
Use `/new-task` to register its type in `src/config/tasks.ts`, then integrate the
workflow on the server. Use `beginTaskRequest` and `rejectTaskRequest` for attempted
submissions that fail before acceptance. Create a `taskRun` only when accepted, and
record lifecycle changes through the shared service. Keep rejected attempts out of
execution statistics.

For AI, use the existing AI task workflow (`src/server/ai-tasks/`). The shared run and `aiTask` have the same
ID. Keep credit settlement, moderation (`moderation.ts`), private results (`private-preview.ts`), and background polling (`polling.ts`) in the AI workflow.
For other tasks, keep business records in their owning modules and call the shared
service from server orchestration (`src/server/`). Only tasks with a product requirement need a type
registration. Ordinary CRUD uses the module pattern.

Use allowlisted summaries and stable codes in task diagnostics. Keep request bodies,
prompts, media, credentials, signed URLs, and raw provider responses out of shared
task records and events. Protect task reads by owner or admin permission.

## Key Patterns

### Product tools, capabilities & path access

- **Capabilities (`src/product/site.json` + `capabilities.ts`):** presets are `light` (browser-only, no DB/auth), `server` (`/api/tools/*`, no DB/auth by default), `saas` (full DB/auth/billing/AI), and `legacy`. Respect dependencies when editing `overrides`.
- **Path gate (`src/product/access.ts` — critical for non-`legacy` sites!):** `sitePathAccess()` blocks any unregistered top-level `/api/*` prefix on `light`/`server`/`saas` sites (returning 404). Put tool endpoints under `/api/tools/*`, or explicitly register any new `/api/<feature>` prefix and its capability requirement in `src/product/access.ts`.
- **Tool registration (`src/product/tools.ts`):** register every product tool in `productTools` with unique `id`, `path` (`/tools/<id>`), `execution`, `requires`, `public`, `indexable`, and `en`/`zh` copy. Use `head: () => toolHead('<id>')` in `src/routes/tools/<id>.tsx`, reuse `src/components/tools/*` (`ToolFrame`, `ToolWorkspace`, `EmptyState`, `ProcessingState`, `ErrorState`, etc.), and use `toolRateLimit` / `readToolJson` / `toolError` from `@/components/tools/tool-api.server` for `/api/tools/*`.
- **Tool design tokens:** maintain `DESIGN.md` (with sections `品牌`, `布局`, `交互`, `约束`) and `src/product/design.css` (`:root:not([data-theme])` and `.dark:not([data-theme])`), verified by `pnpm design:check`. See [docs/design-system.md](docs/design-system.md).

### i18n (translations)

i18n is powered by **Paraglide JS** (`@inlang/paraglide-js`). Messages compile to tree-shakeable functions — no provider, no `useTranslations` hook, no `useLocale`.

**Message source:** flat dot-keyed JSON in `messages/en.json` and `messages/zh.json` (e.g. `"landing.hero.headline"`, `"admin.users.credits_granted"`). Compiler output `src/paraglide/` is gitignored and rebuilt by Vite.

```tsx
import { m } from '@/paraglide/messages.js';

export function MyButton() {
  return <button>{m['landing.nav.get_started']()}</button>;
}
```

- With params: `m['common.table.total']({ count })`
- Explicit locale (e.g. in a loader): `m['landing.pricing.title']({}, { locale })`
- Runtime-built keys: `tDynamic(key)` from `@/core/i18n/dynamic` (prefer static `m['ns.key']()` whenever known).
- **Always add new keys to both `messages/en.json` and `messages/zh.json`.**
- **Locale runtime:** `import { getLocale, setLocale, localizeHref, localizeUrl, locales, baseLocale } from '@/paraglide/runtime.js'`.
- **Locale-aware links:** use `Link`, `useRouter`, `usePathname` from `@/core/i18n/navigation` with **locale-free** hrefs (`href="/pricing"`).

### Pages & route metadata

Pages live directly under `src/routes/**` — **no `{-$locale}` segment**. Layouts are `route.tsx` rendering `<Outlet />`. Route groups `(auth)`, `(pages)` work like Next; colocated non-route files use a `-` prefix (e.g. `-settings-form.tsx`).

```tsx
import { createFileRoute } from '@tanstack/react-router';

import { m } from '@/paraglide/messages.js';
import { getLocale } from '@/paraglide/runtime.js';

function PricingPage() {
  return <h1>{m['landing.pricing.title']()}</h1>;
}

export const Route = createFileRoute('/pricing')({
  loader: () => {
    const locale = getLocale();
    return { title: m['landing.pricing.title']({}, { locale }) };
  },
  head: ({ loaderData }) => ({
    meta: loaderData ? [{ title: loaderData.title }] : [],
  }),
  component: PricingPage,
});
```

For tool pages under `src/routes/tools/<id>.tsx`, use `head: () => toolHead('<id>')` from `@/product/head`.

### Client data fetching (TanStack Query + api-client)

Components never call `fetch` directly — use **TanStack Query** over `@/lib/api-client`, which unwraps `{ code, message, data }` and throws `ApiError` on `code !== 0`:

```tsx
import { keepPreviousData, useQuery } from '@tanstack/react-query';

import { apiGet, pageQuery, type PageResult } from '@/lib/api-client';

const listQuery = useQuery({
  queryKey: ['admin-users', page, debouncedSearch],
  queryFn: () =>
    apiGet<PageResult<User>>(
      pageQuery('/api/admin/users', {
        page,
        pageSize: 10,
        search: debouncedSearch,
      })
    ),
  placeholderData: keepPreviousData,
});
```

```tsx
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';

import { apiPost } from '@/lib/api-client';

const queryClient = useQueryClient();
const mutation = useMutation({
  mutationFn: (vars: { userId: string; credits: number }) =>
    apiPost('/api/admin/users/credits', vars),
  onSuccess: () => {
    toast.success(m['admin.users.credits_granted']());
    queryClient.invalidateQueries({ queryKey: ['admin-users'] });
  },
  onError: (e: Error) => toast.error(e.message),
});
```

Pass `listQuery.isFetching` to `<DataTable loading={...} />`. Use `useConfirm()` from `@/hooks/use-confirm`, never `window.confirm`.

### Forms (TanStack Form + zod)

```tsx
import { useForm } from '@tanstack/react-form';
import { z } from 'zod';

import { TextField } from '@/components/form-field';

const schema = z.object({
  email: z.string().email(),
  password: z.string().min(1),
});

const form = useForm({
  defaultValues: { email: '', password: '' },
  validators: { onSubmit: schema },
  onSubmit: async ({ value }) => {
    /* ... */
  },
});

<form
  onSubmit={(e) => {
    e.preventDefault();
    form.handleSubmit();
  }}
>
  <form.Field name="email">
    {(field) => (
      <TextField
        field={field}
        label={m['common.sign.email_title']()}
        type="email"
      />
    )}
  </form.Field>
  <form.Subscribe selector={(s) => s.isSubmitting}>
    {(isSubmitting) => (
      <Button type="submit" disabled={isSubmitting}>
        Submit
      </Button>
    )}
  </form.Subscribe>
</form>;
```

### Route loaders & server functions

Server-side work happens in `loader`, `beforeLoad`, `createServerFn`, or `src/routes/api/**` — never import `@/modules/*`, `@/core/db`, or `@/server/*` in client components.

```tsx
import { getAuth } from '@/core/auth';

const auth = getAuth();
const session = await auth.api.getSession({ headers: request.headers });
```

Client auth uses `useSession` from `@/core/auth/client`.

### API routes (server routes) & Admin routes

Standard user API (`src/routes/api/<feature>.ts`):

```ts
import { createFileRoute } from '@tanstack/react-router';

import { getAuth } from '@/core/auth';
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user) return respErr('Unauthorized');
  // call src/modules/* or src/server/* ...
  return respData(result);
}

export const Route = createFileRoute('/api/<feature>')({
  server: { handlers: { GET } },
});
```

Admin business API (`src/routes/api/admin/<resource>.ts`) — **must** use the exact `runAdminRoute` thin wrapper and register its path, method, and explicit permission (`admin.<resource>.<action>`) in `src/lib/admin-operations.ts` + handler in `src/server/admin/handlers/*.ts` wired through `src/server/admin/handlers.ts` (enforced by `pnpm check:contracts`):

```ts
import { createFileRoute } from '@tanstack/react-router';
import { runAdminRoute } from '@/server/admin/execute';

export const Route = createFileRoute('/api/admin/tasks')({
  server: {
    handlers: {
      GET: (context) => runAdminRoute('tasks_list', context),
    },
  },
});
```

Dynamic params: `$id.ts` → `params.id`. Catch-all: `$.ts`.

### Database queries

```ts
import { eq } from 'drizzle-orm';

import { db } from '@/core/db';
import { someTable } from '@/config/db/schema';

const rows = await db()
  .select()
  .from(someTable)
  .where(eq(someTable.userId, id));
```

### Atomic writes (money, credits, anything multi-statement)

**Never use `db().transaction()` for writes that must succeed together.** D1 has no interactive transactions, and on D1 `transaction()` runs statements one by one with no rollback. Use `atomic()` from `@/core/db/atomic` instead (runs as `batch()` on D1/SQLite/Turso and a real transaction on Postgres/MySQL):

```ts
import { atomic, AtomicGuardError, guard } from '@/core/db/atomic';

// 1. Read everything first, and decide in JS (no reads between writes).
// 2. Build every write up front from `q` (never `db()`), and express
//    conditions as `guard`s instead of `if`s.
try {
  await atomic((q) => [
    guard({
      table: order,
      column: 'userId', // any NOT NULL column of `table`
      where: eq(order.id, id),
      require: eq(order.status, 'created'), // must hold for every matched row
      message: 'Order already settled',
    }),
    q.update(order).set({ status: 'paid' }).where(eq(order.id, id)),
    credits > 0 && q.insert(credit).values(newCredit), // falsy steps are skipped
  ]);
} catch (e) {
  if (e instanceof AtomicGuardError) return; // lost the race: already handled
  throw e;
}
```

- Guards see earlier steps' writes (use as preconditions or postconditions like `remaining_credits >= 0` after relative ``sql`${col} - ${n}` ``).
- Credits: `planConsume()` / `planDeductForRefund()` return steps you can bundle into your own `atomic()` call.
- D1 limit: at most **100 bound parameters per statement** — chunk large `inArray` lists (≤ 90) and bulk inserts.
- Verify with `pnpm test:atomic` (and `pnpm test:atomic:d1` when touching D1 paths).

### User-center feature switches

Optional user pages (credits, billing, payments, API keys, tickets) are controlled by `src/config/user-features.ts` (`USER_FEATURES`).

- Nav/widgets: `useUserFeatures()` from `@/hooks/use-user-features`.
- Pages: wrap with `<FeatureGate feature="...">` (`src/routes/settings/-feature-gate.tsx`).
- APIs: check `await userFeatureEnabled('<name>_enabled')` from `@/server/user-features`.
- Adding a switch: add to `USER_FEATURES`, `modules/config/settings.ts` (`tab: 'user'`), and `/api/config/public`.

### Product events (admin user timeline)

Orders, subscriptions, credits, AI tasks, and tickets appear automatically on the admin user timeline. For new features (details in [docs/events.md](docs/events.md)):

- **Has its own table:** add a source to `src/server/admin/timeline-sources.ts` (don't record twice).
- **Ephemeral moment:** register the kind in `src/config/events.ts`, call `await recordEvent({ userId, kind, detail })` from `@/modules/events/service` in the API route (never from another module), or `track(kind, detail)` from `@/lib/track` in the browser only for `client: true` kinds (never for money/risk/permission). Add `admin.user_detail.timeline_<kind>` to both `messages/{en,zh}.json`.

### Appearance, shadcn/ui v4 & Blocks vs Components

- **Appearance:** default look lives in `src/styles/globals.css` + `src/config/appearance.ts`; admin presets (`appearance_enabled`) are read via `useAppearance()`. Sidebar text must use `sidebar-foreground` tokens; never hard-code `ThemeProvider` or `AppSidebar` `variant`/`collapsible`.
- **shadcn/ui v4 (Base Nova):** **No `asChild` prop.** Use `<Link href="..." className={cn(buttonVariants({ variant: 'outline' }))}>`. Add primitives with `npx shadcn add <name>`; never edit `components/ui/*` manually.
- **Blocks vs Components:** `src/blocks/` reads i18n (`m['...']()`) and wires data into components (disposable demo/site content). `src/components/` takes all content via props with zero i18n reads (durable primitives; `site-*` = public marketing chrome, `app-*` = authenticated-app chrome).
- **Guest posts:** paid articles use `order.reference = 'guest_post:<id>'`, `kind: 'guest_post'` in `src/config/pricing.ts`, and `src/lib/guest-post-rules.ts` — full rules in [docs/guest-posts.md](docs/guest-posts.md).
- **Guest access & free trials:** disabled by default; uses `useVisitor()` + `/api/guest` on client and `businessSession` + `quote`/`admit`/`settlement` (`src/server/guest/`) on server with integer-cent budget guards — full contract in [docs/guest-access.md](docs/guest-access.md).

## Adding a New Feature

First check the Architecture map above to reuse existing modules, orchestration, and UI primitives. Then follow the matching closed loop:

### A. SaaS Domain Module / User or Admin Feature

1. **Schema (if needed):** reuse existing tables first; otherwise add custom tables to `src/config/db/schema.ts` (and all 3 dialect templates if changing shared template schema).
2. **Module service:** create `src/modules/<feature>/service.ts` — pure single-domain functions (`deletedAt` soft-delete, `atomic()` for multi-statement writes).
3. **Server orchestration (if cross-module):** put multi-module workflows (credits, tasks, moderation, notifications) in `src/server/<feature>/`.
4. **API route & access gate:**
   - User API: `src/routes/api/<feature>.ts` calling the service/orchestration, returning `respData`/`respErr`. **If adding a new top-level `/api/<feature>` prefix on a non-`legacy` site, also register it with its capability gate in `src/product/access.ts`.**
   - Admin API: `src/routes/api/admin/<feature>.ts` using `runAdminRoute('<op>', context)` + register in `src/lib/admin-operations.ts` + implement in `src/server/admin/handlers/<feature>.ts` and wire in `src/server/admin/handlers.ts`.
5. **Page:** `src/routes/settings/<feature>.tsx` or `src/routes/admin/<feature>.tsx` using TanStack Query + `@/lib/api-client` (wrap optional user pages in `<FeatureGate>`).
6. **Translations & navigation:** add keys to **both** `messages/en.json` and `messages/zh.json`, update `src/routes/settings/route.tsx` or `admin/route.tsx`, and wire timeline events if relevant.
7. **Static MDX page (if needed):** add `src/content/pages/<slug>.{en,zh}.mdx` + thin `src/routes/(pages)/<slug>.tsx` using `staticPageRouteOptions('<slug>')`.

### B. Product Tool Page (Tool Site)

1. Verify required capabilities in `src/product/site.json` & `src/product/capabilities.ts`.
2. Register the tool in `src/product/tools.ts` (`productTools`) with unique `id`, `path`, `execution`, `requires`, `public`, `indexable`, and `en`/`zh` copy.
3. Build `src/routes/tools/<id>.tsx` with `head: () => toolHead('<id>')`, reusing `src/components/tools/*` and `DESIGN.md` / `src/product/design.css` tokens (cover empty, processing, success, error, retry states).
4. If server-backed, add `src/routes/api/tools/<id>.ts` using `tool-api.server.ts` (`toolRateLimit`, `readToolJson`, `toolError`). For AI tools, reuse `src/server/ai-tasks/` (`submitModeratedTask`, `private-preview.ts`, `polling.ts`) and see [docs/ai-product.md](docs/ai-product.md). Public image generation without real moderation blocks launch by default.
5. Add bilingual copy to `messages/{en,zh}.json` and verify with `pnpm verify:product`.

Or use skills: `/new-module`, `/new-page`, `/new-static-page`, `/new-task`.

## Security & Integrity Rules for New Features

These come from real findings. Follow them for every feature that touches
money, credits, permissions, secrets, or user input:

1. **Money and credits**
   - Never trust a price, amount, credits or plan from the request; look them
     up in the server catalog (`src/config/pricing.ts`).
   - Charge each provider in its own currency, and never reuse a USD amount as
     CNY.
   - Every write that grants or takes away value goes through `atomic()` with
     a claim guard, so retries and concurrent webhooks act exactly once.
   - Back the claim with a database unique key (e.g. `grant_<orderNo>`) so
     that a status edit can't make it run twice.
   - Money states (`paid`, `refunding`, `refunded`) change only through the
     payment flows. Admin edit endpoints must not set them or move an order
     out of them.
2. **Webhooks and callbacks**
   - A valid signature only proves the provider sent the message. Also check
     that it is for **this** merchant/app (`app_id`, `mchid`, account) and that
     the amount and currency match the order before settling.
   - Make every handler idempotent.
3. **Permissions**
   - Every new admin operation gets its own permission code.
   - Actions that move money or grant privileges (refunds, credits, roles,
     settings) get a **dedicated** code that is listed explicitly in seeds,
     never reached through a wildcard such as `admin.payments.*`.
   - Code that assigns roles or permissions must reject anything beyond the
     caller's own permissions (`beyondCeiling` in `src/server/admin/ceiling.ts`).
4. **Secrets**
   - Store secrets through `saveConfigs` (set `CONFIG_ENCRYPTION_KEY` for encryption at rest) and return them
     only masked.
   - If a setting is a URL that a saved secret gets sent to, add it to
     `ENDPOINT_SECRETS` in `src/modules/config/service.ts`. Changing the URL
     then requires re-entering the secret.
   - Never log or echo keys. Agent keys are hash-only and shown once.
5. **Abuse limits**
   - Rate-limit with `enforceMinIntervalRateLimit`: by IP before auth, then
     again with `extraKey: session.user.id` after auth. Never key on cookies.
   - Uploads: allow-list MIME types (no SVG), and cap file count, per-file size
     and total size.
   - A setting that becomes a `<script src>` or other executable URL needs a
     host allow-list taken from deployment env, not from settings. "https"
     alone is not trust.
6. **Accounts**
   - Don't auto-link or auto-verify identities. Keep better-auth's
     `requireLocalEmailVerified`.
   - Agent and service accounts are `user.type = 'api'`. Exclude them from user
     lists and analytics.
7. **Tests**
   - Add a test under `tests/` for any change to money, credits or permissions,
     including the concurrent case.

When a change requires existing projects to act (schema, env, permission
codes, renamed exports, user-visible behavior), add an entry to
`UPGRADING.md` in the same change.

## Agent Skills & Specialized Docs

Skills live in `.claude/skills/<name>/SKILL.md` (read directly if your runtime doesn't auto-discover them):

| Skill                                                                      | When to use                                                                                                                      |
| -------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| [quick-start](.claude/skills/quick-start/SKILL.md)                         | Create a new independent site from a product brief                                                                               |
| [design-theme](.claude/skills/design-theme/SKILL.md)                       | Establish `DESIGN.md` & `src/product/design.css` for a tool site                                                                 |
| [clone-website](.claude/skills/clone-website/SKILL.md)                     | Clone/rebuild a reference layout with your own product content                                                                   |
| [new-module](.claude/skills/new-module/SKILL.md)                           | New backend service + API following the module pattern                                                                           |
| [new-task](.claude/skills/new-task/SKILL.md)                               | Register and integrate a tracked task in the shared task center                                                                  |
| [new-page](.claude/skills/new-page/SKILL.md)                               | New dashboard page with API wiring, i18n, and nav entry                                                                          |
| [new-static-page](.claude/skills/new-static-page/SKILL.md)                 | Static MDX page (legal, about, etc.)                                                                                             |
| [generate-image](.claude/skills/generate-image/SKILL.md)                   | Generate a decorative visual asset                                                                                               |
| [xianfeng-tanstack-admin](.claude/skills/xianfeng-tanstack-admin/SKILL.md) | Inspect or operate the admin agent API                                                                                           |
| [security-scan](.claude/skills/security-scan/SKILL.md)                     | **Before every git commit** — secrets, vulns, ignore gaps                                                                        |
| [launch-audit](.claude/skills/launch-audit/SKILL.md)                       | Pre-launch sweep (`product`, `responsive`, `theme`, `seo`, `copy`, `config`, `business`, `perf`, `security`, `readiness`, `all`) |
| [deploy-cloudflare](.claude/skills/deploy-cloudflare/SKILL.md)             | Deploy to Cloudflare Workers (D1 or Postgres + Hyperdrive)                                                                       |

Specialized guides in `docs/`: [tool-development.md](docs/tool-development.md) (5-stage build), [product-capabilities.md](docs/product-capabilities.md), [ai-product.md](docs/ai-product.md), [task-system.md](docs/task-system.md), [guest-access.md](docs/guest-access.md), [admin-agent.md](docs/admin-agent.md), [agent-configuration.md](docs/agent-configuration.md), [provider-setup.md](docs/provider-setup.md), [design-system.md](docs/design-system.md), [seo-planning.md](docs/seo-planning.md), [container-build.md](docs/container-build.md), [setup.md](docs/setup.md), [security.md](docs/security.md), [database.md](docs/database.md).

## Inlined Modules (`src/core/` and `src/lib/`)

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

## Database Schema

**`src/config/db/schema.ts` is gitignored** (site working copy). Three committed dialect templates stay in sync: `schema.sqlite.ts`, `schema.postgres.ts`, `schema.mysql.ts`. Each exports strong types (`User`, `NewUser`, `Order`, `NewOrder`, etc.) via `$inferSelect` / `$inferInsert` — use them instead of `any`.

- **Auth:** `user`, `session`, `account`, `verification`
- **Business:** `order`, `subscription`, `credit`, `apikey`, `inviteCode`, `userInvite`
- **RBAC & Admin:** `role`, `permission`, `rolePermission`, `userRole`, `adminExecution`
- **Content & Events:** `post`, `guestPost`, `taxonomy`, `config`, `userEvent`
- **AI & Shared tasks:** `aiTask`, `chat`, `chatMessage`, `taskRun`, `taskEvent`, `taskRequest`
- **Guest & Promotions:** `guestSession`, `guestIdentity`, `guestVerification`, `promotionCampaign`, `promotionUsage`, `promotionReservation`, `promotionBudget`, `riskEvent`, `riskRule`
- **Support:** `ticket`, `ticketMessage`

## Critical Rules

1. **Don't import between modules** (except dependencies documented in [docs/backend.md](docs/backend.md)); put cross-module orchestration in `src/server/`.
2. **Don't import server-only modules (`@/modules/*`, `@/core/db`, `@/server/*`) from client components** — use API routes, route loaders, or `createServerFn`.
3. **Keep API routes thin** — don't write raw `db()` domain queries inside `src/routes/api/*`; delegate to `src/modules/` or `src/server/`. Admin business routes must use `runAdminRoute` + `src/lib/admin-operations.ts`.
4. **Check `src/product/access.ts` for new APIs** — non-`legacy` sites block unregistered top-level `/api/*` prefixes; place tool APIs under `/api/tools/*` or register the route rule with its capability gate.
5. **Reuse existing AI / Task / Payment / Storage pipelines** — never bypass `src/server/ai-tasks/` for AI generation, and never write `taskRun`/`taskEvent`/`taskRequest`/`aiTask` outside their owning services.
6. **Don't edit `components/ui/*`, `src/routeTree.gen.ts`, or `src/paraglide/*` manually** — use `npx shadcn add` or `pnpm build`.
7. **Don't hardcode app name** — use `envConfigs.app_name` from `@/config`.
8. **Use `@/lib/api-client` + TanStack Query for client data fetching** — no raw `fetch` in components.
9. **Translations live in `messages/{en,zh}.json`** with flat dot keys; access via `m['ns.key']()` and add every key to **both** locale files.
10. **Return `respData`/`respErr`/`respOk`/`respPage`** from standard API routes.
11. **Multi-statement writes use `atomic()`, never `db().transaction()`.** The latter is not atomic on D1. See "Atomic writes".
12. **Always verify `pnpm build` and `pnpm exec tsc --noEmit` pass** after changing application or build code, plus the relevant `pnpm verify:*` / `pnpm test:*` suite (and Playwright desktop + mobile for UI changes).
13. **Run [security-scan](.claude/skills/security-scan/SKILL.md) before every `git commit`** — HIGH findings block the commit. Only stage task files; use Chinese commit messages and noreply identity; record results and `UNKNOWN` gaps in [docs/PROGRESS.md](docs/PROGRESS.md).
14. **Upgrading from newer template code?** Follow [UPGRADING.md](UPGRADING.md). **Changing the template in a way existing projects must act on?** Add an entry there in the same change.

## 文档同步与工作区收尾

- 修改入口、配置、权限、数据库、测试命令或用户行为时，同步更新对应的 docs、仓库手册和升级说明。执行 `pnpm check:guides`，再核对文档与实际行为。
- 开工和交付时核对分支、工作树、已有修改、磁盘和相关服务。临时验证材料集中放在 .verify 下。只清理本任务创建且已闲置的临时资源，保留必要验证证据。清理工作树前检查忽略文件、进程和合并状态，不强删。进度中分别记录本地结果、上线状态及未验证项。
