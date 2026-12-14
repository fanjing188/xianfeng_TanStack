# 工具站 AI 开发入口

把产品目标、目标工作区和验收条件交给 Agent。先读根目录 [AGENTS.md](../AGENTS.md) 和 [项目进度](PROGRESS.md)，确认仓库、分支、worktree 与已有改动。从已有站点继续开发时，先运行 `pnpm site:info` 查看站点信息，再运行 `pnpm site:doctor` 检查本地准备情况。新站按 [quick-start](../.claude/skills/quick-start/SKILL.md) 从已确认提交的母模板工作区运行 `pnpm site:create --name <slug> --dir <绝对路径> --preset <light|server|saas>`，在指定路径创建独立站点。

## 从已有需求到本地交付

1. **读需求，确定首条流程。** 用户已完成调研。直接复用产品文档或简报，用一句话描述谁输入什么、得到什么、是否登录或收费、限制和失败时怎么办。只追问影响实现或授权的缺口。按下方预设选择最少必要能力，已有站保留原配置。简单项目无需另建 PRODUCT.md、BUSINESS.md 或 PAGES.md。
2. **安排页面。** 对公开页面按[SEO 规划](seo-planning.md)把现有关键词对应到用户任务，合并同义需求，确定入口、语言、内链与收录范围。无需另交一份关键词报告。
3. **设计并实现。** 新站用下方命令创建。Agent 优先依据参考图和品牌要求，缺省时从产品任务主动定一版，更新 `DESIGN.md` 与 `src/product/design.css`。按[设计系统](design-system.md)实现首页与工具工作区，其他页面沿用现有组件。先完成输入、处理、结果、失败恢复，再补必要说明与扩展能力。
4. **验收并交付。** 按改动范围选下方验证层级。上线前按[统一清单](../.claude/skills/launch-audit/SKILL.md)补查实际页面的 On-page SEO 和用户文案。复用同一版本、环境和范围的证据，只交一份报告。发布须另获授权。

上线后如需分析数据，再按[站点复盘](site-operations.md)执行。已有站新增工具从受影响的页面和能力开始，修缺陷直接复现并回归，纯样式或文案调整只核对相关页面及其语言版本。

## 按产品能力找实现

| 需求                               | 首要参考                                                                                                                                      | 需要验证的行为                                                                           |
| ---------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- |
| 公共工具页、导航、双语和表单       | [页面与国际化](frontend.md)、[表单](forms.md)、[new-page](../.claude/skills/new-page/SKILL.md)                                                | 从入口能找到工具，双语、桌面与手机都能完成首个用户流程                                   |
| 登录、用户中心、配额与访问控制     | [服务端](backend.md)、[安全规则](security.md)、[目录与公共能力](architecture.md)                                                              | 匿名、登录、无权限三种访问，服务端校验真实身份和能力                                     |
| 文件上传、转换、下载或历史         | [安全规则](security.md)、[数据库](database.md)                                                                                                | 文件类型、大小、所有权、私有链接、失败重试和历史数据兼容                                 |
| AI 生成、内容审核、队列和回调      | [任务系统](task-system.md)、[new-task](../.claude/skills/new-task/SKILL.md)、[图片渠道入口](../src/server/ai-tasks/image-providers.server.ts) | 产品按需选择渠道与模型，复用现有任务、审核、积分和私有结果流程，覆盖拒绝、失败和重复回调 |
| 付费、积分、订阅和退款             | [服务端](backend.md)、[原子写入](database.md)、[安全规则](security.md)                                                                        | 套餐价格由服务端目录决定，结算幂等，失败可恢复，明确真实调用授权                         |
| 客服、后台排查、用户事件和管理权限 | [后台 Agent 操作](admin-agent.md)、[用户行为事件](events.md)、[xianfeng-tanstack-admin](../.claude/skills/xianfeng-tanstack-admin/SKILL.md)   | 只开放已授权的操作，保护提示词、用户输入及私有结果                                       |
| 派生站同步模板                     | [升级说明](../UPGRADING.md)                                                                                                                   | 先确认同步基线，审查同路径改动、方言 schema、配置及权限                                  |

产品的工具、导航和功能组合优先放在 [src/product](../src/product/)。页面负责交互和展示，API 负责鉴权、解析和调用服务，模块负责业务，核心层负责可共享的基础设施。按实际产品需求声明能力，每项启用的能力都应有入口、服务端校验和可复现的验收步骤。接入 AI 时，API 凭证走现有服务端配置，渠道和模型由使用该能力的产品或功能选择。

## 记录变化

在[项目进度](PROGRESS.md)记录可见变化、验证证据、未验证原因与升级影响。可复用经验归入对应专题，人工迁移步骤写入 [UPGRADING.md](../UPGRADING.md)。凭据、原始输入与私有结果留在受控系统。

## 分层验收

设计专项用 `pnpm design:check`、`pnpm design:preview`（本地 `/dev/design`）和 `pnpm design:verify`，并通过统一验收检查实际产品页面。

- `pnpm verify:fast` 用于迭代中的快速检查。
- `pnpm verify:product` 用于核对产品配置和工具入口。
- `pnpm verify:ui` 用于页面浏览器验收，覆盖桌面与手机。
- `pnpm verify:full` 用于集成前完整检查。资金、迁移、真实供应商和部署按 [开发导航](README.md) 补专项验收并分别报告结果。

## 预览模板升级

在派生站工作区运行 `pnpm template:status` 查看当前站点、工作区状态、模板目标和最近一次 `Template-sync: <模板提交 SHA>`。默认读本地 upstream 默认分支引用，未设置时读取 `refs/remotes/upstream/main`。也可以运行 `pnpm template:diff --ref refs/remotes/upstream/main` 显式指定已经在本地的 Git 引用。脚本同样支持直接运行 `node scripts/template.mjs status` 或 `node scripts/template.mjs diff`。

助手读取 Git 的本地提交、引用和路径状态。工作区内容、Git 引用和数据库均保持原样。差异从站点第一父链最近一次 `Template-sync` 指向的提交算起，基线缺失、提交不可用或目标祖先关系无法确认时，`diff` 退出并提示人工核对。路径交集包含站点已提交变化和未提交变化，用于安排冲突审查。仍需核对 [UPGRADING.md](../UPGRADING.md) 中的跨文件依赖、手工移植、权限和测试要求。实际同步后，把对应模板 SHA 写入升级提交的 trailer。

## 从一条需求开始

```text
请从 xianfeng_Tanstack 已确认的本地提交创建独立工具站。
项目名称（英文 slug）：
产品文档地址或本地路径：
默认目录：~/Desktop/Projects/Commercial/<slug>/
可选补充：关键词、市场与语言、参考图或品牌、收费方式、功能限制。
复用文档中的需求和验收标准，选择必要能力，规划公开页面，主动定一版设计并实现首条用户流程。
交付站点位置、实际预览地址、桌面和手机验证、页面 SEO 与文案检查结果、限制及发布状态。
未经授权不迁移数据库、不调用付费服务、不推送或上线。

```

由 Agent 阅读文档并选择能力。命令只保存简报并创建工程，传入链接时不抓取网页。以下命令在母模板根目录执行，默认使用本地 HEAD 中的已提交文件。

```bash
pnpm site:create --name tiny-tools --example unit --example compress --dry-run
pnpm site:create --name tiny-tools --example unit --example compress --brief "浏览器本地处理文件"
pnpm site:create --name word-counter --example text --no-start
pnpm site:create --name word-counter --resume
```

目标必须是不存在的独立目录。简报保存在子站私有的 `.git/PRODUCT-BRIEF.md`，不会随 Git 同步。子站以 `main` 开始，记录本地模板基线，禁用向 upstream 推送。自行配置子站 origin 时保留 upstream。中断后使用相同目录和 `--resume`，已经完成的步骤会跳过。运行日志在子站的 `.git/site-install.log` 与 `.git/site-dev.log`。

- `light` 使用 TanStack 服务，浏览器计算，免登录、免数据库。可选 `unit`、`compress`。
- `server` 允许 `/api/tools/*`，默认免登录和数据库。可选 `text`，文本会发送到本站服务器。
- `saas` 开启身份、数据库及商业能力。选择 `ai` 或 `all` 自动使用此预设。仅在获得新站本地建库授权后，首次创建可加 `--init-db` 初始化全新 SQLite 和 RBAC。省略时不会建表，登录等能力需另行准备。演示 AI 使用固定图片，但使用站点实际任务和积分账本，只应在隔离测试站使用，使用测试账号及测试积分。生产前移除样例和对应 API。
- 原有站点保留 `legacy`。各预设及依赖关系见 [能力定义](../src/product/capabilities.ts)。编辑 [站点配置](../src/product/site.json) 中的 `overrides` 时同步关闭依赖项。例如关闭 tasks 也要关闭 ai。站点禁用的能力不能通过用户中心开关重新启用。
- `site:doctor` 检查本地工具、依赖目录、配置与样例入口。已有 schema 工作副本按模板的直接导出形式检查三张任务表，改用重导出时需人工复核。缺失文件由构建按原有规则准备。数据库文件是否存在单独列出，不表示数据库可连接、已迁移或权限已初始化。

## 新增工具

1. 在 [工具登记表](../src/product/tools.ts) 的 `productTools` 中添加产品条目。工具 ID 和路径必须唯一，提供中英文标题和简介、分类、执行方式、能力依赖和公开收录状态。算法与业务服务留在子站产品目录。仅在选择样例时复制 [示例](../examples/) 路由。
2. 在 `src/routes/tools/` 新增对应文件路由并设置 `head: () => toolHead('工具标识')`。按需复用 [工具框架](../src/components/tools/tool-frame.tsx)。服务端操作走对应的 API，按业务验证用户身份、归属和参数。单个公开工具从首页跳转直达，多个工具从首页目录进入。
3. `public` 控制目录可见性，私有数据仍需服务端授权。`indexable` 控制站点地图、llms 发现文件、结构化数据和 noindex。样例默认不收录。将样例改为产品时从 examples 列表移除，改用正式条目并复核路由和 API。
4. 运行 `pnpm verify:product` 验收当前站。初次使用时如缺少浏览器，运行 `pnpm exec playwright install chromium`。证据在 `.verify/`。母模板的 `pnpm verify:ui` 另建轻量、同步 API 和混合三个临时站，使用隔离数据库、模拟供应商和本地回环端口。工作区验证会包含未暂存源码，提交门禁仍只检查暂存快照。产品自定义流程需添加相应断言。
