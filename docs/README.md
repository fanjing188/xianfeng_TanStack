# xianfeng_Tanstack 开发导航

[每日签到与限时奖励](rewards.md) · 后台配置、领取上限、积分有效期与验收。

这是面向 Agent 快速开发和持续迭代的 SaaS 模板。给 Agent 一个目标、验收条件和允许操作的范围，让它完整阅读 [AGENTS.md](../AGENTS.md)。仓库自带工作流程，支持直接阅读 Markdown，无需全局 Skill、特定编辑器或协同平台。

## 工具站开发入口

新站直接使用[建站提示词与五阶段流程](tool-development.md)。已有站按下表选一项，沿用已有需求、设计和验收记录。

规划或调整统计时按[统计与埋点工作流](analytics-tracking.md)定义转化、接入现有统计入口并验证隐私。已有数据可按[流量分析中心](traffic-center.md)和 [traffic-review](../.claude/skills/traffic-review/SKILL.md)做只读复盘。

免登录商业站按[访客与免费活动指南](guest-access.md)配置提交、购买、设备与 IP 次数、预算和可选人机验证。仅浏览器本地工具保持离线。

## 按目标选入口

| 目标                         | 先读                                                                                                                                                | 交付重点                                                               |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------- |
| 从产品需求启动新站           | [quick-start](../.claude/skills/quick-start/SKILL.md)                                                                                               | 按需选能力，免登录工具跳过账号与数据库初始化                           |
| 配置服务、排错或续办         | [自主配置](agent-configuration.md)、[字段](provider-setup.md)、[状态](configuration-guide.md)                                                       | 查缺项、执行、验证，必要时交接                                         |
| 判断需要哪些服务             | [产品能力矩阵](product-capabilities.md)                                                                                                             | 按实际输入输出、保存和收费方式推荐                                     |
| AI 生图、写作、视频          | [AI 专项](ai-product.md)、[任务系统](task-system.md)                                                                                                | 核对真实渠道、审核覆盖、私有结果和费用                                 |
| 规划公开页面与内链           | [SEO 规划](seo-planning.md)                                                                                                                         | 合并相同意图，明确主页面和收录范围                                     |
| 改文案或检查搜索展示         | [页面验收](../.claude/skills/launch-audit/SKILL.md)                                                                                                 | 选 copy 或 seo，核对真实页面及各语言版本                               |
| 上线后复盘                   | [站点运营](site-operations.md)                                                                                                                      | 根据已授权数据分析问题，记录一次可验证的调整                           |
| 修复缺陷、迭代已有功能       | [项目进度](PROGRESS.md) 和最近的同类实现                                                                                                            | 先复现，沿页面、API、服务、数据库定位，补回归用例                      |
| 新增业务 API 或页面          | [new-module](../.claude/skills/new-module/SKILL.md)、[new-page](../.claude/skills/new-page/SKILL.md)                                                | 服务端鉴权与校验，双语页面，覆盖空态和失败态                           |
| 提交后台任务、接收回调或轮询 | [new-task](../.claude/skills/new-task/SKILL.md) 和 [接入规范](task-system.md)                                                                       | 先确定受理与终态，复用已有 AI 流程，其他类型按需注册                   |
| 后台排查任务                 | [Agent 接口](admin-agent.md) 和 [xianfeng-tanstack-admin](../.claude/skills/xianfeng-tanstack-admin/SKILL.md)                                       | 先发现授权操作，分开查正式任务、[系统日志](system-logs.md)和未受理记录 |
| 工具站设计、页面内容         | [design-theme](../.claude/skills/design-theme/SKILL.md)、[new-static-page](../.claude/skills/new-static-page/SKILL.md)                              | 先读 [P0 设计规范](design-system.md)，检查桌面和手机                   |
| 子站同步母模板               | [升级说明](../UPGRADING.md)                                                                                                                         | `pnpm template:status` 找基线，`pnpm template:diff` 预览差异           |
| 上线前验收                   | [launch-audit](../.claude/skills/launch-audit/SKILL.md)、[容器构建](container-build.md)、[Cloudflare](../.claude/skills/deploy-cloudflare/SKILL.md) | 分开报告本地验证、构建、迁移和发布状态                                 |

## 按需查阅

- 初始化、环境变量和沙箱见[环境](setup.md)，找文件或公共函数见[目录与公共能力](architecture.md)。
- 视图见[页面与国际化](frontend.md)，查询和提交见[数据请求与表单](forms.md)。按参考站搭建用 [clone-website](../.claude/skills/clone-website/SKILL.md)，装饰图用 [generate-image](../.claude/skills/generate-image/SKILL.md)。
- 接口分层见[服务端](backend.md)，身份、支付、回调与密钥见[安全规则](security.md)，多步写入见[数据库](database.md)。
- [用户行为事件](events.md)和[付费投稿](guest-posts.md)各有独立规则。
- 无法自动发现 Skill 时直接打开对应链接。核心规则保留在 AGENTS.md，专题手册补充细节。

## 提交门禁

安装依赖并启用 Husky 后，提交时先格式化和扫描暂存差异，再运行 `pnpm check:staged`。手工运行前先暂存本次改动。用 `pnpm check:all` 对 Git 索引快照运行全部门禁套件。两者都使用临时 SQLite 工作副本。未暂存内容和站点私有配置不参与快照。首次编译翻译可能需要下载 Inlang 插件。

- 每次检查完整规则章节、文档引用、任务注册和写入口。用 `pnpm check:contracts` 对照三个数据库模板的表名、字段名、可空性、主键和列唯一性。用 `pnpm check:arch` 静态拦截 API 直连 `db()`、跨模块私自导入、前端越层与裸 `fetch`、`db().transaction()`、绕过统一 AI 流程、非 `legacy` 站未登记 `/api/*` 门控、工具注册表及双语键漂移。索引、外键、默认值、类型差异和真实迁移另行审查。
- 后台业务路由沿用 `src/routes/api/admin/tasks.ts` 的薄封装。路径、方法、操作名和明确权限须与 `src/lib/admin-operations.ts` 对齐。已有八个 Agent 基础接口使用独立鉴权或公开资源逻辑，单独审查。仍需测试所有者隔离、角色上限与敏感字段。
- [测试选择](../scripts/gate-plan.mjs)按路径和代码差异合并相关测试。涉及 AI 生成时联查任务、审核和结算，涉及资金与回调时联查支付和原子写入。上传另查文件类型、大小、所有权和私有链接。修改数据库模板触发全部门禁套件。
- 选测依赖命名，跨模块间接调用可能漏选。涉及高风险链路时手动运行全套，并执行下方构建与适用的专项验收。未安装钩子的环境需显式执行安全扫描和门禁。

## 最短验证路径

按本次任务选择能覆盖目标的入口，不按表逐个运行。以 [package.json](../package.json) 和 [验证脚本](../scripts/verify.mjs) 为准。

| 场景               | 首选入口              | 覆盖与补查                                                                  |
| ------------------ | --------------------- | --------------------------------------------------------------------------- |
| 文档或 Skill       | `pnpm check:guides`   | 核对入口、路径和受检查的命令，另查授权语义与示例                            |
| 日常代码           | `pnpm verify:fast`    | 工作区基础检查与按改动选测，未含浏览器                                      |
| 当前站配置与工具   | `pnpm verify:product` | 指南、设计、产品测试与当前站浏览器流程                                      |
| 页面和交互         | `pnpm verify:ui`      | 桌面、平板、手机。母模板 legacy 另含临时配置                                |
| 设计专项           | `pnpm design:check`   | 预览用 `pnpm design:preview`。`pnpm design:verify` 已包含静态设计和 UI 验收 |
| 重大变更与完整集成 | `pnpm verify:full`    | 工作区全套门禁、构建、类型检查与浏览器。按实际覆盖补业务测试                |

已有结果须匹配版本、依赖、配置、环境和覆盖范围。只补缺项或复测变化，工作区验证不能替代提交时的暂存快照与安全扫描。

- 任务运行 `pnpm check:tasks` 和 `pnpm test:tasks`。后台权限运行 `pnpm test:admin`，覆盖无权限、部分权限和允许访问三种情形。
- AI 渠道运行 `pnpm test:ai`，审核运行 `pnpm test:moderation`。默认使用模拟适配器，真实付费调用需授权。
- 积分或多步写入运行 `pnpm test:atomic`，涉及 D1 加跑 `pnpm test:atomic:d1`。投稿运行 `pnpm test:guest-posts`。
- 应用或构建代码变更且缺少对应结果时运行 `pnpm build` 生成路由和翻译，再运行 `pnpm exec tsc --noEmit`。页面用 Playwright 验收桌面和手机，记录操作结果。没有可用浏览器时说明缺口。
- 更新 [项目进度](PROGRESS.md)，写明改动、实测、未验证项和升级影响。提交前按 [安全扫描](../.claude/skills/security-scan/SKILL.md) 检查本次差异。

## 可直接交给 Agent 的任务

> 完整阅读 AGENTS.md，按 docs/README.md 补充相关流程。目标是【功能或问题】，验收条件是【用户能观察到的结果】，允许范围是【仓库、分支、是否允许提交和合并】。优先复用现有实现，完成后报告验证证据、未验证项和上线前需要单独处理的事项。
