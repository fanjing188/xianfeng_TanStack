# 模块与服务端接口

## Module System

Every module in `src/modules/` is a **standalone service file** that:

- Imports only from `@/core/`, `@/config/`, `@/lib/`, or `drizzle-orm`
- Exports pure functions (no React, no route handlers)
- Can be deleted without breaking other modules

### How modules connect to routes

```
User Request → API Route (src/routes/api/*) → Module Service (src/modules/*) → Database
```

API routes are thin server-route wrappers — they check auth, parse params, call the service, return JSON.

### Module dependency rules

- Modules depend on `core/`, `config/`, `lib/`, and `drizzle-orm` — never on other modules' internals
- Exception: `payment/service.ts` calls `credits/` and `subscriptions/` because payment success triggers credit granting and subscription creation.
- `ai-tasks/service.ts` calls `credits/` for consumption/revocation.
- `payment/service.ts` also calls `notify/` to push a bot message (Telegram/Feishu/WeCom, configured in the admin Notify tab) after a paid order commits. Channel senders live in `@/core/notify`.
- `payment/service.ts` calls `guest-posts/` (`planGuestPostFulfillment`, `planGuestPostRefund`) so a paid guest post order publishes its article, and a refund takes it down, in the same atomic write.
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
import { respData, respErr } from '@/lib/resp';

async function GET({ request }: { request: Request }) {
  const auth = getAuth();
  const session = await auth.api.getSession({ headers: request.headers });
  if (!session?.user) return respErr('Unauthorized');
  // call module service...
  return respData(result);
}

export const Route = createFileRoute('/api/<feature>')({
  server: { handlers: { GET } },
});
```

Dynamic params: `$provider.ts` → `params.provider`. Catch-all: `$.ts`. better-auth mounts at `src/routes/api/auth/$.ts` via `auth.handler(request)`. `respData`/`respErr`/`respPage` are unchanged, from `@/lib/resp`.

## Adding a New Feature

1. **Need new DB tables?** Add to `src/config/db/schema.ts` (under the "Custom tables" section), follow the [schema change workflow](database.md)
2. **Create module service:** `src/modules/<feature>/service.ts` — pure business logic (unchanged)
3. **Create API server route:** `src/routes/api/<feature>.ts` — `createFileRoute(...)` with `server.handlers`, calling the service (unchanged)
4. **Create page:** `src/routes/settings/<feature>.tsx` (or `admin/<feature>.tsx`) — `useQuery` + `@/lib/api-client` to fetch from the API
5. **Add translations:** add `settings.<feature>.*` (or `admin.<feature>.*`) keys to **both** `messages/en.json` and `messages/zh.json`
6. **Add nav entry:** Update the nav array in the layout `src/routes/settings/route.tsx` (or `admin/route.tsx`)
7. **Need a static page?** Add an MDX file at `src/content/pages/<slug>.{en,zh}.mdx` plus a thin route file `src/routes/(pages)/<slug>.tsx` using `staticPageRouteOptions('<slug>')` from `(pages)/-static-page.tsx`

Or use skills: `/new-module`, `/new-page`, `/new-static-page`. For work with a tracked lifecycle, start with `/new-task` and compose it with the module and page skills as needed.
