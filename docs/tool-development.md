# 工具站 AI 开发入口

先读 [AGENTS.md](../AGENTS.md) 和[项目进度](PROGRESS.md)，确认目标、工作区及授权。新站复制下方[任务提示词](#从一条需求开始)。已有站按[开发导航](README.md#按目标选入口)组合本次相关步骤，需要工程诊断时用 `pnpm site:doctor`。

## 从已有需求到交付

1. **选能力**。直接用已有需求描述首条用户流程、输入输出、数据保留、失败和费用，按[能力矩阵](product-capabilities.md)选最小预设。只合并询问影响决策的缺口。
2. **建站**。按[创建示例](#创建示例)从母模板已提交版本创建独立项目。公开页面按[SEO 规划](seo-planning.md)确定入口、语言、收录和必要政策页面。
3. **实现**。品牌与参考图优先，按[设计系统](design-system.md)定稿首页和工具工作区。按[任务入口](README.md#按目标选入口)复用现有模块，跑通输入、处理、结果和失败恢复，同步落实服务端权限与费用。
4. **按需配置**。无需接入或调整服务时跳过，整站上线前仍核对已启用服务。否则按[自主配置](agent-configuration.md)查现状、配置、验证和排错。生成产品另查[AI 专项](ai-product.md)。
5. **交付**。按[分层验收](#分层验收)复用证据，用[统一报告](../.claude/skills/launch-audit/SKILL.md)说明完成度和阻塞。获准后才发布，实际上线后按需[复盘](site-operations.md)。

## 按产品能力找实现

产品的工具、导航和功能组合优先放在 [src/product](../src/product/)。页面负责交互和展示，API 负责鉴权、解析和调用服务，模块负责业务，核心层负责可共享的基础设施。按实际产品需求声明能力，每项启用的能力都应有入口、服务端校验和可复现的验收步骤。接入 AI 时，API 凭证走现有服务端配置，渠道和模型由使用该能力的产品或功能选择。

## 记录变化

在[项目进度](PROGRESS.md)记录可见变化、验证证据、未验证原因与升级影响。可复用经验归入对应专题，人工迁移步骤写入 [UPGRADING.md](../UPGRADING.md)。凭据、原始输入与私有结果留在受控系统。

## 分层验收

以[最短验证路径](README.md#最短验证路径)为唯一命令选择表。按版本、环境、实际覆盖的页面和用户操作复用证据。产品专属流程、真实支付与审核不可仅凭通用自动测试判定通过。

## 预览模板升级

在派生站按[升级说明](../UPGRADING.md#how-to-upgrade-every-time)查提交基线和冲突路径，核对同步范围以及迁移、配置和发布所需授权。

## 从一条需求开始

```text
用 xianfeng_Tanstack 创建独立网站。
项目名称（英文 slug）：
产品文档地址或路径：
本机目录（留空用 ~/Desktop/Projects/Commercial/<slug>/）：
可选：市场与语言、品牌与参考图、关键词、收费方式和指定服务商。

按模板流程开发并验收。用已授权接口或浏览器自主配置和排错，只在必须本人操作或决策时联系我，接管后继续。
交付预览地址、验证结果和上线阻塞。未经授权不改敏感配置、不迁移数据库、不做真实外部测试、不产生费用、不推送或上线。
```

## 创建示例

默认路径为 `~/Desktop/Projects/Commercial/<slug>/`，也可以用 `--dir` 指定独立目录。由 Agent 阅读文档并选择能力。命令只保存简报并创建工程，传入链接时不抓取网页。以下命令在母模板根目录执行，默认使用本地 HEAD 中的已提交文件。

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
- 原有站点保留既有预设。新站可改用独立的 `use` 列表，按[能力矩阵](product-capabilities.md)核对自动补齐的依赖。各预设及依赖关系见 [能力定义](../src/lib/capability-dependencies.mjs)。编辑 [站点配置](../src/product/site.json) 中的 `overrides` 时同步关闭依赖项。例如关闭 tasks 也要关闭 ai。站点禁用的能力不能通过用户中心开关重新启用。
- `site:doctor` 检查本地工具、依赖目录、配置与样例入口。已有 schema 工作副本按模板的直接导出形式检查三张任务表，改用重导出时需人工复核。缺失文件由构建按原有规则准备。数据库文件是否存在单独列出，不表示数据库可连接、已迁移或权限已初始化。

## 新增工具

生图工具同时按[注册生图工具](ai-product.md#注册生图工具)登记，核对后台有效模型、提交 ID、使用档位与历史。仅新增展示入口时复用原功能 ID。

1. 在 [工具登记表](../src/product/tools.ts) 的 `productTools` 中添加产品条目。工具 ID 和路径必须唯一，提供中英文标题和简介、分类、执行方式、能力依赖和公开收录状态。算法与业务服务留在子站产品目录。仅在选择样例时复制 [示例](../examples/) 路由。
2. 在 `src/routes/tools/` 新增对应文件路由并设置 `head: () => toolHead('工具标识')`。按需复用 [工具框架](../src/components/tools/tool-frame.tsx)。服务端操作走对应的 API，按业务验证用户身份、归属和参数。单个公开工具从首页跳转直达，多个工具从首页目录进入。
3. `public` 控制目录可见性，私有数据仍需服务端授权。`indexable` 控制站点地图、llms 发现文件、结构化数据和 noindex。样例默认不收录。将样例改为产品时从 examples 列表移除，改用正式条目并复核路由和 API。
4. 运行 `pnpm verify:product` 验收当前站。初次使用时如缺少浏览器，运行 `pnpm exec playwright install chromium`。证据在 `.verify/`。母模板的 `pnpm verify:ui` 另建轻量、同步 API 和混合三个临时站，使用隔离数据库、模拟供应商和本地回环端口。工作区验证会包含未暂存源码，提交门禁仍只检查暂存快照。产品自定义流程需添加相应断言。

## 后续自动化候选

以下为规划，当前不执行。优先改进能力推荐、双语简介、配置诊断和验证复用。其次评估生成工具、AI 接入、SEO 与文案检查、后台配置进度和升级影响分析。最后依据实测优化轻量站构建和依赖。
