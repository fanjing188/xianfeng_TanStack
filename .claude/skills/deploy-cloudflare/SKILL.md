---
name: deploy-cloudflare
description: Prepare and deploy this project to Cloudflare Workers using Nitro and Wrangler, including D1 or Postgres/Hyperdrive setup, schema, secrets, RBAC, and verification within the authorized scope.
argument-hint: "[--db=postgres] [--admin-email=X | --admin=X] [--domain=X] [--rotate-secrets] [--force-rbac]"
user-invocable: true
---

# Deploy to Cloudflare Workers — $ARGUMENTS

先核对站点、源码版本、Cloudflare 账号与 Worker、数据库及环境。沿用[自主配置](../../../docs/agent-configuration.md)和已有授权。只有明确授权覆盖的写操作才执行，包括创建或绑定资源、迁移、权限初始化或授予、增改或轮换密钥、切换域名、发布、再次发布和回滚。一次明确授权可覆盖多项列清目标与影响的操作，已经覆盖的事项直接继续。仅请求了解流程、登录 Cloudflare、调用技能、给出参数或泛称“重新发布”不能补足其他操作的授权。

目标、操作或影响范围改变时，只就新增部分确认。授权不足时继续只读检查和本地准备。保留既有数据库、角色、密钥与工作配置，已有站点先读[升级说明](../../../UPGRADING.md)。若用户指定 `xianfeng-deploy`，发布与回滚同时遵循该流程。复用[发布准备](../launch-audit/SKILL.md#8-发布准备-readiness)的验收证据。报告公开 URL、资源标识、版本和密钥名，禁止输出密钥、连接串、密码及原始敏感日志。

## Phase 0: Preflight

- 查分支、工作区、磁盘、Node、pnpm、项目锁定的 Wrangler 版本和 `cf:deploy`。仓库的 `wrangler.example.jsonc` 是模板。只在缺失且需要时生成未跟踪的 `wrangler.jsonc`，保留已有文件和 `schema.ts` 定制，不改生成的 `.output/**` 或 `.wrangler/**`。
- 用 `pnpm exec wrangler whoami` 核对授权账号，已有会话直接使用。缺少会话时通过 `pnpm exec wrangler login` 走浏览器授权，凭据由用户在安全界面处理。授权后复查账号 ID。
- 运行 `pnpm build` 和 `pnpm exec tsc --noEmit`。检查目标版本和已启用能力的本地验收，构建失败先解决。

## Phase 1: Compatibility

`wrangler.jsonc` 的 `vars.DATABASE_PROVIDER` 决定 Worker 打包时保留的数据库驱动。查 `src/server.ts` 的 Workers 环境注入，D1 的 `src/core/db/d1.ts` 应读取 `DB` 绑定，Postgres 走 `src/core/db/postgres.ts` 的 `HYPERDRIVE` 绑定。保留模板固定的 `compatibility_date` 和 `nodejs_compat`。本地磁盘上传兜底无法在 Workers 使用，有上传功能的站点须在受权范围验证 R2 等兼容存储。

| 后端 | 配置与执行路径 |
| --- | --- |
| D1（`d1`） | `d1_databases` 绑定 `DB`，`migrations_dir` 设为方言对应的目录（模板默认 `drizzle`）。使用 Wrangler D1 迁移及 SQL。 |
| PostgreSQL via Hyperdrive（`postgresql`） | `hyperdrive` 绑定 `HYPERDRIVE`。迁移、RBAC 和管理员脚本独立直连实际 PostgreSQL。 |

已有站点保留已确认的后端和资源 ID。新数据库站默认用 D1，用户指明 Postgres、Neon、Supabase 等或使用 `--db=postgres` 时走 Phase 3-PG。无数据库能力的站点跳过建库、迁移和 RBAC。

## Phase 2: Inventory

在已授权访问的账号内并行只读核对以下项目，后续写操作沿用确切目标。

- 用 `pnpm exec wrangler deployments list` 记录当前 Worker、已部署版本及可回退版本。确认现有路由、正式域名和 workers.dev 子域。用 `pnpm exec wrangler secret list` 读密钥名称。
- D1 用 `pnpm exec wrangler d1 list` 按 ID、名称与账号比对真实绑定，识别模板占位。查本地迁移文件和 journal，用 `pnpm exec wrangler d1 migrations list <db> --remote` 查未应用迁移，按名称、顺序及远端记录对账。Postgres 用 `pnpm exec wrangler hyperdrive list` 核对绑定 ID，并对实际 PostgreSQL 做只读账本与 schema 核对。
- 只读查询数据库内的站点业务表、任务表、`role`、`permission`、`role_permission`、有效 `super_admin` 绑定。角色无记录、角色表不存在、连接失败和无权读取分别标记。查询失败或资源归属不明时为 UNKNOWN，不能据此重建资源或初始化角色。
- 汇总当前版本、首次或增量、资源名和 ID、待迁移文件、权限差异、密钥名及 URL。缺少现网版本不能证明库是全新。已有资源优先复用。

## Phase 3: D1 first-time setup

明确获准创建且只读核对确认不存在时，用 `pnpm exec wrangler d1 create <db>` 创建。把确切 ID 填入 `wrangler.jsonc` 工作副本的 `d1_databases`，核对 `DB`、名称、`vars.DATABASE_PROVIDER` 和迁移目录。创建与迁移分别按授权判断，已有库直接进入迁移对账。

## Phase 3-PG: Postgres + Hyperdrive

1. 复用已有 Hyperdrive。缺失且获准时，通过 Cloudflare 安全配置界面或受控接口用授权秘密来源建立 Hyperdrive，使用直连 PG URL，核对 TLS、访问许可和服务端连通性。SaaS 对订单与余额等有读一致性要求时关闭 Hyperdrive 查询缓存，仍可使用连接池。
2. 在工作副本配置 `vars.DATABASE_PROVIDER: "postgresql"`，绑定 `HYPERDRIVE` 与已核对的 ID，避免同时配置无关 D1。运行时优先使用绑定。确需 `DATABASE_URL` 作为无 Hyperdrive 的后备时，只能以已授权的 Worker Secret 注入。
3. 以受保护环境注入直连 PG 所需的 `DATABASE_PROVIDER` 和 `DATABASE_URL`，比对实际目标。保留站点现有 schema 和已有迁移目录。仅无定制的新站可按[数据库手册](../../../docs/database.md)用 `pnpm db:setup` 初始化对应方言。已有其他方言的迁移另行保护和梳理，避免覆盖原文件或在已有库重新生成整套历史。
4. `pnpm db:generate` 只生成本地变更。使用 Phase 4 的迁移审核与授权流程，执行写入时用 `pnpm db:migrate` 直连 PG，再读回。Phase 4.5 的角色检查仍适用，获准的全新空白库用 `pnpm rbac:init` 直连 PG，已有站点走权限增量。
5. 直接创建或提升管理员按 Phase 9，使用真实 PG 连接而非 Hyperdrive。其余密钥、URL、发布与验证步骤相同。

## Phase 4: Schema migrations

核对方言和站点 schema，在本地生成或复用现有迁移，逐项核查计划、SQL、备份与恢复路径。若 drizzle-kit 需要 TTY 来解决列冲突，按已确认的字段迁移方案处理。逐个对照实际未应用记录，不能靠两边数量相同推断无变化。已有待执行 SQL 涉及删改数据或影响大时先列明影响与回退限制。任务表与权限分别验证。

取得目标库和具体迁移计划的授权后，D1 用 `pnpm exec wrangler d1 migrations apply <db> --remote`（PG 用 Phase 3-PG）。待执行清单为空且实际结构相符时跳过。核对迁移后账本、表和关键索引。禁止将开发用 `db:push` 指向已有库。

## Phase 4.5: RBAC

- 已有站点按[升级说明](../../../UPGRADING.md)只补缺失权限定义，按职责显式分配，保留现有角色与授权。待核对的局部缺失或先前失败按增量修复。即使传入 `--force-rbac`，也不得用 `rbac:init` 重置既有角色。
- 只对已确认空白且获准的全新目标做初始化。D1 使用隔离 `--persist-to` 目录，先用 `pnpm exec wrangler d1 migrations apply <db> --local --persist-to <dir>` 初始化一次性本地 D1。按绑定 ID 定位并核对该目录对应的 SQLite 文件，禁止复用其他项目或任意第一个文件。运行 `pnpm rbac:init` 时让受保护环境指向该本地 SQLite 库。
- 用 `sqlite3` 从专用本地库仅导出 `role`、`permission`、`role_permission` 插入数据，审查外键和行数，在目标再次确认无旧角色、权限及 grants 后用 `pnpm exec wrangler d1 execute <db> --remote --file=<reviewed-sql-file>` 写入。保存经授权的必要证据，按任务清理临时产物。核查远端权限码和角色映射。PG 在已核实空白时使用 Phase 3-PG，不对已有角色调用初始化。

## Phase 5: Secrets

只配置已授权的名称与用途。已有密钥名保留，必要的替换按单项授权和恢复计划办理。开发密钥、占位符禁止用于生产。首次启用认证可从授权安全来源注入唯一的 `AUTH_SECRET`，或在安全环境中用 `openssl rand -base64 32` 生成后直接送至密钥接收端。已有认证密钥变化要考虑会话失效。

设置系统启用加密时保持 `CONFIG_ENCRYPTION_KEY` 稳定。轮换前核对加密旧值的可恢复路径和迁移方案，再获准实施，避免让旧设置失去可读性。Stripe、邮件、存储、AI 和 OAuth 凭据优先用已有后台设置，环境回退按明确授权逐项加入。

凭据输送用 Cloudflare 安全配置界面、受控接口或安全标准输入，禁止放在命令行参数、版本库、公开 vars 或日志。Wrangler `secret put` 可能立即部署新版本，缺 Worker 时可能创建 Worker，必须先核对目标和授权是否覆盖这些副作用。发布前核对最终使用哪个版本及所需密钥，别将准备完成视为已上线。

## Phase 5.5: Production URL

核对 Cloudflare 账号内的有效 zone、Worker 当前域名或 workers.dev 子域，优先在首次发布前取得实际 URL。域名不明确时只确认站长的选择。若指定自有域名且授权覆盖路由变更，设置 `routes[].pattern` 与 `custom_domain: true`。切换到默认 workers.dev 时明确哪些 routes 被移除。域名不变则保留现有路由配置。

公开 `VITE_APP_URL`、`VITE_APP_NAME` 按实际产品同时写入 `.env.production` 与 `wrangler.jsonc` 的 `vars`。既要保证 Vite 构建值正确，也要保证运行期 fallback、认证来源、回调与 canonical 一致。尚需首次引导发布来确定真实 URL 时，提前说明临时状态和可能需要的第二次发布，让授权明确覆盖对应次数与变更。

## Phase 6: Deploy

记录待发布源码、Worker / 账号、正式域名、数据库及已核对的迁移、RBAC、密钥名和可回退版本。具备该版本和目标的发布授权后使用 `pnpm run cf:deploy`。它先加载 `.env.production`，再以 `NITRO_PRESET=cloudflare_module` 构建，并由 Wrangler 读生成配置部署。通过产物和回执核对构建使用的公开 URL、Worker 名称、账号和实际版本。禁止手改生成配置。发布失败或回执不明时先查询已部署版本，检查是否已发生变更再决定下一步。

## Phase 7: Correct baked URL and redeploy

对照实际访问地址和已发布的构建配置。若 URL 不一致，先确定正确目标，协调两份工作配置、认证来源、回调和 canonical。再次发布只在既有授权已覆盖这次修正部署时继续，否则仅确认该次发布。仍使用 `pnpm run cf:deploy` 并取回执。无需改动时跳过。

## Phase 8: Verify and rollback

在获准目标做只读冒烟。访问首页和 `/api/config/public`，核对 HTTP、实际语言元数据及预期公开开关。若已配置支付、OAuth 等但返回只有默认字段，检查 `config` 表、D1 或 Hyperdrive 绑定及 `wrangler tail` 的脱敏 `[config]` 诊断，排错结束即停止 tail。全新站尚未配置后台项目时默认字段符合预期。真实支付、外部调用与生产写入按各自授权处理。

失败时报告当前版本和影响，按站点预先核对的方案与[数据库手册](../../../docs/database.md)判断应用能否回退、数据是否前向兼容。获准且目标明确时用 Wrangler 或控制台恢复已知良好版本，并重新验收。数据库、域名和密钥的回退分别按授权核对，应用回退不会自动恢复这些变化。

## Phase 9: Optional first super_admin

已有有效管理员且没有新的明确授权时跳过。每次授予都需要确认目标账号与角色。优先用现有正常注册并通过验证的正式账号。

- **9.A 新建账号（`--admin-email`）。** 首选站长在正式站走安全注册、验证与登录，再按 9.B 提升。确有授权须在全新安装直接创建已核实归属的账号时，沿用认证服务的凭据哈希与账号结构，使用受控本地输入。当前 `init-rbac.ts` 的遗留密码参数会把密码放在进程参数中，并重写种子角色权限。已有库禁用此路径。直接创建时，在受控本地过程通过隐藏输入或受保护的标准输入读取密码，使用项目认证的 `hashPassword` 生成哈希，按当前 schema 编排用户和 credential 记录的原子写入。只接入已确认归属的全新账号，重试前读回，禁止覆盖已有用户及其密码。安全路径尚未具备时使用站长正常注册。D1 若通过隔离 SQLite 准备数据，仅检查并导入该用户及其 credential 记录，禁止导出其他账号或全部权限表。用户和账号作为一组写入，再按目标库实际 ID 授权，清理本次专用的敏感产物须遵照授权。
- **9.B 提升已有账号（`--admin`）。** 先只读核对唯一账号 ID、已验证邮件、账号类型、目标库的 `super_admin` 角色 ID 和有效授权。PG 对未授予的账号用仓库支持的 `pnpm rbac:assign --email=<email> --role=super_admin`，使用受保护的 PG 连接。D1 使用按目标库核对过的用户和角色 ID 构造已审核 SQL，以参数化或严格校验值插入 `user_role`，并用原子条件避免重复授予。角色绑定已过期时先报告并按明确授权处理，保留其他绑定和已有角色。账号不存在时走正常注册与验证。
- 授权后只读核验目标账号有效绑定。用安全入口核对新会话看到的后台权限，登录凭据不进入报告。

## Flags

| 参数 | 作用 |
| --- | --- |
| `--db=postgres` | 选 PostgreSQL 路径，已有绑定变更另行核对授权。 |
| `--admin-email=X` / `--admin=X` | 请求评估新建或提升账号，执行仍要求对应授权。 |
| `--domain=app.example.com` / `--domain=default` / `--domain=workers.dev` | 选目标 URL，必要时按授权更新域和路由。 |
| `--rotate-secrets` | 逐项核对轮换需要、影响和授权，只改批准的名称。 |
| `--force-rbac` | 重新做权限对账与获准的增量补齐，新库可进入授权初始化。 |

## Troubleshooting

| 现象 | 核对项 |
| --- | --- |
| D1 binding 找不到或无法执行查询 | 核对账号、`database_id`、`DB`、`migrations_dir` 和 Workers 环境注入。 |
| 500 或数据库驱动被打包裁掉 | 查 `AUTH_SECRET` 是否配置，以及 `DATABASE_PROVIDER`、构建和实际绑定是否一致。 |
| 登录 403 `Invalid origin` | 查公开 URL 是否被本地环境覆盖，走 `cf:deploy` 的环境注入，核对构建和运行时值。 |
| R2 以外的本地磁盘上传失败 | Workers 没有模板兜底所需的持久文件系统，检查已获准使用的存储配置。 |
| 缺 sqlite3 / 迁移生成要求 TTY | 使用已安装的 SQLite CLI 或在允许安装时补足，按审核结果处理列冲突。 |
| 绑定未生效或 Postgres 路径空配置 | 核对精确 `HYPERDRIVE` 绑定、驱动模式、直连 PG 地址、TLS、端口、允许的网络及 `[config]` 日志。 |
| Postgres 偶发跨请求 I/O 报错 | 核对 `src/core/db/request-scope.ts` 和服务器入口的连接作用域，维持按请求缓存。 |
| Worker 体积超平台限制 | 根据当前账号的限制核对压缩产物，拆分重模块或待授权调整套餐。 |
| 自有域错误或短暂 522 / 1014 | 核对账号 zone、DNS 和绑定回执，必要时等待传播后复查。 |
| 兼容日期错误 | 固定模板兼容日期，避免构建机当地日期超前。 |
| 外部 API 仅在 Workers 返回 403/400 | 核查服务端出站 User-Agent 与上游约束，按需显式设置并在授权范围内复测。 |
| 提升后后台返回 403 | 先读回有效授权，使用新会话核对页面与操作权限。 |

交付时报告实际版本与 URL、资源及变更、已获准且执行的迁移/权限/密钥名、恢复点和未验证项。
