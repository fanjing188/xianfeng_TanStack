# 本地环境与配置

仅在新站首次配置时执行初始化。已有站点按[升级说明](../UPGRADING.md)操作，保留已有配置、工作 schema 和角色。

## Commands

- `pnpm dev` — Vite dev server (port 3000)
- `pnpm build` — Vite production build (always verify after changes)
- `pnpm start` — Run the production server (`node .output/server/index.mjs`)
- `pnpm db:setup` — Copy schema template based on `DATABASE_PROVIDER` (overwrites working copy)
- `pnpm db:push` — Push schema to database (development — direct sync, may lose data)
- `pnpm db:generate` — Generate SQL migration files (production — safe, reviewable)
- `pnpm db:migrate` — Run pending migrations
- `pnpm db:studio` — Drizzle Studio GUI
- `pnpm check:tasks` / `pnpm test:tasks` — check task integration and run task lifecycle tests

### First-time setup

```bash
cp -n .env.example .env.development   # then set DATABASE_PROVIDER, DATABASE_URL, AUTH_SECRET, etc.
pnpm install              # initialize a missing working schema
pnpm db:push              # authorized disposable local database only
pnpm rbac:init            # fresh local roles only, replaces seeded grants
pnpm dev                  # start dev server
```

**Env files:** copy `.env.example` → `.env.development` for local dev (gitignored). The `db:*`
loader (`scripts/with-env.ts`) and Vite (`loadEnvFiles()` called from `vite.config.ts`) both
resolve `.env.{NODE_ENV}` before `.env.local`/`.env`, so `.env.development` is the canonical local
file and server-side `process.env` is populated from it. `.env.example` is the committed template —
keep it in sync when adding a new env var to `src/config/index.ts`.

## Environment Variables

Public, client-visible vars use the `VITE_` prefix (read via `import.meta.env` on the client). Secrets stay on `process.env` (server-only). `src/config/index.ts` exposes both isomorphically via `envConfigs`.

```env
# Only VITE_ values are public
VITE_APP_URL=http://localhost:3000
VITE_APP_NAME=My App
DATABASE_PROVIDER=sqlite
DATABASE_URL=file:data/local.db
AUTH_SECRET=generate-with-openssl-rand-base64-32

# App (optional, public)
VITE_APP_DESCRIPTION=
VITE_APP_LOGO=
VITE_DEFAULT_LOCALE=en

# Recommended: encrypt admin-settings secrets (AES-256-GCM) in the config table.
# Unset = plaintext storage. Once set, keep it stable — rotating or removing it
# orphans already-encrypted values (they fall back to env values).
CONFIG_ENCRYPTION_KEY=
```

**Provider credentials live in the admin panel, not env.** Payments (Stripe/
Creem/PayPal/Alipay/WeChat), OAuth (Google/GitHub/One-Tap), email (Resend),
storage (R2), AI (Replicate/Gemini/Fal), and analytics are configured at
`/admin/settings` and stored in the `config` table (encrypted when
`CONFIG_ENCRYPTION_KEY` is set). Resolution is `{ ...envConfigs, ...dbConfigs }`
— same-named env vars still work as fallbacks, but database values win.
Keep `.env.example` minimal; don't add provider keys to it.

**Database backends on Cloudflare Workers** (chosen by `wrangler.jsonc` `vars.DATABASE_PROVIDER`):

- **D1** (`d1`, default) — zero external infra; binding `DB` in `d1_databases`
- **Postgres via Hyperdrive** (`postgresql`) — binding `HYPERDRIVE` in `hyperdrive`; `src/core/db/postgres.ts` reads `connectionString` from the Workers env stashed on `globalThis.__CF_ENV__` by `src/server.ts`. `vite.config.ts` reads `vars.DATABASE_PROVIDER` at build time and keeps the matching driver in the Worker bundle (the others are stubbed). Schema/RBAC/admin scripts talk to the real Postgres directly (`DATABASE_URL`), never through Hyperdrive. Setup: `npx wrangler hyperdrive create <name> --connection-string="postgres://..."`, then fill the binding in `wrangler.jsonc` (template comments show the exact shape).

## Cloud Sandbox Notes (ShipAny Code / e2b)

For e2b preview use port 3000 and verify the sandbox proxy origin and auth settings before testing. Check actual browser and account availability. Use an authorized test account and keep credentials private. Follow the [schema change workflow](database.md) even in a sandbox.
