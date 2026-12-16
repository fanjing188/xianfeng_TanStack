# 本地环境与配置

仅在新站首次配置时执行初始化。已有站点按[升级说明](../UPGRADING.md)操作，保留已有配置、工作 schema 和角色。

## 先按预设分流

新站按[建站流程](tool-development.md)创建，默认目录在 `~/Desktop/Projects/Commercial/` 下。创建脚本已生成开发环境时无需重新复制示例。运行 `pnpm site:doctor` 查看工程状态。已有站先核对目标环境和方言，不重置配置。

- light 和 server 核对公开名称、地址、描述与实际语言。两者默认无需登录或数据库，跳过手动建库、权限初始化和后台配置。server 用受控服务端环境管理所需接口密钥。
- saas 或使用数据库的旧站按[数据库手册](database.md)准备连接、认证与权限。仅授权的新建 SQLite 站可以在创建时使用 `--init-db`。已有库和自定义角色不能按新站初始化。
- 第三方服务、密钥管理和联调走[配置引导](configuration-guide.md)。安装生成工作 schema 不代表已创建数据库表。

## Commands

- `pnpm dev` — Vite dev server (port 3000)
- `pnpm build` — Vite production build (always verify after changes)
- `pnpm start` — Run the production server (`node .output/server/index.mjs`)
- `pnpm db:setup` — Copy schema template based on `DATABASE_PROVIDER` (overwrites working copy)
- `pnpm db:push` — Push schema to database (development — direct sync, may lose data)
- `pnpm db:generate` — Generate SQL migration files (production — safe, reviewable)
- `pnpm db:migrate` — Run pending migrations
- `pnpm db:studio` — Drizzle Studio GUI
- `pnpm check:tasks` / `pnpm test:tasks` — check task integration and run task & guest-access tests
- 更多验证与门禁命令见[最短验证路径](README.md#最短验证路径)（`pnpm verify:fast`、`pnpm verify:product`、`pnpm check:guides`、`pnpm check:contracts`、`pnpm design:check`）。

### 手动初始化全新本地 SaaS 演示

仅限已获授权的空白、可丢弃本地环境。先确认连接实际指向目标本地库，若有现存数据、工作 schema 或角色，停止初始化并核对差异。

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
# Only when database and authentication are enabled
DATABASE_PROVIDER=sqlite
DATABASE_URL=file:data/local.db
AUTH_SECRET=  # generate a unique secret in the protected environment

# App (optional, public)
VITE_APP_DESCRIPTION=
VITE_APP_LOGO=
VITE_DEFAULT_LOCALE=en

# Recommended: encrypt admin-settings secrets (AES-256-GCM) in the config table.
# Unset = plaintext storage. Once set, keep it stable — rotating or removing it
# orphans already-encrypted values (they fall back to env values).
CONFIG_ENCRYPTION_KEY=
```

**For database-backed sites, configure supported providers in the admin panel.** Payments (Stripe/
Creem/PayPal/Waffo/Alipay/WeChat), OAuth (Google/GitHub/One-Tap), email (Resend/Cloudflare Email),
storage (R2/S3), AI (Replicate/Gemini/Fal/Kie/APIMart), content moderation, bot notifications, and analytics are configured at
`/admin/settings` and stored in the `config` table (encrypted when
`CONFIG_ENCRYPTION_KEY` is set). Resolution is `{ ...envConfigs, ...dbConfigs }`
— same-named env vars still work as fallbacks, but database values win.
Keep `.env.example` minimal; don't add provider keys to it.

**Database backends on Cloudflare Workers** (chosen by `wrangler.jsonc` `vars.DATABASE_PROVIDER`):

- **D1** (`d1`, default) — zero external infra; binding `DB` in `d1_databases`
- **Postgres via Hyperdrive** (`postgresql`) — binding `HYPERDRIVE` in `hyperdrive`; `src/core/db/postgres.ts` reads `connectionString` from the Workers env stashed on `globalThis.__CF_ENV__` by `src/server.ts`. `vite.config.ts` reads `vars.DATABASE_PROVIDER` at build time and keeps the matching driver in the Worker bundle (the others are stubbed). Schema/RBAC/admin scripts talk to the real Postgres directly (`DATABASE_URL`), never through Hyperdrive. Setup: `npx wrangler hyperdrive create <name> --connection-string="postgres://..."`, then fill the binding in `wrangler.jsonc` (template comments show the exact shape).

## Cloud Sandbox Notes (e2b)

For e2b preview use port 3000 and verify the sandbox proxy origin and auth settings before testing. Check actual browser and account availability. Keep the preview URL and trusted origins consistent with the environment. Use an authorized test account and keep credentials private. When an OAuth redirect is unsupported on the proxy, verify a supported sign-in method and mark OAuth unverified until tested on its registered domain. Follow the [schema change workflow](database.md) even in a sandbox.
