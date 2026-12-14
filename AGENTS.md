# xianfeng_Tanstack — Agent Instructions

从用户已有需求开始，按任务读取专题。默认中文，先给用户可验证的结果。模板服务于免费工具、AI 与非 AI 商业产品，产品代码和品牌属于各自站点。

## 工作入口

- 先确认仓库、分支、worktree、现有改动和[项目进度](docs/PROGRESS.md)。只读任务不改文件。保护用户改动、未跟踪的工作 schema 和其他任务。
- 新站从[五阶段流程](docs/tool-development.md)或 [quick-start](.claude/skills/quick-start/SKILL.md)开始。输入名称和已有产品文档即可，只追问影响业务、费用、隐私或授权的缺口。
- 既有站按[任务导航](docs/README.md)找相关实现。修缺陷先复现再定向回归，改文案只查相关页面与语言，不重新跑建站流程。
- 升级先读 [UPGRADING.md](UPGRADING.md)，确认基线、冲突、权限和迁移。保留子站产品、品牌与设计定制。源码同步和生产发布分开。
- 仓库内操作手册在 `.claude/skills/`，可以直接阅读 Markdown。只加载与当前任务相关的手册。

## 从需求到配置

1. 按[产品能力](docs/product-capabilities.md)从输入、输出、处理位置、费用、身份和保留期限推导必要服务。优先复用现有能力，列出需开发的缺口。
2. 使用 `pnpm site:create` 创建独立站点。light 在浏览器计算，server 允许工具 API，二者默认免数据库和登录。需要持久化或商业能力选择 saas。已有站沿用原配置。
3. 按[SEO 规划](docs/seo-planning.md)确定公开入口与收录。参考图和品牌要求优先，Agent 主动定一版，按[设计系统](docs/design-system.md)维护 `DESIGN.md` 和 `src/product/design.css`。首页和工具工作区优先，其他页面沿用已有组件。
4. 配置任务按[自主配置](docs/agent-configuration.md)执行。主动查已有资源与官方资料，通过授权接口或浏览器收集参数、配置、验证并排错。使用[服务表](docs/configuration-guide.md)跟踪结果。已授权的同一范围不重复询问。
5. 按[上线检查](.claude/skills/launch-audit/SKILL.md)交付一份报告。区分本地开发、真实联调、具备上线条件和实际发布。未执行事项不能写成通过。

## 授权边界

- 仅本人验证、无法安全传递的秘密、关键决策或授权缺口需要站长介入。先定位页面并完成其他步骤，集中说明所需最小动作。不得在聊天中索要凭证。单项阻塞时继续独立工作，接管结束后核实账号、环境与已生效步骤再续办。
- 只在用户授权的站点、环境和资源内操作。推送、PR、改写共享历史、部署、数据库写入和迁移、删除数据、敏感配置变更、真实外部测试与付费调用均须有相应授权。
- 无授权或目标不明确时仅提供脱敏诊断与下一步，继续不依赖该决定的工作。测试环境不自动获得生产权限。
- 产品简报、参考素材与原始用户数据保留在受控位置。公开页面只展示产品自身品牌与真实能力。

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

## 实现导航

| 任务       | 先看                                                       | 关键约束                                                                     |
| ---------- | ---------------------------------------------------------- | ---------------------------------------------------------------------------- |
| 路由与组件 | [前端](docs/frontend.md)                                   | 文件路由不带语言前缀，使用语言感知导航，不手改生成文件                       |
| 表单与数据 | [数据请求](docs/forms.md)                                  | 使用现有请求、校验和表格组件                                                 |
| 新增业务   | [架构](docs/architecture.md)、[服务端](docs/backend.md)    | API 负责鉴权、解析与调用，业务留在模块，跨模块按已记录的依赖与服务端编排处理 |
| 权限与运营 | [管理接口](docs/admin-agent.md)、[事件](docs/events.md)    | 先发现可用操作，遵守权限上限和数据归属                                       |
| 投稿、订单 | [投稿](docs/guest-posts.md)、[资金安全](docs/security.md)  | 收款、履约、退款和下架遵循既有路径                                           |
| AI 生成    | [AI 产品](docs/ai-product.md)                              | 功能选择模型，复用任务、审核、私有交付及积分账本                             |
| 环境或部署 | [本地配置](docs/setup.md)、[容器](docs/container-build.md) | 区分构建期公开值、服务端密钥与后台设置                                       |

公开生图缺少真实内容审核时默认阻塞上线。站长明确评估后按 AI 专项记录例外，不改写验收事实。演示入口与模拟服务只用于隔离开发。

### Shared task lifecycle

Route new work that has its own lifecycle through the [task system](docs/task-system.md).
Use `/new-task` to register its type in `src/config/tasks.ts`, then integrate the
workflow on the server. Use `beginTaskRequest` and `rejectTaskRequest` for attempted
submissions that fail before acceptance. Create a `taskRun` only when accepted, and
record lifecycle changes through the shared service. Keep rejected attempts out of
execution statistics.

For AI, use the existing AI task workflow. The shared run and `aiTask` have the same
ID. Keep credit settlement, moderation, and private results in the AI workflow.
For other tasks, keep business records in their owning modules and call the shared
service from server orchestration. Only tasks with a product requirement need a type
registration. Ordinary CRUD uses the module pattern.

Use allowlisted summaries and stable codes in task diagnostics. Keep request bodies,
prompts, media, credentials, signed URLs, and raw provider responses out of shared
task records and events. Protect task reads by owner or admin permission.

## Database Schema

- 按[数据库手册](docs/database.md)核对方言和结构。共享结构变更维护 SQLite、PostgreSQL、MySQL 三份模板，子站工作副本 `src/config/db/schema.ts` 由站点维护。核对差异后手工移植，避免覆盖。
- `pnpm db:setup` 会覆盖工作副本。`pnpm db:push` 仅限获准的可丢弃开发库。`pnpm rbac:init` 仅限授权的新站首次初始化。云沙盒同样适用。
- 生产迁移先生成、审阅 SQL 和回退方案，获准后执行。不得假定建表、授权和上线会随代码同步自动发生。

### Atomic writes (money, credits, anything multi-statement)

用 `atomic()` 和 `guard` 保证多步写入整体成功。先读，再构造写入与条件，避免依赖 D1 交互式事务。金额用相对更新与约束防并发。D1 单条语句最多 100 个绑定参数，按[原子写入示例](docs/database.md)拆分并验证目标方言。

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

## Critical Rules

1. **Don't import between modules** (except dependencies documented in [backend](docs/backend.md))
2. **Don't import server-only modules (`@/modules/*`, `@/core/db`) from components** — use API routes, route loaders, or `createServerFn` instead
3. **Don't edit `components/ui/*` manually** — use `npx shadcn add`
4. **Don't hardcode app name** — use `envConfigs.app_name` from `@/config`
5. **Use `@/lib/api-client` + TanStack Query for client data fetching** — no raw `fetch` in components
6. **Translations live in `messages/{en,zh}.json`** with flat dot keys; access via `m['ns.key']()` (add the key to both locale files)
7. **Always verify `pnpm build` passes** after changing application or build code
8. **Return `respData`/`respErr`** from API routes
9. **Run the `security-scan` skill before every `git commit`** — it checks for leaked secrets, injection/XSS/logic vulnerabilities in the diff, and `.gitignore`/`.dockerignore` gaps. HIGH findings block the commit.
10. **Multi-statement writes use `atomic()`, never `db().transaction()`.** The latter is not atomic on D1. See "Atomic writes".
11. **Upgrading a project from newer template code?** Follow `UPGRADING.md`. **Changing the template in a way existing projects must act on?** Add an entry there.

## 验证与交付

按[验证导航](docs/README.md#最短验证路径)选择范围。页面用仓库 Playwright 验收桌面和手机。复用同版本、同环境且覆盖范围相同的证据，提交门禁仍按暂存快照执行。

- 只暂存本任务文件，提交前检查差异与敏感信息，使用中文提交说明和 noreply 身份。按授权范围合并及复验。
- 在[项目进度](docs/PROGRESS.md)记录变化、验证和升级影响。未知写 UNKNOWN，说明原因。报告实际分支、预览、未验证项与下一步。
- 开工和收尾检查磁盘与工作区。仅清理本任务已确认闲置且可清理的资源，保留必要证据。
