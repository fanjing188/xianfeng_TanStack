# 模块与服务端接口

## Module System

Every module in `src/modules/` is a **standalone service file** that:

- Imports only from `@/core/`, `@/config/`, `@/lib/`, or `drizzle-orm`
- Exports pure functions (no React, no route handlers)
- Can be deleted without breaking other modules

### How modules connect to routes

```
Single-domain:  User Request → API Route (src/routes/api/*) → Module Service (src/modules/*) → Database
Cross-module:   User Request → API Route (src/routes/api/*) → Server Orchestration (src/server/*) → Modules + Core → Database
Product tools:  User Request → /tools/<id> + /api/tools/<id> → src/product/* (and src/server/* if stateful/AI)
```

API routes are thin server-route wrappers — they rate-limit, check capabilities/auth/permissions, parse & validate params, call `src/server/` or `src/modules/`, and return `respData`/`respErr`. Do not put raw `db()` domain queries directly in `src/routes/api/*`.

### Module dependency rules

- Modules depend on `core/`, `config/`, `lib/`, and `drizzle-orm` — never on other modules' internals. Put new cross-module orchestration in `src/server/<domain>/`.
- Documented exceptions:
  - `payment/service.ts` calls `config/` (`getAllConfigs`), `credits/`, `subscriptions/`, `notify/`, and `guest-posts/` (`planGuestPostFulfillment`, `planGuestPostRefund`) to keep settlement and refund atomic.
  - `ai-tasks/service.ts` calls `credits/` (`planConsume`, `planRevoke`) for consumption/revocation.
  - `notify/service.ts` and `storage/service.ts` read settings via `config/service.ts` (`getAllConfigs`).
- All other modules are fully independent.

涉及受理或执行进度时按[任务规范](task-system.md)编排。涉及权限、资金或外部输入先读[安全规则](security.md)。

### Route loaders & server functions

Server-side work happens in route `loader`s or `createServerFn` — not in components. Components never import server-only modules (`@/modules/*`, `@/core/db`); they fetch from API routes or call server functions.

```tsx
import { getAuth } from '@/core/auth';

// inside a route loader, beforeLoad, or a createServerFn handler
const auth = getAuth();
const session = await auth.api.getSession({ headers: request.headers });
```

Auth on the client uses `useSession` from `@/core/auth/client`.

### API routes (server routes)

Files live under `src/routes/api/**` and serve the same `/api/**` URLs as before:

```ts
import { createFileRoute } from '@tanstack/react-router';

import { getAuth } from '@/core/auth';
import { listForOwner } from '@/modules/<feature>/service';
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user) return respErr('Unauthorized');
  const result = await listForOwner(session.user.id);
  return respData(result);
}

export const Route = createFileRoute('/api/<feature>')({
  server: { handlers: { GET } },
});
```

Dynamic params: `$provider.ts` → `params.provider`. Catch-all: `$.ts`. better-auth mounts at `src/routes/api/auth/$.ts` via `auth.handler(request)`. `respData`/`respErr`/`respOk`/`respPage` come from `@/lib/resp`.

- **Path access gate (`src/lib/site-access.ts`):** on non-`legacy` sites (`saas`/`server`/`light`), `sitePathAccess()` blocks unregistered top-level `/api/*` prefixes with 404. Put product tool endpoints under `/api/tools/*`, or register any new top-level `/api/<feature>` prefix with its capability gate in `src/lib/site-access.ts`.
- **Admin business routes (`src/routes/api/admin/*`):** use the standard `runAdminRoute('<op>', context)` thin wrapper (see `src/routes/api/admin/tasks.ts`), register path/method/explicit permission in `src/lib/admin-operations.ts`, and implement the handler under `src/server/admin/handlers/` wired in `src/server/admin/handlers.ts` (`pnpm check:contracts` enforces alignment).

上例用占位模块说明身份来源，按实际功能补齐能力、限流和参数校验。只传明确允许的字段，用户资源查询、更新和删除同时限定记录 ID、归属和有效状态。批量写入先读[原子写入](database.md#atomic-writes-money-credits-anything-multi-statement)。

后台业务接口的最小封装见 [tasks.ts](../src/routes/api/admin/tasks.ts)。操作名、方法、权限和服务端处理器一起检查，页面入口隐藏仍须验证接口拒绝访问。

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

## Adding a New Feature

1. **Need new DB tables?** Add to `src/config/db/schema.ts` (under the "Custom tables" section; shared template tables update all 3 dialect templates), follow the [schema change workflow](database.md)
2. **Create module service:** `src/modules/<feature>/service.ts` — pure single-domain business logic
3. **Need cross-module orchestration?** Put multi-module workflows (credits, tasks, moderation, notifications) in `src/server/<feature>/`
4. **Create API server route:** `src/routes/api/<feature>.ts` (update `src/lib/site-access.ts` on non-`legacy` sites; for admin routes use `runAdminRoute` + `admin-operations.ts` + `src/server/admin/handlers/`)
5. **Create page:** `src/routes/settings/<feature>.tsx` (or `admin/<feature>.tsx`, or `tools/<id>.tsx` registered in `src/product/tools.ts`) — `useQuery` + `@/lib/api-client` to fetch from the API
6. **Add translations:** add `settings.<feature>.*` (or `admin.<feature>.*`) keys to **both** `messages/en.json` and `messages/zh.json`
7. **Add nav entry:** Update the nav array in the layout `src/routes/settings/route.tsx` (or `admin/route.tsx`)
8. **Need a static page?** Add an MDX file at `src/content/pages/<slug>.{en,zh}.mdx` plus a thin route file `src/routes/(pages)/<slug>.tsx` using `staticPageRouteOptions('<slug>')` from `(pages)/-static-page.tsx`

Or use skills: `/new-module`, `/new-page`, `/new-static-page`. For work with a tracked lifecycle, start with `/new-task` and compose it with the module and page skills as needed.
