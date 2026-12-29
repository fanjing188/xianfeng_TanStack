# xianfeng_Tanstack 开发导航

先完整阅读 [AGENTS.md](../AGENTS.md) 和[项目进度](PROGRESS.md)，核对目标分支、工作树、已有改动及授权范围。下表集中维护仓库 Skill 和专题入口。选出任务涉及的**所有**行并读完对应指南，组合判断实现和验证范围。已有需求、设计和同版本验收记录可以复用。运行环境无法自动发现 Skill 时直接打开链接。

## 工具站开发入口

新站从[建站提示词与五阶段流程](tool-development.md)开始。已有站按下表直达涉及的环节。只改文案或样式时核对相关页面和语言，涉及公开内容再查 SEO。仅浏览器本地处理的工具保持离线。

## 按目标选入口

本模板使用常驻 Node.js 服务或 Docker 自部署。查看[本地摘要](setup.md)，反馈引擎问题时按[脱敏清单](../CONTRIBUTING.md)操作。

| 目标                                 | 必读入口                                                                                                                                                                                                                                                                           | 交付重点                                                                                   |
| ------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| 从需求创建新站                       | [quick-start](../.claude/skills/quick-start/SKILL.md)、[五阶段流程](tool-development.md)、[能力矩阵](product-capabilities.md)                                                                                                                                                      | 选最小预设，light 与 server 默认免数据库和登录                                             |
| 新增或调整工具                       | [工具接入](tool-development.md#新增工具)、[能力矩阵](product-capabilities.md)                                                                                                                                                                                                      | 核对工具注册、首页入口、API 门控、双语元数据和空态至失败恢复                               |
| 新增业务模块、API 或用户及后台页面   | [服务端](backend.md)、[new-module](../.claude/skills/new-module/SKILL.md)、[new-page](../.claude/skills/new-page/SKILL.md)                                                                                                                                                         | 查现有模块，服务端鉴权及校验，覆盖业务和导航入口                                           |
| 静态页面、公开内容或搜索展示         | [new-static-page](../.claude/skills/new-static-page/SKILL.md)、[SEO 规划](seo-planning.md)、[launch-audit](../.claude/skills/launch-audit/SKILL.md)                                                                                                                                | 核对双语、内链、收录范围、主页面和真实页面文案，按需用 copy 或 seo 验收                    |
| 前端、样式、双语和设计               | [页面与国际化](frontend.md)、[国际化与性能](i18n-guide.md)、[设计系统](design-system.md)、[design-theme](../.claude/skills/design-theme/SKILL.md)。按需读 [clone-website](../.claude/skills/clone-website/SKILL.md) 或 [generate-image](../.claude/skills/generate-image/SKILL.md) | 先读站点 DESIGN.md，复用组件和变量，检查桌面和手机                                         |
| 数据查询、提交和表单                 | [数据请求与表单](forms.md)                                                                                                                                                                                                                                                         | 复用 Query、API client 和表单校验，覆盖加载、空态、失败和重复提交                          |
| 修复缺陷                             | [先复现再修复](#先复现再修复)、同类实现及受影响领域的指南                                                                                                                                                                                                                          | 用同一用例确认原症状与修复结果，回归相邻行为                                               |
| 日常优化或通用能力调整               | [日常优化与公共能力调整](#日常优化与公共能力调整)、[目录与公共能力](architecture.md)                                                                                                                                                                                               | 核对真实调用和约束，记录改动前后结果与子站影响                                             |
| 异步任务、回调、轮询或故障排查       | [任务系统](task-system.md)、[new-task](../.claude/skills/new-task/SKILL.md)、[系统日志](system-logs.md)                                                                                                                                                                            | 区分未受理和正式任务，检查受理、终态、重试、日志脱敏和恢复                                 |
| AI 生图、写作、视频或内容审核        | [AI 专项](ai-product.md)、[任务系统](task-system.md)                                                                                                                                                                                                                               | 核对渠道和模型、提交与输出审核、费用、私有交付与失败补偿                                   |
| 支付、积分、订阅、退款或付费投稿     | [服务端](backend.md)、[安全规则](security.md)、[原子写入](database.md#atomic-writes-money-credits-anything-multi-statement)，涉及投稿另读[付费投稿](guest-posts.md)                                                                                                                | 服务端目录和订单快照、签名及商户金额币种核验、并发幂等与退款恢复                           |
| 权限、身份或后台 Agent 操作          | [安全规则](security.md)、[后台分权](admin-access-boundaries.md)、[后台 Agent](admin-agent.md)、[xianfeng-tanstack-admin](../.claude/skills/xianfeng-tanstack-admin/SKILL.md)                                                                                                       | 核对页面、API 与 MCP 权限，覆盖所有者、撤权、角色上限和敏感字段                            |
| 活动、签到、注册奖励或购买加赠       | [活动与奖励策略](rewards.md)、[积分包加赠](pack-promotions.md)，涉及试用再读[访客与免费活动](guest-access.md)                                                                                                                                                                      | 按活动类型检查资格、时间窗、上限、有效期、防刷、并发和已承诺订单，预算等运营数据留在服务端 |
| 访客提交、购买、找回或额度           | [访客与免费活动](guest-access.md)、[安全规则](security.md)                                                                                                                                                                                                                         | 检查访客与正式身份、设备和 IP、预算预留与结算、私有结果和授权找回                          |
| 统计、埋点、第一方流量或 Google 报表 | [统计与埋点](analytics-tracking.md)、[流量中心](traffic-center.md)，涉及 Google 另读 [Google 只读同步](google-traffic-sync.md)，业务事件另读[事件](events.md)                                                                                                                      | 定义转化及采集范围，检查同意、脱敏、归因。Google 核对独立开关、只读授权、缓存隔离与撤权    |
| 流量或上线后复盘                     | [站点运营](site-operations.md)、[单站运营与常驻调度](site-ops.md)、[traffic-review](../.claude/skills/traffic-review/SKILL.md)，涉及爬虫另读[边缘请求头](cloudflare-traffic-headers.md)和 [GEO](geo-analytics.md)                                                                  | 用有权读取的数据核对口径，区分缺失与零值，记录可验证的调整                                 |
| 环境、服务配置、排错或续办           | [本地环境](setup.md)、[自主配置](agent-configuration.md)、[服务字段](provider-setup.md)、[状态记录](configuration-guide.md)                                                                                                                                                        | 先核对环境、授权和现有资源，按需配置与联调，必要时接管后继续                               |
| 数据库与迁移                         | [数据库](database.md)、[升级说明](../UPGRADING.md)                                                                                                                                                                                                                                 | 三方言模板同改，保护站点工作 schema，区分 SQL 审阅和经授权执行，分运行时验证               |
| 派生站同步模板                       | [升级说明](../UPGRADING.md#how-to-upgrade-every-time)                                                                                                                                                                                                                              | 运行 `pnpm template:preflight`，核对基线和迁移提示，保护产品定制，分开处理代码、数据与发布 |
| 验收、上线或回退                     | [launch-audit](../.claude/skills/launch-audit/SKILL.md)、[容器构建](container-build.md)                                                                                                                                                                                            | 选择适用验收模式。分别记录本地实测、迁移、外部联调、上线与回退准备，按授权操作             |
| 提交与整合                           | [安全扫描](../.claude/skills/security-scan/SKILL.md)、[提交门禁](#提交门禁)、[项目进度](PROGRESS.md)                                                                                                                                                                               | 仅暂存本任务文件，报告验证、未验证项和升级影响。中文提交信息及 noreply 身份                |

## 按需查阅

从[架构目录与公共导出](architecture.md)找现有入口。后台排障先读取获准的操作目录，再分别查正式任务、未受理记录、系统日志与管理审计。调用方、SDK、配置字段或运行环境有变化时，追到实际使用方后再定验证范围。

### 先复现再修复

1. 记录触发入口、环境与版本、相关开关或账号权限，以及预期与实际结果。优先使用本地隔离和测试数据。暂未复现时记录查过的范围和缺失证据。
2. 沿页面、API、服务及数据定位发生偏差的层，修复最靠近根因的实现。已有测试无法捕获该问题时补定向回归。资金、积分和权限按 AGENTS.md 补含并发的测试。
3. 用相同输入和前置条件复跑，核对相关旧数据、正常路径及失败路径。按影响范围追加专项或页面 Playwright 验收，记录证据与未验证项。

### 日常优化与公共能力调整

1. 从现有需求和真实调用定位问题，记录可复测的基线。样式或性能等只改相关步骤。涉及公共接口时查能力关闭、权限、默认行为、旧数据、重试和并发。
2. 沿[架构目录](architecture.md)复用公共实现。子站经验回流时抽取通用契约、开关或适配器，品牌、路径、工具 ID、供应商及产品默认留在产品层。先列明确认受到影响的调用方、预设和已有子站。
3. 用原场景复测并按需验收代表性预设，记录变化及数据、权限、配置、公开导出的影响。需要子站行动时同步专题文档和 [UPGRADING.md](../UPGRADING.md)，子站代码同步、迁移和发布分别确认范围与授权。

## 提交门禁

安装依赖并启用 Husky 后，提交时先格式化和扫描暂存差异，再运行 `pnpm check:staged`。手工运行前先暂存本次改动。`pnpm check:all` 对 Git 索引快照运行全部门禁套件。两者使用临时 SQLite 工作副本，未暂存内容和站点私有配置不参与快照。首次编译翻译可能需要下载 Inlang 插件。

工作区和索引的门禁子进程均移除 `ACTIVITY_TEST_PG_URL`、`ATOMIC_PG_URL` 和 `ATOMIC_D1`。需要验证其他数据库时，单独运行获准的专项。直接执行 `pnpm test:activities` 会读取 `ACTIVITY_TEST_PG_URL`，本地 SQLite 验收前应确认该变量未设置。

- [指南检查](../scripts/check-guides.mjs)按 UTF-8 字节检查 AGENTS.md 的 24 KiB 预算、末尾标记、核心章节和 18 组约束。同步检查本地链接与章节、命令、模块索引和 Skill 导航。真实工作树另查三个共享 Skill 入口。规则变更应在[回归测试](../tests/guide-rules.test.ts)中证明误删会失败，并人工核对条件、例外、授权和原意。检查通过无法证明某个 Agent 实际读完或理解了全文。
- 每次检查任务注册和写入口。数据库契约核对三个模板的表名、字段名、可空性、主键和列唯一性。索引、外键、默认值、类型差异和真实迁移另行审查。
- 架构门禁拦截 API 直连 `db()`、跨模块私自导入、前端越层与裸 `fetch`、`db().transaction()`、绕过统一 AI 流程、非 `legacy` 站未登记 `/api/*` 门控、工具注册表及双语键漂移。
- 后台业务路由沿用 `src/routes/api/admin/tasks.ts` 的薄封装。路径、方法、操作名和明确权限须与 `src/lib/admin-operations.ts` 对齐。已有八个 Agent 基础接口走独立鉴权或公开资源逻辑，单独审查。专项测试继续覆盖所有者隔离、角色上限与敏感字段。
- [测试选择](../scripts/gate-plan.mjs)按路径和代码差异合并。AI 联查任务、审核和结算，资金与回调联查支付及原子写入，活动变更自动选活动、支付和原子写入，Google 流量变更自动选第一方流量及 Google 专项。数据库模板变更触发全部门禁套件。上传另查文件类型、大小、所有权和私有链接。
- 选测依赖命名，间接调用可能漏选。高风险变更手动运行全套和适用专项。未安装钩子的环境显式执行安全扫描和门禁。遇到 HIGH 发现停止提交。

## 最短验证路径

按任务组合足以覆盖目标的入口。以 [package.json](../package.json) 和[验证脚本](../scripts/verify.mjs)为准。已有结果须匹配版本、依赖、配置、环境和覆盖范围。工作区结果与提交时的暂存快照及安全扫描分别核对。

| 场景                    | 验证入口                                                         | 覆盖与补查                                                                             |
| ----------------------- | ---------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 文档、Skill             | `pnpm check:guides`                                              | 核对入口、路径和受检查的命令，再查章节链接、授权语义和示例                             |
| 日常代码                | `pnpm verify:fast`                                               | 工作区基础检查与按改动选测，浏览器另验                                                 |
| 当前站配置、工具        | `pnpm verify:product`                                            | 指南、架构、设计、产品测试和当前站浏览器流程                                           |
| 页面和交互              | `pnpm verify:ui`                                                 | Playwright 桌面、平板和手机。母模板 legacy 另含临时配置，产品专属流程需定向验收        |
| 设计专项                | `pnpm design:check`、`pnpm design:verify`                        | 后者含静态设计和浏览器验收，单独预览用 `pnpm design:preview`                           |
| 重大变更、完整集成      | `pnpm verify:full`                                               | 工作区全套门禁、构建、类型检查和浏览器，按影响补专项及运行时验证                       |
| 应用或构建代码          | `pnpm build`、`pnpm exec tsc --noEmit`                           | 缺少匹配结果时先构建生成路由和翻译，再查类型                                           |
| 层级、后台与数据库契约  | `pnpm check:arch`、`pnpm check:contracts`                        | 另验会话、角色及实际方言                                                               |
| 任务和访客              | `pnpm check:tasks`、`pnpm test:tasks`                            | 受理、拒绝、终态、重试与权益                                                           |
| 后台权限                | `pnpm test:admin`                                                | 无权限、部分权限和允许访问，按需补账号切换及撤权                                       |
| AI 和审核               | `pnpm test:ai`、`pnpm test:moderation`                           | 默认使用模拟适配器，真实外部调用需授权                                                 |
| 支付、积分和投稿        | `pnpm test:payment`、`pnpm test:atomic`、`pnpm test:guest-posts` | 按链路覆盖并发、幂等、原子结算和退款                                                   |
| 活动与奖励              | `pnpm test:activities`、`pnpm test:atomic`                       | 包含奖励策略，按[活动验收](rewards.md#权限与验证)补购买加赠和领取页面                  |
| 流量分析与 Google       | `pnpm test:traffic`、`pnpm test:traffic:google`                  | 第一方、Google 报表按范围分别验收，真实 OAuth 与报表查询需授权                         |
| 站点运营、调度与性能    | `pnpm test:ops`、`pnpm verify:performance`                       | 站点运营清单/搜索推送、Node 常驻调度防重入、公开页首屏词表隔离与体积预算               |
| D1、PostgreSQL 原子写入 | `pnpm test:atomic:d1`、`pnpm test:atomic:pg`                     | 分别使用本地 D1 与授权的隔离 PostgreSQL。PG 需设置 `ATOMIC_PG_URL`，缺环境记为 UNKNOWN |
| 暂存门禁                | `pnpm check:staged`、`pnpm check:all`                            | 自动选测或全部门禁套件，均基于 Git 索引。安全扫描另查暂存差异                          |

页面改动记录桌面和手机的具体操作结果。没有所需浏览器、运行时或授权时，将对应结果记为 UNKNOWN。在[项目进度](PROGRESS.md)记录改动、验证证据、未验证项和升级影响。

## 可直接交给 Agent 的任务

> 完整阅读 AGENTS.md，按 docs/README.md 组合相关流程。目标是【功能或问题】，验收条件是【用户能观察到的结果】，允许范围是【仓库、分支与获准的操作】。优先复用现有实现，完成后报告验证证据、未验证项和上线前需要单独处理的事项。
