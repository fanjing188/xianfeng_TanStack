# Upgrading an existing project

## 2026-12-29 服务器自部署完整功能同步（与 CF 版业务能力对齐）

本模板定位于**服务器自部署**（Node.js / Docker 常驻进程 + 本机或自托管 SQLite / PostgreSQL / MySQL），完整保留 Cloudflare R2 对象存储（标准 S3/R2 API）与本地磁盘兜底、Cloudflare Email API、Turnstile、边缘请求头及前台英中双语，不再维护 Cloudflare Workers / Wrangler 部署流程。

### 单站产品边界、能力开关与工具链

- 商品目录、任务类型、业务事件与 AI 模型声明迁至 `src/product/{pricing,tasks,events,ai}.ts`，公共查询与校验保留在 `src/config/`；共享能力解析与全局路径门控抽至 `src/lib/{capabilities.ts,capability-dependencies.mjs,site-access.ts}`，本站额外限制写入 `src/product/access.ts` 的 `productPathAllowed`。
- `src/product/site.json` 新增显式 `use: []` 声明模式（兼容既有 `preset` / `overrides`）。新增可选能力 `adminMcp`（旧 `legacy`/`saas` 预设默认开启；显式 `use` 站需按需声明，关闭时 `/api/admin/agent/mcp` 返回 404，不影响本地 `pnpm admin:mcp`）、`adminPosts`（关闭公开博客时单独开启后台文章草稿与分类管理，服务端拒绝发布公开文章）与 `siteOps`（默认关闭）。
- 新增只读升级预检 `pnpm template:preflight`、脱敏问题清单 `pnpm template:report`、`pnpm site:info --summary` 与 `pnpm site:doctor --summary`。移除 `wrangler.example.jsonc`、`deploy-cloudflare` 技能及 `cf:build` / `cf:deploy` 脚本。

### 后台体验、统一任务中心、活动运营 V2 与数据分析

- **统一任务中心**：旧 `/admin/ai-tasks` 与 `/api/admin/ai-tasks*` 已合并移除，统一改为 `/admin/tasks` 与 `/api/admin/tasks*`。旧角色需按职责显式补充 `admin.tasks.read` / `logs` / `rejections` / `content`（访客活动名另需 `admin.guest.read`）。历史缺少配对 `task_run` 或仅存 `taskInfo.creditId` 的记录不会按旧回退结算，升级前核对 `aiTask.creditId` 与同 ID 同所有者 `task_run`。登录用户自定义工具提交需显式传入 `entry: toolTaskEntry(...)`。
- **活动运营 V2 与公开定价目录**：复用 `risk_rule`（`activity-risk-v2` 与 `signup-bonus-revision`），无需新增表。已有站点按职责显式补授 `admin.activities.read`、`admin.activities.write`、`admin.promotions.publish`、`admin.promotions.pack.publish`，不重跑初始化。公开展示商品需设置 `listed: true`（本模板 9 个常规套餐已标注，投稿包保持不公开）。
- **后台设置、筛选与主菜单**：系统设置改为分组页签（切换保留草稿、仅提交改动项），支付/订阅/积分/工单/邀请码/投稿列表统一使用 `AdminListFilter` 与 `useDialogFocus`。后台主菜单按概况、站点运营、活动运营、流量分析、任务中心、权限管理、支付与积分、文章与分类、日志中心排序。
- **数据分析今日对比**：支持 `range=today`（UTC 零点起）、总览与单页昨日已结束同时段对比及互动率排序，GA4 今日自动跳过不发请求。无新增表或权限。

### 性能按需加载、R2 单桶项目目录与服务器原生运营调度

- **后台词表懒加载与富文本拆分**：后台专用文案与公开页分离并在后台水合前按需加载（保留前台英文+中文双语），新增 `pnpm verify:performance` 公开页体积与词表隔离门禁；`RichTextEditor` 拆分为客户端懒加载壳与 `rich-text-editor-client.tsx`。
- **R2 / S3 单桶项目目录**：如需多站共用同一个私有 R2/S3 桶，须同时配置 `SITE_STORAGE_BUCKET` 与 `SITE_STORAGE_ROOT` 并在存储商侧关闭整桶公开访问（配置公开域名会被拒绝）。公开图片走 `/api/storage/public-image`（`public, max-age=31536000, immutable`），私有文件带 `private, no-store`；旧本地私有输入不自动迁移，24 小时为读取有效期，物理清除需在桶侧配置生命周期策略。
- **服务器原生站点运营与常驻调度器**：启用 `siteOps` 需按对应方言执行 `drizzle/site-ops/001.{sqlite,postgres,mysql}.sql` 并在私有工作 `schema.ts` 同步 `siteOpsState` / `SiteOpsState` / `NewSiteOpsState`，按职责显式授予 9 项 `admin.ops.*` 权限（通配符不授予）。Node 常驻进程内置调度器默认关闭，生产单节点或多实例主节点按需设置 `ENABLE_IN_PROCESS_SCHEDULER=true` 驱动每 5 分钟（AI 轮询 / Google 同步）、每 15 分钟（`siteOps` 巡检与搜索推送）和每日 03:00 UTC（流量清理 / `src/product/scheduled.server.ts`）任务。

## 2026-12-29 用户接口、分权与积分明细兼容

- 无需迁移或重建权限。同步后台详情路由时移除旧的 `users_.$id.tsx`，改用 `(user-detail).users.$id.tsx`，公开地址仍为 `/admin/users/$id`。用户资料权限只提供基本资料，关联统计及时间线依赖各领域读取权，客户端需兼容字段缺省。累计付费按实付金额和实付币种统计，旧记录回退到账单金额和币种。
- 用户中心关闭积分、支付或订阅时对应接口返回 404。取消订阅须发送同源 Origin 和非空、最多 256 字符的 subscriptionNo，成功数据只有 status。指定的支付渠道未注册时会失败，使用默认渠道须省略 provider。
- 注册赠分按 `signup_<userId>` 去重，不修改旧流水。单次扣减超过 12,000 笔发放记录会返回 409 和 `credit_spend_budget_exceeded`。自有 AI 路由应同步示例的 `imageToolCreditError` 处理。MySQL 大额消费明细超过 TEXT 容量时，主流水保存版本与分片数，零额 `receipt_part` 行与主流水原子写入。清理或归档不得单独移除这些隐藏行。已有分片后回滚旧版前需保留新版明细读回逻辑。

派生站同步母模板时，先核实站点已接收的模板提交和本次目标提交。按实际提交范围、站点能力和已处理记录选取下方条目，再按依赖顺序应用。条目日期用于查阅，升级范围由 Git 提交及站点实际状态决定。

## 2026-12-29 登录渠道与统计同意

- 仅保存 OAuth 凭证的站点需在后台开启对应 Google 或 GitHub 登录，One Tap 另需开启 Google 登录和 One Tap。检查邮箱登录与发件配置，数据库的 `email_verification_enabled` 优先于可选的 `EMAIL_VERIFICATION_ENABLED`，默认关闭。无新增表或权限。
- GA4 仅在用户接受后加载。核对站点来源、公开页面清单、Cookie 设置入口与手动页面浏览统计，停用重复的自动历史记录跟踪。第一方业务互动不再补记。邮箱登录成功会替换登录历史，移动侧栏在目标导航完成后收起。

## 2026-12-29 服务器模板依赖与验证邮件

- 同步 `package.json` 和锁文件，使用 pnpm 10 执行 `pnpm install --frozen-lockfile` 后重新构建。构建阶段保留开发依赖，包含 shadcn 与 MDX 类型。Nitro 保持 `3.0.260603-beta`，Markdown-it 保持 14.x。
- 定制 TanStack Start 服务端函数请将 `inputValidator` 改为 `validator`，保留原验证逻辑。Recharts 自定义图点的填充类型可复用 `DotProps`。
- 定制邮件调用请将 `EmailMessage.react` 改为 `html` 和 `text`。验证邮件使用 `src/core/email/templates/verify-email.tsx` 的 `renderVerifyEmailHtml` 与 `renderVerifyEmailText` 替代 `VerifyEmail`，链接及徽标使用 HTTP(S) 绝对地址。Resend 改用原生 fetch，沿用已有密钥与发件人配置。执行 `pnpm test:admin` 检查模板及模拟发送。
- 已移除模板未使用的四个 `@dnd-kit/*` 包、`nanoid`、`@react-email/components` 和 `resend`。若派生站有额外引用，先迁移调用或保留所需直接依赖。无需数据库迁移或补权限。

## 2026-12-24 Cloudflare 国家采集边界、Waffo 退款查询与支付门禁预编译

- 第一方流量采集在 `TRAFFIC_EDGE_SECRET` 验证通过后仅读取并校验同一条 Cloudflare 认证代理链提供的 `CF-IPCountry`，不再回退读取 Vercel 或 CloudFront 国家头；缺失或未知（如 `XX`、`T1`）时留空。注册归因继续使用原多平台 `getCountryFromCtx`。按[边缘请求头指南](docs/cloudflare-traffic-headers.md)核对代理链配置，无需新增环境变量、迁移或权限码。
- `src/core/payment/waffo.ts` 移除退款 GraphQL 查询未请求的 `isAmountMismatch` 冗余判断，保留既有退款关联、实际金额与币种校验。
- `scripts/check-gates.mjs` 在干净索引快照的翻译预编译列表中补齐 `test:payment`，避免依赖 `@/paraglide` 的派生站支付测试在 `pnpm check:staged` 中缺少编译产物。

## 2026-12-22 Google 同步首次授权的 SQLite 锁等待

使用本地 SQLite 文件的站点同步 `scripts/bootstrap-google-sync.ts` 和 `tests/rbac-google-sync-bootstrap.test.ts` 后，可用 `pnpm test:traffic:google` 验证并发首次授权和占锁回滚。已授权站点无需重跑脚本，无表结构或权限码变化。需要首次授权时遵循[显式授权流程](docs/google-traffic-sync.md#升级和授权)。

## 2026-12-22 开发规则与指南门禁

移植时一起更新 `AGENTS.md`、仓库 Skill、[开发导航](docs/README.md)、指南检查与门禁测试，以及 `package.json` 中的测试脚本。保留子站自己的规则和工具入口。主文件不超过 24 KiB，正文在唯一结束标记之前，较长的站点示例放专题文件。自有模块同步登记在[架构目录](docs/architecture.md)，自有 Skill 加入导航。检查 Claude 引用和三个共享 Skill 入口后执行 `pnpm check:guides` 和 `pnpm test:gates`。本条不涉及业务 API、数据库、权限、密钥或部署。

同步活动自动选测时一并更新 `scripts/gate-plan.mjs` 和 `scripts/check-gates.mjs`。默认门禁隔离活动测试的 PostgreSQL 地址，已授权的独立专项仍可显式指定测试库。

## 2026-12-20 后台细分权限与活动运营

查阅[权限边界](docs/admin-access-boundaries.md)、[活动与防刷](docs/rewards.md)和[购包加赠](docs/pack-promotions.md)。现有站点同步权限定义后，按职责补充 admin.access、活动风控读写、购包读取及写入等单项权限。原有局部通配不再继承退款、重置密码等敏感权限。不要重置现有角色。账本回收优先原订单，再按到期顺序。

活动沿用现有访客、奖励、风控和预算表。检查旧站表结构及活动数据，先在隔离库验证。防刷默认关闭，注册奖励不限制为 1 积分。动态加赠限已配置 Waffo 的合格一次性 USD 积分包。静态加赠优先，不叠加。回退前暂停新活动并核对已预留订单，保留活动与预算记录，继续使用能处理已有预留的结算版本直至全部对账完成。

## 2026-12-20 流量中心、爬虫与 Google 只读同步

保留子站在 src/product/traffic.ts 中登记的页面和事件。按[流量中心](docs/traffic-center.md)升级已有流量表，逐次爬虫观测与 [Google 同步](docs/google-traffic-sync.md)分别使用对应方言的 002 和 003 脚本。同步需要日志中心、独立的 googleTrafficSync 开关、加密配置和显式授权。第一方采集、逐次观测和 Google 同步均默认关闭。回退时关闭新开关，保留表、历史与既有角色。

## 2026-12-20 日志与任务分离

按[日志中心](docs/system-logs.md)合并工作 schema 并执行对应方言的 `drizzle/system-logs/001.*.sql`。同步权限定义后，按需授予日志查看和管理审计权限。局部通配不再包含审计及任务内容读取，Agent 密钥不能读取管理审计。系统任务登记 logCategory。回退时保留新增表与历史记录。

## 2026-12-20 任务诊断与认证页

自定义任务面板需兼容新增的审核阶段与失败码，见 [AI 产品](docs/ai-product.md#审核与供应商诊断)。认证页禁止索引。Node 构建同步 vite.config.ts 和缓存插件，代理层应保留应用的响应头。无需数据库变更。回退时同步还原构建配置和插件。

## 2026-12-17 一次性积分包购买加赠

需要活动时，在服务端商品目录的一次性积分包上配置 `purchaseBonus`，字段为 `campaignId`、带时区的 `startsAt` 和 `endsAt`、正整数 `bonusCredits`。起始时刻包含在内，结束时刻排除。积分有效期沿用商品配置。使用自定义结账入口的站点应传入 `checkoutCreditTerms(product)` 的结果。订单保存下单时确定的总积分和活动明细，支付、重试与退款使用订单记录。既有商品默认无活动，旧订单沿用原额度，无需迁移。

## 2026-12-17 公开页面与配置快照

公开页面按语言生成 canonical、sitemap 和 llms 链接。子站保留自身页面注册和定价文案，可在工具的双语文案中填写可见 FAQ。数据库站点通过根路由提供白名单配置快照，原有 `usePublicConfig()` 调用继续有效。轻量站点无需数据库。

## 可选第一方流量分析

- 默认关闭。先按站点方言审阅并迁移 traffic_hourly_stat、traffic_visit_log 及索引，手工同步工作 schema，再在 src/product/site.json 的 overrides 设置 trafficAnalytics 为 true。需要已有 admin、database 和 serverApi。
- 新增脚本 drizzle/traffic/001.{sqlite,postgres,mysql}.sql；仅选当前方言在审阅后执行一次。src/product/traffic.ts 配置允许公开采集的页面路径与业务事件。
- 为获准查看数据的管理员补充 admin.analytics.traffic.read。既有角色不要重新初始化。配置可信边缘头参见 docs/cloudflare-traffic-headers.md。启用前核实隐私声明与信标同意设置。
- 回退时关闭开关，保留统计表及历史数据。数据库变更单独授权。

## 2026-12-17 活动运营后台

- 统一入口为 `/admin/activities`，自定义后台请使用相应前缀。删除旧页面 `/admin/guest` 和 `/admin/rewards`，旧书签不再跳转。管理 API 未更名。升级时刷新已打开的后台标签页。
- 用户设置中的注册赠点迁至活动运营，仍由认证系统读取原四项配置自动发放。母模板不限制注册奖励为 1 积分，派生站需保留自身访客策略。
- 本次后台整合不增加表、权限码或历史数据迁移。尚未接入积分活动的站点仍需完成下方原有升级步骤。

## 2026-12-17 活动中心与积分消费顺序

- 启用积分的站点先备份数据库，核对数据库方言，手工把三张 reward 表及索引和所需导入移植到本地工作 schema。不要覆盖子站原有字段。更新代码前完成结构准备。自动部署不会执行本次迁移。
- 已有站点在获准后按实际方言执行一次 drizzle/rewards/001.postgres.sql、001.sqlite.sql 或 001.mysql.sql 中的一份，先确认三张表都不存在。它们是独立审阅的增量脚本，不在 Drizzle 自动迁移日志中。PostgreSQL 在事务中执行，完成后核对三张表和唯一索引并在站点迁移记录中登记。已有自动迁移链的项目应将等价变更纳入原迁移链，不能重复执行两种方式。
- 在已选定目标环境、数据库连接和对应 schema 后运行 node --import tsx scripts/upgrade-rewards-rbac.ts 预览六项权限。获准后追加 --apply 仅补缺失定义，不重置已有角色。按需显式授权活动写操作。不要重跑初始化脚本。
- 默认不创建活动。积分消费统一优先即将过期的批次，永久有效最后。回退前暂停活动，确认停止领取，再回退应用，保留表、权限、已到账积分和历史。旧版应用可能无法显示新场景名称。
- 详见[活动运营与验收](docs/rewards.md)。

## How to upgrade (every time)

1. **确认同步基线。** 在派生站工作区运行 `pnpm template:status`。脚本查看工作区状态、本地模板目标和站点第一父链最近一次 `Template-sync: <模板提交 SHA>`。默认读取本地 upstream 默认分支引用，其缺失时使用 `refs/remotes/upstream/main`。基线缺失、提交不可用或目标的祖先关系无法确认时，将范围记为 UNKNOWN，从历史升级提交、已核验的模板标签或同步记录确认准确 SHA 后再定范围。
2. **预览冲突与依赖。** 运行 `pnpm template:diff --ref refs/remotes/upstream/main`，或用 `--ref` 指定已有的本地模板分支、标签或提交。也可直接运行 `node scripts/template.mjs status` 或 `node scripts/template.mjs diff`。两种模式均为本地只读，无法确认范围时 diff 退出。路径交集包含站点已提交与未提交改动。逐条核对升级记录、跨文件依赖、配置、方言和权限，保留子站的产品逻辑、默认值、私有配置及改动。
3. **按授权移植代码。** 需要合入时用独立工作区组织变更。合并或拣选获准的提交时，保留子站定制并按条目一起移植相互依赖的服务、类型、路由与配置。操作前分别确认源码整合、推送及发布的范围。
4. **核对工作 schema 和迁移。** `src/config/db/schema.ts` 是被 Git 忽略的站点工作副本。对比基线至目标的 `schema.<dialect>.ts`，手工移植所需表和列，保留定制。需要改库时先核对实际连接、备份、索引和回退计划。
   - 获准的可丢弃开发库可运行 `pnpm db:push`。
   - 生产按站点迁移链使用 `pnpm db:generate` 生成可审查的 SQL，或按条目纳入独立增量 SQL。审阅与隔离演练通过后，经授权才运行 `pnpm db:migrate` 或执行对应增量脚本。已有表和迁移先核对，避免重复应用。
   - 自部署环境按[数据库说明](docs/database.md)核对 SQLite、Turso、PostgreSQL 或 MySQL 的方言和迁移记录。
5. **补登记权限并验收。** 获准后对目标库运行 `pnpm admin:token sync-permissions` 补缺失的操作权限定义。保留现有角色分配，按实际职责另行授予，核对专用权限及通配边界。已有库只按差异补权限，不重置角色。仅在获准的全新空库初始化。涉及专用权限的条目按各自授权步骤执行。
6. **验证与记录。** 按锁文件准备依赖，保留站点工作 schema，执行 `pnpm build`、类型检查及[适用的专项测试](docs/README.md#最短验证路径)。实际同步后在该提交尾部写 `Template-sync: <模板提交 SHA>`，并在[项目进度](docs/PROGRESS.md)记录对应验证和未验证项。
7. **交付与回退。** 按范围分别记录源码、权限、数据、配置、真实联调与生产状态。列出需要站长操作的环境和配置项，包括来自站点实值的非敏感示例（如 `PLAUSIBLE_SCRIPT_HOSTS=stats.example.com`），敏感值通过受控渠道录入。回退方案覆盖兼容的代码和配置，按各条目保护已经产生的订单、权益和历史数据。生产迁移、敏感配置、实际外部测试、付费和发布均需独立授权。

When you change the template itself, add an entry here for anything an
existing project must act on. That covers schema, env vars, renamed or removed
exports, permission codes, and behavior that changes for end users.

---

## 2026-12-17 · Cookie 横幅控制

同步根路由、页脚和 Cookie 组件。启用 Clarity 不再强制弹出横幅。需要自动询问时，请在后台开启 Cookie 横幅。自定义页脚需保留主动选择及撤回入口。关闭横幅不会授权录制。

## 2026-12-17 · Clarity 局部遮蔽

已有站先审查公开组件及子节点，按[埋点工作流](docs/analytics-tracking.md)验证后再切换微软平衡模式。显式放行会覆盖项目级遮蔽，回退时移除放行标记或关闭采集。不要把母模板标记直接套到子站动态内容上。无迁移。

## 2026-12-17 · Analytics 增加 Microsoft Clarity

默认关闭，无数据库、权限或环境变量迁移。一起同步统计组件、根路由、设置、Cookie 读取和横幅、GA4 同意初始化与双语文案。保留子站的路径和事件清单，已有埋点在原分发处复用共享调用，避免重复发送。开启前按[统计与埋点工作流](docs/analytics-tracking.md)核对域名、页面、政策、严格遮蔽和撤回入口。旧同意在启用后需重新确认，新选择存于同一 Cookie 的 `accepted-v2` 值。

## 2026-12-17 · 后台来源角色、匿名访客标识、积分功能关联与访客工作区升级

- 零数据库迁移、零新增权限，现有积分账本写入、对账与访客风控契约保持不变。
- **用户来源角色与全后台匿名访客打标**：一起同步 `src/components/user-cell.tsx`、`src/routes/admin/-user-{role-badges,signup-source,type-filter}.tsx`、`src/modules/{analytics,rbac,tickets}/service.ts`、`src/server/admin/handlers/{users-index,users-id,users-sources,orders,subscriptions,tickets,ai-tasks}.ts` 及对应 `src/routes/admin/*` 页面，统一用 `userType` 与 `guestEmail` 展示「匿名访客」标识并隐藏 `@guest.invalid` 占位邮箱。
- **积分记录筛选与关联功能**：一起同步新增的 `src/server/credits/enrich.ts`、`src/lib/credit-labels.ts`、`src/routes/admin/-credit-feature.tsx`，以及 `src/server/admin/handlers/credits.ts`、`src/lib/admin-operations.ts`、`src/routes/admin/credits.tsx`、`src/routes/admin/users_.$id.tsx`、`src/routes/api/user/credits.ts`、`src/routes/settings/credits.tsx`。已注册工具可用站点自己的 `admin.aiTools.tool.<key>` 词条命名，缺少词条时显示工具 ID。
- **访客后台与前台访客工作区**：一起同步 `src/server/admin/handlers/guest.ts`、`src/routes/admin/guest.tsx` 与 `-guest-{campaigns,forms,shared,tables}.tsx`，以及 `src/routes/settings/{route,guest}.tsx` 和 `messages/{en,zh}.json`。子站如有自定义公开页头/页脚，合并 `src/routes/settings/route.tsx` 时保留站点自身的页头/页脚组件。

## 2026-12-16 · 认证依赖与首页响应

- 一起同步 `package.json` 和 `pnpm-lock.yaml`，运行 `pnpm install --frozen-lockfile` 后重新构建。Zod 4.6.5 提供 Better Auth 在代理 IP 校验中使用的 validate 导出。无需变更代理信任范围。
- 首页及语言首页仅提供 HTML。只接受 JSON 的 GET 和 HEAD 请求现在返回 HTTP 406，健康检查请使用 `Accept: text/html` 或 `*/*`。JSON API 行为不变。缓存代理应遵循 `Vary: Accept`。

## 2026-12-16 · 访客支付、审核与活动预算

- 启用免登录购买或提交前，必须在可信代理上覆盖真实来源地址，源站禁止绕过代理，并配置服务端 `GUEST_IP_HEADER`。仅开启购买、暂停免费活动或保留已购访客的邮箱找回时也要保留此配置。缺少有效地址时，访客初始化及邮件接口返回 `guest_network_unavailable`。已关联访客在关闭免登录购买后须先在访客中心切回正式账号才能下单。
- 同步访客账本、任务服务、审核与轮询代码，无新增表。付费访客审核前预扣积分，拒绝受理时原路返还。升级前已卡住的任务应先核对供应商账单、已有审核和私有存储记录。免费任务回传异常费用时保留预留，任务中心标记 `cost_review`，暂停自动处理，需人工核对。不要重新提交生成。

## 2026-12-16 · 用户 AI 任务与站内提醒

同步 AI 任务服务、用户接口、任务组件和查询、根布局、设置导航、能力开关与双语消息。新受审任务在已有 taskInfo 中保存未读标记，无需迁移、补写旧任务或新增权限。现有产品按[AI 接入说明](docs/ai-product.md#用户任务列表与后台处理)接入提交后的刷新、后台按钮、审核结果读取和独立执行器。已有同类入口的子站合并为一套提醒，避免重复轮询。回退前保留原执行器直至在途任务结束。

## 2026-12-16 · 生图工具注册与共享模型

- 既有站保留 `src/config/ai-tools.ts` 中的站点定义并按[接入说明](docs/ai-product.md#注册生图工具)补齐工具、双语名称和服务端模型解析。与设置组件、保存校验、任务检查和产品测试一并移植。正式产品目录中 AI 图片工具的 ID 须已注册。
- 共享键为 `studio_shared_<mode>_model`，独立键为 `studio_<key>_<mode>_model`。接入前核对同名自定义设置。无需增加权限、环境变量或数据库结构。模板默认注册表为空，原模拟示例继续独立运行。

## 2026-12-16 · 补齐访客与统一任务中心入口

- 既有站点可用 `pnpm admin:token sync-permissions` 补齐管理权限记录，再按职责分配。保留现有角色。新站种子显式声明任务日志、访客配置、活动预算、风控、邀请码和工单等权限。
- 仅开通通用任务的站点可访问 `/admin/ai-tasks`，页面使用统一任务接口。`/api/admin/ai-tasks` 仍需 AI 能力。已登录用户在启用访客功能、浏览器仍有访客会话或站点允许找回时可从账户侧栏进入访客中心。
- `site:doctor` 单列缺失的访客、活动和风控表导出。若报告缺表，按下方说明检查工作副本。该命令只读文件。

## 2026-12-16 · 注册转化漏斗的综合来源

- 后台默认按综合来源分组。优先用注册时保存的 `utm_source`，其次取来源网址的主机名，均缺失时显示来源未知。历史注册立即按相同规则统计，无需回填、迁移、增加权限或配置。
- `analytics_funnel` 新增 `groupBy=source` 与 `source` 筛选，空字符串匹配未知来源。省略分组时 API 保持 `utm_source`。同步更新管理接口定义、统计服务、后台组件及中英文消息。
- 仅在后台和 API 以外的 HTML 页面 GET 请求记录首次来源，避免后台筛选值进入归因 Cookie。

## 2026-12-16 · 访客身份、免登录支付及活动预算

- 默认关闭。按[访客指南](docs/guest-access.md)核对旧站入口与数据保留。使用者只有明确选择后才将已验证的访客权益用于同邮箱的正式账号会话。
- 按方言把 guestSession、guestIdentity、guestVerification、promotionCampaign、promotionUsage、promotionReservation、promotionBudget、riskEvent、riskRule 和对应索引手工移入站点工作 schema。保留现有业务。先生成并审阅增量 SQL，备份后按授权迁移，再发布。旧用户表需允许 type 为 guest，既有用户不需转换。不可覆盖本地 schema 或直接在生产推表。
- 已有站点增量加入 admin.guest.read、admin.guest.configure、admin.promotions.write、admin.risk.restrict，按职责显式授权。不要重新初始化现有角色。未授权者不能修改预算或领取策略。后台通过 /api/admin/guest 和共用管理目录操作。
- 恢复与人机验证依赖稳定的服务端凭证和可信代理。免费试用不要求邮箱。切换身份不复制订单。原有支付回调与订阅生命周期保持。既有工具需按指南接入共享服务。
- 回退先暂停活动、停止新访客订单，核对在途任务、预留、支付及订阅。保留新表、身份和凭证，确保已有用户仍有找回与管理渠道后再回退应用。不得以删表回滚。

## 2026-12-16 · 异步生成回执与任务日志

- 同步 `src/core/ai/{types,apimart}.ts`、任务标识校验、AI 任务服务与审核入口。原 `SubmissionUnknownError` 导入位置保留。APIMart 提交超时调整为 120 秒，状态读取仍为 15 秒。提交断线、408、5xx 或无效回执进入 `submission_unknown`，业务端应展示待核对状态，避免自动重提或退点。检查代理超时及站点自身的提交等待流程。
- 异步生图如果仅依赖浏览器查询，按[后台查询接入](docs/task-system.md#单进程-node-后台查询)补齐独立执行和启动恢复。已有可靠队列或后台查询的站点保留原实现。新查询器只处理主动接入且回执匹配的任务，旧任务按原归属逐笔核对。回退前核对在途任务并保留原渠道和执行器，避免中断交付。
- 同步后台详情和中英文消息。历史状态移入技术字段，当前最终状态保留在执行日志。无需数据库迁移、新权限、密钥或环境变量。

## 2026-12-14 · xianfeng_Tanstack 品牌与管理客户端迁移

本次更新涉及命名与接入协议，不增加业务表、权限或数据库迁移。旧版参考提交为 `c4d51c9`。需要核对历史名称时，在母模板执行 `git ls-tree -r --name-only c4d51c9 -- .claude/skills src/content/posts`，用 `git show c4d51c9:docs/admin-agent.md` 对照旧客户端配置。不要把凭证值写入升级记录。

1. **保留站点身份。** 新建站点在 `src/product/site.json` 写入公开的 `name`，与功能预设独立。已有站点包括 legacy 保留自己的 `VITE_APP_NAME`、描述、域名、图标和双语文案，并在站点配置补上产品名作回退。模板名仅供母版演示。升级时移除自定义页脚的旧署名组件导入、调用、`builtWith` 参数和旧推广链接。同步清理自定义服务入口及页面头部的旧响应头与 generator 标记。
2. **核对内容。** 两篇模板文章仅在母版演示中开放。子站的本地文章继续登记在 `BLOG_POST_SLUGS`，放在演示条件外。保留原有产品文章、分类与链接。旧介绍文章的新 slug 为 `what-is-xianfeng-tanstack`。已收录的产品 URL 如果仍有对应内容，在站点路由或托管平台逐条设置 301 到等价页面，否则按实际状态返回 404 或 410。核对两种语言、Sitemap、LLM 目录及缓存。
3. **更新客户端环境。** 原管理员环境变量按后缀一一对应，URL → `XIANFENG_TANSTACK_ADMIN_URL`，TOKEN → `XIANFENG_TANSTACK_ADMIN_TOKEN`，PROJECT → `XIANFENG_TANSTACK_ADMIN_PROJECT`，CONFIG → `XIANFENG_TANSTACK_ADMIN_CONFIG`。新客户端不回读旧变量。仅在客户端密钥管理中更新名称，不加 VITE 前缀，不更改服务端密钥或数据库记录。原生产 AUTH_SECRET 保持不变，开发占位值不能用作生产密钥。
4. **迁移凭证。** 先停止写入旧凭证文件，保留原件。可将新 CONFIG 指向原文件的绝对路径，或在得到授权后把文件复制到 `~/.xianfeng-tanstack/admin-projects.json`，目录权限 0700，文件权限 0600，已有同名文件时先核对项目，禁止覆盖。使用 [管理员指南](docs/admin-agent.md) 中的 projects 及指定项目的 list 验证，避免在日志中输出密钥。
5. **更新接入。** 从可信版本重新安装整个 `.claude/skills/xianfeng-tanstack-admin/`，保留原客户端备份。更新 MCP 配置的服务名 `xianfeng-tanstack-admin`、本地脚本路径和上述环境变量并重启客户端。远程 API、MCP URL 和已签发令牌格式不变。外部沙盒父窗口同步改为监听 `xianfeng-tanstack-preview:navigate` 和 `xianfeng-tanstack-preview:links`，分别验证 path 和 links。已有 Cloudflare 数据库绑定与实际资源名称保持原值，示例名只用于新建。
6. **验证和回退。** 核对产品页、页脚、文章直达、后台管理和只读 MCP 调用。需要回退时一起恢复升级前的站点提交、客户端、密钥引用、沙盒监听和路由规则；保留新增产品资料与凭证，不删除真实数据。其他历史升级事项仍按基线逐条评估。

## 2026-12-14 工具站设计系统 P0

本次为新工具站的首页和工具工作区加入可复用布局、独立的产品设计令牌和本地设计预览。原有站点可按各自的产品计划接入，已有页面继续使用其现行组件与外观配置。

- 保留子站的根 `DESIGN.md`、`src/product/design.css`、品牌资产和自定义首页与工具路由。同步时优先移植所需的组件行为和令牌变化，按子站实际视觉取值解决冲突。
- 采用 P0 的已有子站，按 [设计系统](docs/design-system.md) 给缺少的设计文件补齐约定。原始产品简报保留在子站的私有目录。由负责人确认新的令牌、布局和状态反映现行产品设计。
- 运行 `pnpm design:check`，在本地 `/dev/design` 查看组件，运行 `pnpm design:verify` 和 `pnpm verify:product`。以桌面和手机验收实际首页与工具工作区，复核登录和付费入口仍按原流程工作。设计升级无需数据库迁移或权限变更。

## 2026-12-14 通用工具站

保留现有站点的产品配置、专属路由和 schema 工作副本。首次引入本次升级时保留默认 legacy，原站点无需切换预设。已自定义首页、导航、公开配置、后台路径或 SEO 发现文件的站点逐项移植，检查 [工具站开发入口](docs/tool-development.md)。切换前核对启用中的支付回调、登录、存储和任务，不可直接在有在途业务的站点关闭依赖。未增加业务表或权限。本次新增 Playwright 开发依赖，按锁文件安装并执行站点验收。回退时一起恢复匹配版本的配置、路由、脚本和依赖，保留站点私有数据和本地环境。

## 2026-12-14 · MySQL invitation tables and local checks

For MySQL sites compare the working schema with `schema.mysql.ts` for
`inviteCode` and `userInvite`. Preserve existing invitation data and custom
tables. Port missing definitions, inspect generated SQL for foreign keys and
unique constraints, and obtain migration approval before applying it.
SQLite and PostgreSQL already include both tables.

Keep `paraglide.config.ts` with `vite.config.ts`. Install dependencies with
the repository's prepare step enabled for local hooks. See the
[verification guide](docs/README.md) for staged checks and manual fallback.

## 2026-12-13 · Shared task center

Read the [integration guide](docs/task-system.md) before enabling new writers.
The panel continues to use the configured panel path followed by `/ai-tasks`.
The AI-specific list and detail endpoints stay available for existing clients.

1. Merge `taskRun`, `taskEvent`, `taskRequest` and the unique index import from
   the matching database template into the site's ignored schema working copy.
   Preserve custom tables. Generate and review a migration for the three new
   tables and their foreign keys and indexes. Apply it before deploying the new
   readers or writers. Do not reset roles or replace the site's schema. Old AI
   rows appear without backfill, event history or inferred completion times.
2. Register `admin.tasks.read`, `admin.tasks.logs`, `admin.tasks.rejections`
   and `admin.tasks.content` in existing RBAC installations and grant only the
   required permissions. The sync command covers read, logs and rejections.
   It skips `admin.tasks.content` because this is a field-level permission.
   If missing, an authorized super admin can register it under Permissions
   with resource `tasks`, action `content` and title `View Private Task Content`.
   Review role grants separately. Check matching wildcards and agent roles. A fresh
   ordinary admin role includes general task read. Existing AI read grants still
   cover only AI endpoints. The panel keeps its existing `admin.*` gate.
   Log and rejection reads have separate permissions. Only browser sessions
   with content and relevant read access may inspect sensitive content. Identity
   and billing fields require the corresponding user and credit read grants.
3. Use the AI workflow for AI types. Register a private reader at server startup
   for each AI type that needs approved image previews. The reader must target
   the same private store and immutable keys as the writer. Public upload
   settings no longer enable previews. Historical credit links without verified
   task metadata need manual reconciliation. Review in-flight jobs before the
   switch. A lost submission receipt must surface as `SubmissionUnknownError`
   for the moderated workflow to flag it for investigation without resubmission.
4. Exercise a new and legacy task, a rejected request, duplicate callbacks and
   restricted accounts. Check task totals and credit reversals. If rolling back,
   stop new writers and drain in-flight work first. Retain all added tables.
   Reconcile jobs completed by older code before re-enabling the new reader.

## 2026-12-10 · Configurable admin panel entrance

Set `ADMIN_PANEL_PATH` in `.env.development` for local development, in the
server environment for Node deployments, or in `wrangler.jsonc` under `vars`
for Cloudflare Workers. Use a unique top-level path with lowercase letters,
digits and hyphens, such as `/ops-unique-suffix`. Choose a path outside the
site's existing pages, API and static assets. Restart the server or deploy the
updated Worker to apply the setting.

The default is `/admin` when the variable is unset. After changing it, sign in
as an administrator and use the account menu to check the new entrance before
updating bookmarks. The old path returns 404. Admin pages continue to use
unprefixed URLs. Restore the previous setting and restart or redeploy to roll
back. No database migration or changes to `/api/admin/*` clients are required.

## Waffo Pancake payments

Waffo is available for mapped USD one-time purchases and monthly or yearly
subscriptions. It is disabled by default. Existing projects can enable
it through the payment settings. No database migration is required.

1. In the Waffo test store, create the products and prices you want to sell.
   Match the local catalog amount, currency and billing interval. Keep coupons,
   trials, and self-service plan changes disabled for these products.
2. Set **Test** mode in the application's Waffo payment settings and enter the
   merchant ID, store ID, API signing private key and Waffo webhook verification
   public key for test mode. Use `CONFIG_ENCRYPTION_KEY` when storing the private
   key in admin settings. Map local product IDs to Waffo product IDs as JSON,
   for example `{"starter_monthly":"PROD_…","starter_lifetime":"PROD_…"}`.
3. Set the application's public URL (`VITE_APP_URL`) to the HTTPS test
   deployment or an HTTPS tunnel for a local smoke test. In Waffo, register
   `https://<your-domain>/api/payment/notify/waffo` with the **Raw** payload
   format. Subscribe to `order.completed`, `subscription.activated`,
   `subscription.payment_succeeded`, `subscription.renewed`,
   `subscription.recovered`, `subscription.past_due`,
   `subscription.canceling`, `subscription.uncanceled`,
   `subscription.canceled`, `refund.succeeded`, and `refund.failed`.
4. Enable Waffo and test a one-time payment, a subscription, and a full refund.
   A pending refund can be checked from the existing admin refund dialog.
   The app records charges and refunds in the catalog currency. Waffo handles
   any local currency conversion for the buyer.
   Handle partial refunds and refunds initiated outside the site's admin
   through manual reconciliation.
5. Use separate test and production deployments or databases. After Waffo
   approves the production store, publish its products, configure its production
   keys and webhook, and verify the mapping before enabling real payments.
   Keep the live configuration available while existing orders or
   subscriptions need notifications, cancellation, or refunds.

## 2026-12-09: Chinese-only admin console

Use `/admin` and its unprefixed subpaths for admin bookmarks and links.
The console always opens in Chinese. Paths beginning with `/zh/admin`
return 404.

## 2026-12-09: Schema preservation and payment settlement

- Builds initialize `src/config/db/schema.ts` only when it is missing. Keep the
  site's working schema. If switching database dialects, save the site's
  additions before explicitly running `pnpm db:setup`, then port them to the
  new dialect.
- Pending refunds retain credits and other entitlements until the provider
  confirms success. Use the refund action on the same order to refresh the
  provider status. This reuses the original refund options.
- This upgrade requires no schema migration. Reconcile previously missed
  renewals and orders already recorded as refunded with a pending provider
  result against the provider's records before changing historical data.

## APIMart and Kie image generation

Set the supplier's API key under **Admin → Settings → AI** and use **Test
Connection** to verify the credential without submitting a generation job.
The APIMart generation key is separate from the APIMart moderation key.

In a product's server-side generation handler, choose the supplier and image
model and use the standard asynchronous provider interface:

```ts
import { getImageGenerationProvider } from '@/server/ai-tasks/image-providers.server';

import { AIMediaType, AITaskStatus } from '@/core/ai/types';

const provider = await getImageGenerationProvider('apimart');
const submitted = await provider.generate({
  params: {
    mediaType: AIMediaType.IMAGE,
    model: 'gpt-image-2',
    prompt: 'A red cube on a wooden table',
  },
});

// In the server-side poll for this saved task:
const result = await provider.query({
  taskId: submitted.taskId,
  mediaType: AIMediaType.IMAGE,
});
if (result.taskStatus === AITaskStatus.SUCCESS) {
  const images = result.taskInfo?.images ?? [];
}
```

For Kie, pass `'kie'` and a compatible Market image model such as
`grok-imagine/text-to-image`. Persist the supplier with the task and use that same
supplier when polling. Supplier result URLs may expire. For moderated tasks,
retrieve and validate the result server-side and pass its bytes to the existing
moderation workflow before presenting it to users.

## 2026-12-09: Opt-in AI task moderation

Products can adopt the server workflow in `src/server/ai-tasks/moderation.ts`.
The existing task schema supports this workflow. Products adopt it per generation
endpoint and supply private result storage. The settings in **Admin → Settings →
AI → Content moderation** then control new tasks through those endpoints.

- Turn on moderation and select OpenAI, APIMart or SeeAPI for text and images.
  Select Waffo to check input prompts with Prompt Sift, and pair it with one of
  the other three providers for reference images and generated outputs. Waffo
  accepts a moderation merchant ID and RSA key, or the stored Waffo payment
  credentials if reuse is selected. `Test connection` checks the selected paths
  with safe samples, including while moderation is off.
- OpenAI and APIMart accept inline images. SeeAPI Image Moderation 2.0 requires
  static PNG/JPEG with both sides 280–8192 pixels and 78,400–32,000,000 total
  pixels. The SeeAPI text endpoint limits each item to 20,000 characters. The
  workflow applies its existing smaller file size limit and rejects inputs that
  the selected provider cannot inspect. SeeAPI polling uses a 30-second deadline
  per attempt and reuses the same inference on retries of identical content.
- Settings changes apply to new submissions. In-flight tasks retain their saved
  provider choices and use the latest credentials for those providers. Keep
  those credentials available until the tasks finish. Tasks submitted while the
  switch is off still use private storage and owner-scoped results.

- Submit after authentication, rate limiting and server-side price lookup. Pass
  the final prompts and the bytes of every reference image. Use the reviewed
  `content` passed to `generate` when calling the generator. The product resolves
  owned media and decodes static JPEG, PNG or WebP before calling the workflow.
  Apply the same decoding to generated media, including thumbnails.
- Products with their own server-managed moderation can still inject an adapter.
  It returns one decision per item in text-then-image order and honors the abort
  signal. Missing verdicts or service errors block release. Output checks retry
  once on transient failures. A Waffo `review` returns `moderation_pending` before
  generation and charging, and the caller may offer the user a later retry.
- Return normalized text and image bytes from synchronous generation. For async
  jobs, submit the provider job ID and call `settleModeratedTask` after a verified
  callback or trusted poll. If a callback can arrive before submission has saved
  the provider job ID, use provider retries or polling to reconcile it.
- Keep generation output private throughout processing. Wire upload hooks such as
  Gemini's `uploadFile` to private staging, and write approved bytes at the
  immutable keys passed to `putPrivate`. If a provider supplies URLs, fetch
  approved provider origins server-side with redirect, size and time limits.
  Reap abandoned private objects after a grace period using the task's saved
  result references to retain live approved assets.
- Return the submit receipt, then use `getModeratedTaskForUser` or
  `getModeratedTasksForUser` with the authenticated user ID for all frontend
  results. These methods sign image URLs only after release. Keep responses with
  signed URLs private and uncached. Older tasks show only status in these views.
  A blocked or unavailable output fails the task and reverses the task charge.

## 2026-10-17: Guest posts (off by default)

Outside authors can submit paid articles: they write at
`/settings/guest-posts` and pay to submit, an admin reviews at
`/admin/guest-posts`, and an approved article is published to the blog with
a Sponsored label and `rel="sponsored nofollow"` links. Rejecting refunds the
author in full; a refund from the Payments page has the same effect.
`/guest-post` explains it publicly. It stays off until an admin turns on
Settings → Users → Guest Posts → Accept guest posts.

A paid submission or a free resubmission sends a bot message through the
admin Notify settings (on by default; switch Notify → Guest posts off
to stop it). No emails are sent: authors follow the review result at
`/settings/guest-posts`. Admins can also take a published post down and
later republish it or send it back for changes.

### Action required

- [ ] **Schema**: one new table, `guest_post`, and one new nullable column,
      `order.reference` (what an order buys beyond its product, e.g.
      `guest_post:<id>`). Port both into `schema.ts` from the template for
      your dialect and apply them (steps 3–4).
- [ ] **Permissions**: run step 5 to register `admin.guest-posts.read`,
      `admin.guest-posts.review` and `admin.guest-posts.reject`. New seeds give
      read/review to `admin` and `editor`; reject refunds money, so only
      `super_admin` (`*`) has it until you grant it explicitly. Existing roles
      need them granted by hand.
- [ ] **Pricing**: `src/config/pricing.ts` gains two guest post packages
      (`kind: 'guest_post'`). Adjust their prices or remove them. If you use
      Creem, map them in `creem_product_ids_mapping`.
- [ ] **Merge pairs**: `modules/payment/service.ts` now calls
      `modules/guest-posts/service.ts`; take both together. The generic
      checkout's price logic moved to `src/server/payment/charge.ts`.
- [ ] **Blog**: `/blog/<slug>` now serves only `article` and `guest` posts.
      A published `page` or `log` post is no longer reachable there.
- [ ] **Bot notifications**: payment, ticket and guest post messages now start
      with the site name (`【<App Name>】Stripe 收款成功`) instead of a
      `产品：/Product:` line. Webhook `data.app_name` is unchanged; update any
      automation that matched the old message text.
- [ ] **Customized posts admin**: `/api/admin/posts` hides and refuses
      `guest` posts; keep that check if you merge it by hand.
- [ ] **Custom checkout callers**: `/api/payment/checkout` (and the guest
      post checkout) now take an optional `locale` and send the buyer back to
      that locale's success/cancel page. Pass `getLocale()` if you call them
      from your own UI; without it the buyer lands on the default locale.

---

## 2026-10-17: Users settings tab; user-center pages can be switched off

Admin Settings has a new **Users** tab after General. Signup credits, default
role and a new **User Features** group moved there, as did the Guest Posts
settings (the Guest Posts tab is gone). User Features switches the optional
user-center pages, defined in `src/config/user-features.ts`. A page that is
off disappears from the sidebar and the overview, and opening it sends the
user to the overview:

- **Credits** (`credits_enabled`), **Billing** (`billing_enabled`) and
  **Payments** (`payments_enabled`), on by default. Their read-only APIs keep
  working (the balance is shown elsewhere too). With Billing off, users
  can't cancel a subscription themselves.
- **API keys** (`apikeys_enabled`), **off** by default. `/api/apikeys` also
  refuses to list, create or delete keys while it is off. Existing keys stay
  in the database.
- **Support tickets** (`tickets_enabled`), on by default. While off, the
  floating support button disappears too and the user `/api/tickets` routes
  refuse. Admins still see existing tickets.

### Action required

- [ ] **Projects whose users use API keys**: turn the API keys switch on, or
      users lose the page after the upgrade.
- [ ] **Your own routes that call `validate()` from
      `@/modules/apikeys/service`**: it doesn't check the switch. If keys
      should stop working while it is off, add
      `if (!(await userFeatureEnabled('apikeys_enabled')))` from
      `@/server/user-features` to that route.

No schema or permission changes.

---

## 2026-10-17: Per-project session cookies in dev

Browsers share cookies across ports, so several projects running `pnpm dev`
on `localhost` overwrote each other's `better-auth.*` session cookie, and a
reload in one project signed you out of all of them. In dev the cookie prefix
now comes from `AUTH_COOKIE_PREFIX`, or else a slug of `VITE_APP_NAME` (e.g.
`My App` → `my-app.session_token`). Production keeps `better-auth` unless
`AUTH_COOKIE_PREFIX` is set, so deployed users stay signed in.

### Action required

- [ ] **Code that reads `better-auth.session_token` directly**: build the name
      from `getAuthCookiePrefix()` (`@/core/auth`) instead, as
      `src/routes/api/auth/token.ts` does. Otherwise it breaks in dev.
- [ ] **Several local projects with the same `VITE_APP_NAME`**: give each a
      different `AUTH_COOKIE_PREFIX` in `.env.development`.

Local dev sessions sign out once after the upgrade. No schema, permission or
production changes.

---

## 2026-10-17: Appearance settings (off by default)

Admin Settings → General → Appearance gets a master switch, **Enable
appearance settings** (`appearance_enabled`). It is **off by default**, and
while off the site renders exactly from code: the `:root`/`.dark` palette in
`globals.css`, the fonts there, `DEFAULT_APPEARANCE` for the sidebar, light/dark
per visitor, and `<Toaster richColors>`. No `data-theme` attribute or inline
style is put on `<html>`.

Turned on, the admin picks:

- **Light / dark** (`app_color_mode`): the default for visitors who haven't
  picked one. With "Let users pick their own theme color" off, Light or Dark
  is forced on everyone and the toggles are hidden.
- **Site theme** (Classic, Forest, Ocean, Violet, Sunset, Rose, Slate): this
  replaces the code palette (Classic is a layered neutral, not your
  `:root`). The colored themes paint the dashboard sidebar and tint the main
  area.
- **Font** (Inter, System, Rounded, Serif). Self-hosted, OFL-licensed.
- **Font size** (Small, Medium, Large): scales rem, like browser zoom.
- **Sidebar style** (Inset, Floating, Classic = shadcn `variant`) and
  **collapse** (hide completely, or collapse to icons = shadcn `collapsible`).
- **Let users pick their own theme color** (`user_theme_enabled`): adds a
  theme color picker to the user menu (cookie `app_theme`). Users can change
  nothing else.

Appearance fields save on click. Presets live in `src/config/appearance.ts`.

### Action required

- [ ] **Install**: `pnpm install` (adds `@fontsource-variable/nunito` and
      `@fontsource-variable/source-serif-4`).
- [ ] **`src/styles/globals.css`**: the template only _adds_ a "Color themes"
      block and a toast block; `:root`/`.dark` are unchanged. Keep your
      palette and copy those two blocks in.
- [ ] **Dashboard sidebar header** (always on, not behind the switch): the
      brand row is now as tall as the content header, so it lines up with the
      sidebar toggle. It also shows the `VITE_APP_LOGO` image (default
      `/logo.svg`) when that URL loads. Check that your logo looks right
      there. The template's `.env.example` used to point at a missing
      `/logo.png`; fix it in your env files if you copied that.
- [ ] **`<html data-theme>`**: if your project (or a library such as
      daisyUI) already uses `data-theme` on `<html>`, keep the switch off or
      rename one of them.
- [ ] **Customized `__root.tsx`**: keep the template's `ThemeProvider`
      `defaultTheme`/`forcedTheme` and `Toaster richColors` expressions. If you
      had hard-coded `defaultTheme="dark"`, set `DEFAULT_COLOR_MODE = 'dark'`
      in `src/config/appearance.ts` instead.
- [ ] **Customized `app-sidebar.tsx` / `app-layout.tsx` / `user-menu.tsx`**:
      merge the new props (`variant`, `collapsible`, `logo`), and keep sidebar
      text on `sidebar-foreground` tokens so it stays readable on a colored
      sidebar.

No schema, env or permission changes.

---

## 2026-10-12: Activity timeline, product events, admin password reset

### Action required

- [ ] **Schema**: one new table, `user_event` (product events). Port it into
      `schema.ts` from the template for your dialect and apply it (steps 3–4).
      Nothing existing changes.
- [ ] **Permissions**: run step 5 to register `admin.passwords.reset`.
- [ ] **Self-hosted Plausible** (only if admin Settings → Analytics → Plausible
      script URL is a full URL on a host other than `plausible.io`): set the
      server env var `PLAUSIBLE_SCRIPT_HOSTS` to that host, e.g.
      `PLAUSIBLE_SCRIPT_HOSTS=stats.example.com`. On Workers put it in
      wrangler `vars`; on Docker/Node in the container or server env. A
      restart or redeploy is enough. Until it is set, the script does not load
      and saving that URL is refused. This replaces the build-time
      `VITE_PLAUSIBLE_SCRIPT_HOSTS` from 2026-10-11, which still works.
      Same-site proxy paths like `/js/script.js` need nothing.

### New, no action needed

- **Settings save** only validates fields that changed, so a stored
  Plausible URL that no longer passes no longer blocks saving the rest of
  the tab (e.g. the Google Analytics ID). The save error names the host to
  add.

- **Product events**: register kinds in `src/config/events.ts`. Record them
  with `recordEvent()` (`@/modules/events/service`) on the server, or with
  `track()` (`@/lib/track`) from the browser for kinds marked
  `client: true`. Browser reports go through `POST /api/events`, which is
  signed-in only, same-origin only, rate-limited, and capped to a small flat
  detail. `PricingTable` reports `plan_selected`. See [product events](docs/events.md).
- **Custom timeline sources**: `src/server/admin/timeline-sources.ts` plugs
  rows from the project's own tables into the timeline.
- User detail page: an "Activity" timeline (`users_timeline`,
  `GET /api/admin/users/timeline?userId=`, `users.read`). Built-in events
  come from existing tables, so existing history shows up right away: sign-up,
  orders created, paid, closed and refunded, subscriptions, credit grants and
  charges, AI tasks and tickets. It shows oldest first by default, with a
  toggle. Each row opens its record. The subscriptions and credits admin pages
  now accept `?search=`.
- Admin users list: "Set password" in the row menu
  (`users_set_password`, `POST /api/admin/users/password`). It needs the
  dedicated `admin.passwords.reset` code, which sits outside `admin.users.*`
  so the `admin` role does not pick it up; only `super_admin` has it unless you
  grant it (run step 5 to register the row). It signs the user out everywhere,
  adds an email/password login for OAuth-only users, refuses agent API keys,
  and refuses users whose roles exceed the caller's permissions. The row menu
  is also wider so labels no longer wrap.

---

## 2026-10-11: Atomic writes on D1, payment hardening, Agent API

### Action required

- [ ] **Schema** (additive only, nothing is dropped). Port these into
      `schema.ts`, then apply them (steps 3–4):
  - `user.type`: text, not null, default `'user'`. Agent accounts use `'api'`.
  - `apikey.type`: text, not null, default `'user'`. Agent keys use `'admin'`.
  - `apikey.expires_at`: nullable timestamp_ms. Null means the key never expires.
  - `order.refund_amount`, `order.refunded_at`, `order.refund_result`.
  - The new table `admin_execution`.
  - The `utm_*`, `referrer` and `country` columns on `user`, if the project
    predates them.
- [ ] **Alipay / WeChat Pay**: every product sold through them needs
      `cnyPriceInCents` in `src/config/pricing.ts`. Without it those providers
      now refuse the product. Previously a USD price was silently charged as CNY.
- [ ] **Dependencies**: run `pnpm install`. better-auth is now `^1.7.7`, and
      `seroval`/`seroval-plugins` are pinned to `1.6.8` through pnpm overrides.
- [ ] **Permissions**: run step 5. New codes include `admin.payments.refund`
      and the analytics and agent operations.
- [ ] **Self-hosted Plausible**: superseded by the 2026-10-12 entry (runtime
      `PLAUSIBLE_SCRIPT_HOSTS`, no rebuild). Old text kept for reference: if
      `plausible_src` is a full URL on a host
      other than `plausible.io` (e.g. `https://stats.example.com/js/script.js`),
      add that host to `VITE_PLAUSIBLE_SCRIPT_HOSTS` (comma-separated, exact
      hostnames) and **rebuild**. It is a `VITE_` var, so it is baked into the
      client bundle: put it in `.env.production` or the build environment.
      Setting it only at runtime (or only in wrangler `vars`) does not work.
      Without it the script silently stops loading; the stored setting is kept
      and works again once the host is listed. Also switch any `http://` URL to
      `https://`. Same-site proxy paths such as `/js/script.js` keep working
      with no change.
- [ ] **Initial role**: if `initial_role_name` in admin settings points at a
      role that grants admin access, point it at a non-admin role. Otherwise new
      signups get no role (see "Behavior changes").
- [ ] **Optional data repair (D1 deployments only).** Before this change, a
      write that failed halfway on D1 could leave an order marked paid with no
      credits. Find such orders:
  ```sql
  SELECT o.order_no, o.user_id, o.credits_amount FROM "order" o
  WHERE o.status = 'paid' AND o.credits_amount > 0
    AND NOT EXISTS (SELECT 1 FROM credit c
      WHERE c.order_no = o.order_no AND c.transaction_type = 'grant');
  ```
  Grant the missing credits from the admin console after checking each one.

### Breaking code changes (only if the project calls these directly)

- `deductForRefund(...)` was replaced by `planDeductForRefund(...)`, which
  returns `{ deducted, steps }`. Run the steps with `atomic()`.
- `consume(...)` no longer accepts `tx`. To charge credits together with your
  own writes, use `planConsume(...)` and put its `steps(q)` into the same
  `atomic()` call. `src/modules/ai-tasks/service.ts` shows how.
- `enforceMinIntervalRateLimit` no longer reads cookies. Passing `extraKey`
  now keys the limit to that value, the user id, **instead of** the IP.
- **Move these together:** `src/core/db/atomic.ts`,
  `src/modules/credits/service.ts`, `src/modules/payment/service.ts` and
  `src/modules/ai-tasks/service.ts`.

### Behavior changes users may notice

- **OAuth linking**: signing in with Google or GitHub no longer attaches to an
  existing password account whose email was never verified. This closes the
  pre-registration account takeover.
- **Endpoint secrets**: changing `openai_base_url`, `anthropic_base_url` or
  `r2_endpoint`, `telegram_api_base` or `notify_webhook_url` in settings now
  requires re-entering the matching secret.
- **Uploads**: at most 10 files and 20 MB per request, 10 MB per file. Only
  jpg/png/webp/gif/avif/heic are accepted. SVG is refused because it can carry
  script, and the stored extension comes from the MIME type, never the filename.
- **Rate limits**: requests are now limited per IP, and per user once signed in.
- **Initial role**: a role that grants admin access (`*`, `admin.*`) can't be
  set as `initial_role_name`, and signup also re-checks it. If an existing
  project already points `initial_role_name` at such a role, new users now get
  no role at all (an error is logged). Point it at a non-admin role.
- **Payment test amount**: `<provider>_test_amount` now applies only to users
  with `admin.access`. Everyone else pays the catalog price.
- **Credits**: `consume` rejects amounts that aren't positive integers, and
  fails with "insufficient credits" instead of under-deducting when the
  balance runs out mid-way.
- **Refunds**: refunding requires `admin.payments.refund`. Only `super_admin`
  holds it by default; the `admin` role no longer picks it up through
  `admin.payments.*`.
- **Admin order edit**: the status can only go from an unpaid order
  (`created`/`pending`) to `failed`. Paid, refunding and refunded states change
  only through checkout and refunds. Before this, moving a paid order back to
  pending let the next payment notification grant its credits again.
- **Checkout settlement** additionally requires `paid_at` to be empty and no
  existing grant for the order. New grants use `transaction_no =
grant_<orderNo>`, so the unique index allows one grant per order. Older
  rows keep their numeric transaction numbers.
- **Alipay / WeChat**: notifications are checked against the configured
  `app_id` / `mchid` and the order amount. Mismatches are rejected.
- **Embed IDs are validated**: `google_analytics_id`, `adsense_code`,
  `crisp_website_id`, `tawk_property_id`, `tawk_widget_id` must match their
  provider's format (see `src/lib/embed-ids.ts`), and `plausible_src` must be
  a same-site path or an https URL on `plausible.io` or on a host listed in
  the deployment env `PLAUSIBLE_SCRIPT_HOSTS` (since 2026-10-12; previously
  the build-time `VITE_PLAUSIBLE_SCRIPT_HOSTS`). Bad values are refused on save. Values already stored in the
  database that don't match are no longer rendered, so check these settings
  after upgrading.
- **Checkout return page**: after a successful payment the user now lands on
  `/settings/payments` by default (pricing block, `PricingTable`, and the
  checkout/callback fallbacks). If the project pointed it somewhere else on
  purpose, keep its own `callbackUrl`.
- **Admin search**: the search boxes on users, payments, subscriptions, credits,
  tickets and invite codes are case-insensitive on every database. They also
  match the account's email and name, and an exact user ID. Subscription search
  used to be ignored by the API; it now filters.

### New, no action needed

- `atomic()` / `guard()` in `src/core/db/atomic.ts`. See [atomic writes](docs/database.md).
- Admin Agent API (`/admin/agent`), the conversion funnel, overview KPIs and the
  `analytics_report` operation. See `docs/admin-agent.md`.
- `src/lib/sql-search.ts` for admin list search.
- `src/components/user-cell.tsx` (`UserCell`): avatar + name + email that
  links to `/admin/users/$id`. Payments, subscriptions, credits and tickets
  open it in a new tab.
- Admin users list: ID column with copy, effective roles column, and a
  `utm_source` filter (`users_sources` operation, `GET /api/admin/users/sources`,
  `users.read`). The subscriptions and credits list APIs now also return
  `userName` / `userImage`.
