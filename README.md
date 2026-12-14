# xianfeng_Tanstack

从已有产品需求创建浏览器工具、服务端工具或 AI 与付费产品。直接复制[建站任务提示词](docs/tool-development.md#从一条需求开始)。让 Agent 完整阅读 [AGENTS.md](AGENTS.md)，再按[开发导航](docs/README.md)补充专题流程。无需全局 Skill。已有项目请先看[升级说明](UPGRADING.md)。

A TanStack Start SaaS template for agent-driven development. Pre-wired business logic (payments, credits, subscriptions,
auth, RBAC, i18n, CMS) with minimal UI — you build your product pages on top.

## Quick Start

需要配置服务时，可直接交代“为当前项目检查并完成必要配置，使用已授权的管理接口和浏览器，只在需要我验证身份、决定方案或补充授权时联系我”。Agent 按[自主配置流程](docs/agent-configuration.md)执行，浏览器操作取决于当前环境可用的工具和权限。

- **创建新站**。提供名称与已有需求，按[五阶段流程](docs/tool-development.md)选择最小预设。在母模板运行 `pnpm site:create --help` 查看参数。示例预览命令为 `pnpm site:create --name tiny-tools --example unit --dry-run`。light 与 server 默认免数据库、免登录。
- **修改已有站点**。在子站使用 `pnpm site:doctor` 查看工程准备情况。按[任务导航](docs/README.md)直达相关功能。需要接入服务时按[配置引导](docs/configuration-guide.md)补齐并联调。
- **同步母模板**。在子站运行 `pnpm template:status`，按[升级说明](UPGRADING.md)核对差异及配置。

手动安装原始 SaaS 演示或初始化新数据库见[本地环境](docs/setup.md)。已有站点保留原配置、角色及工作 schema。

## Features

- **Auth** — Email/password, Google/GitHub OAuth and Google One Tap via better-auth
- **Payment** — Stripe, Creem, PayPal, Alipay, WeChat Pay: checkout, subscriptions, webhooks, refunds, coupons. Every grant is atomic and idempotent
- **Credits** — FIFO consumption, expiration, auto-grant on signup, refunds
- **Guest posts** — Paid articles: authors pay to submit, admins approve, request changes or reject with a refund; published with sponsored links
- **Support tickets** — User tickets with a floating support button and an admin inbox
- **AI** — Provider integrations with credit settlement and optional moderation
- **[Task center](docs/task-system.md)** — Registered task types, progress, redacted events and separate rejected requests
- **RBAC** — Roles, permissions, wildcard matching, admin management
- **Agent API** — Scoped admin tokens, an MCP server and an audit log, so agents can run the back office
- **API keys & invite codes** — Key CRUD + validation; trial invite codes with batch generation
- **CMS & blog** — Categories and posts, Markdown blog, MDX static pages
- **Bot notifications** — Telegram / Feishu / WeCom messages for payments, tickets and guest posts
- **i18n** — English + Chinese via Paraglide JS, locale-aware routing (`/zh` prefix)
- **Appearance** — Optional admin-controlled color themes, font, size, sidebar layout and light/dark
- **Database** — SQLite, PostgreSQL, MySQL, Turso and Cloudflare D1 via Drizzle ORM
- **Deploy anywhere** — Node server, or Cloudflare Workers with D1 or Postgres via Hyperdrive
- **All code self-contained** — no external packages for business logic

## Tech Stack

- TanStack Start (Vite 8 + nitro, React 19, TypeScript)
- TanStack Query, Form, and Table for data, forms, and tables
- shadcn/ui v4 (Base Nova style, Tailwind CSS 4)
- better-auth + Drizzle ORM
- Paraglide JS for i18n

## Project Structure

```
src/
├── core/           # Infrastructure (db, auth, payment, email, storage, ai, notify, i18n)
├── modules/        # Business logic (payment, credits, subscriptions, guest-posts, apikeys, rbac, ...)
├── config/         # Env, DB schema templates, pricing catalog, feature defaults
├── routes/         # File-based routes (locale-free paths; /zh prefix via router rewrite)
│   ├── settings/   # User center
│   ├── admin/      # Admin panel
│   └── api/        # Server routes (REST endpoints)
├── server/         # Server-only helpers shared by routes (admin ops, payment, ...)
├── blocks/         # Page sections that read i18n (disposable demo content)
├── components/     # Reusable UI, content via props (durable)
├── content/        # MDX static pages and blog posts
├── hooks/          # Shared react-query hooks
└── lib/            # Utilities (api-client, query-client, hash, resp, rate-limit, ...)

messages/{en,zh}.json    # Translation source (flat dot-keyed)
project.inlang/          # Inlang project config
src/paraglide/           # Compiled messages + runtime (gitignored, generated)
```

## User Center & Admin Panel

The user center (`/settings`) has profile, credits, billing, payments, API
keys, support tickets and guest posts. Optional pages can be switched off at
Settings → Users.

The admin panel defaults to `/admin`. The task center uses the configured panel path plus `/ai-tasks`.

| Section  | Pages                                                                                       |
| -------- | ------------------------------------------------------------------------------------------- |
| Overview | Stats and conversion funnel                                                                 |
| Users    | Users (with activity timeline), Invite Codes, Roles, Permissions                            |
| Billing  | Payments, Subscriptions, Credits                                                            |
| Content  | Categories, Posts, Guest Posts, Tickets                                                     |
| Tasks    | Accepted runs, anomalies, event history and rejected requests                               |
| Agent    | Agent accounts, tokens and audit log                                                        |
| Settings | General, Users, Auth, Payment, Email, Storage, AI, Analytics, Ads, Customer Service, Notify |

Provider credentials live in admin Settings (encrypted at rest when
`CONFIG_ENCRYPTION_KEY` is set), not in env files.

## Commands

| Command             | Description                                            |
| ------------------- | ------------------------------------------------------ |
| `pnpm check:guides` | Check repository guidance and skill links              |
| `pnpm check:tasks`  | Check task definitions and writes                      |
| `pnpm test:tasks`   | Test task lifecycle                                    |
| `pnpm dev`          | Start Vite dev server (port 3000)                      |
| `pnpm build`        | Production build                                       |
| `pnpm start`        | Run the production server                              |
| `pnpm db:setup`     | Overwrite working schema from the selected template    |
| `pnpm db:push`      | Sync an authorized disposable development database     |
| `pnpm db:generate`  | Generate migration SQL (production)                    |
| `pnpm db:migrate`   | Run migrations (production)                            |
| `pnpm db:studio`    | Drizzle Studio GUI                                     |
| `pnpm rbac:init`    | Seed a fresh authorized database only                  |
| `pnpm rbac:assign`  | Assign role to user                                    |
| `pnpm admin:token`  | Manage agent tokens; `sync-permissions` after upgrades |
| `pnpm cf:deploy`    | Build and deploy to Cloudflare Workers                 |

[Docker image publishing with GitHub Actions and Google Cloud Build](docs/container-build.md).

## Repository skills

| Skill                      | What it does                                                                       |
| -------------------------- | ---------------------------------------------------------------------------------- |
| `/quick-start`             | Build a complete SaaS from a brief or reference URL                                |
| `/clone-website`           | Rebuild an existing website on this template                                       |
| `/new-task`                | Integrate tracked work into the shared lifecycle                                   |
| `/xianfeng-tanstack-admin` | Inspect site operations through the [admin API](docs/admin-agent.md)               |
| `/new-module`              | Create a backend module (service + API)                                            |
| `/new-page`                | Create a dashboard page with API wiring + nav entry                                |
| `/new-static-page`         | Create an MDX content page (legal, about, FAQ)                                     |
| `/design-theme`            | Restyle the palette and fonts                                                      |
| `/generate-image`          | AI-generate a decorative image for a page                                          |
| `/security-scan`           | Check the diff for secrets and vulnerabilities before a commit                     |
| `/launch-audit`            | Product, UI, on-page SEO, copy, business, performance, security and release checks |
| `/deploy-cloudflare`       | Deploy to Cloudflare Workers (D1 or Postgres + Hyperdrive)                         |

Agent guidance lives in [AGENTS.md](./AGENTS.md); upgrade steps for existing
projects in [UPGRADING.md](./UPGRADING.md).

## Environment Variables

按[本地环境](docs/setup.md)选择预设对应的参数。公开值见 [.env.example](.env.example)，数据库及认证变量按启用能力准备。供应商配置和测试见[配置引导](docs/configuration-guide.md)。

## License

This is proprietary software. See [LICENSE](./LICENSE) for the full license agreement.
