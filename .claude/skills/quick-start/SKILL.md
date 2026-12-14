---
name: quick-start
description: 从产品简报、参考图或品牌要求启动一个独立工具站，选择预设和首条用户流程，形成产品设计并验证。
argument-hint: "<站点名称、产品简报或文档地址、参考图或品牌要求>"
user-invocable: true
---

# Quick Start — $ARGUMENTS

先读 [AGENTS.md](../../../AGENTS.md)、[项目进度](../../../docs/PROGRESS.md) 和 [工具站开发入口](../../../docs/tool-development.md)。确认母模板提交、站点目标目录和任务权限。已有站点先用 `pnpm site:info` 和 `pnpm site:doctor` 核对工作区与能力。模板同步按 [UPGRADING.md](../../../UPGRADING.md) 预览和移植。

## 1. 从简报创建站点

直接复用已有产品资料。按[四步流程](../../../docs/tool-development.md)选预设，并按[页面规划](../../../docs/seo-planning.md)确定首条流程涉及的公开入口。只在获得明确授权后使用 `--init-db`。

在母模板中执行，目标为独立目录。先用 `--dry-run` 查看计划，必要时用 `--no-start` 跳过启动。选项见 `pnpm site:create --help`。

```bash
pnpm site:create --name my-tool --dir /absolute/path/my-tool --preset light --dry-run
```

创建过程保存私有简报到子站 `.git/PRODUCT-BRIEF.md`，在本地生成初始 `DESIGN.md` 与 `src/product/design.css`，保留 upstream 和模板同步基线。传入产品文档链接由 Agent 按授权读取。需要配置远程仓库时，使用派生站自己的 origin。

## 2. 定一版设计

进入子站，按[设计系统](../../../docs/design-system.md)从产品任务、参考图与品牌要求更新初始设计。

## 3. 接入工具与配置

根据 [工具开发入口](../../../docs/tool-development.md) 登记产品能力、入口和正式路由。单工具优先让用户直达操作，多工具提供可浏览的目录。已有能力通过统一服务接入，需要跟踪生命周期时按 [任务系统](../../../docs/task-system.md) 处理。新页面使用 TanStack Router，查询走现有 API 客户端，文案写入中英文消息，品牌标识优先用用户提供的可公开资源。子站仅展示产品自身品牌，不添加模板署名。

在站点的本地环境设置公开名称、描述、域名和必要服务配置。密钥写入项目已有的受控配置。对手动初始化的新建数据库，遵守 [环境指引](../../../docs/setup.md) 并确认 schema 工作副本与方言。已有站点保留自定义 schema。

## 4. 验收与交付

按[分层验收](../../../docs/tool-development.md#分层验收)选择检查，复用结果填写[统一报告](../launch-audit/SKILL.md)。交付站点位置和实际可用的预览地址。

## 既有营销站与可选模块

已有 legacy 项目沿用原站路由和外观，不运行新站创建命令。若用户要求调整营销页，分别确认产品资料来源和视觉参考。有独立内容源时以该内容源为准，只有参考站时使用自己的产品信息，只有描述时从用户的核心任务组织页面。按实际需求重组首页区块，保留公共组件、语言切换与已有业务入口。

- 核对中英文元数据、站点名和公共域名。优先使用用户提供的 Logo 和 favicon，缺少时可用产品首字与品牌色生成清晰的 SVG 标记，并在浏览器标签和导航中检查。
- 需要登录、定价或控制台时复用现有页面、权限和结算服务。需要独立业务任务时按 [任务系统](../../../docs/task-system.md) 登记，使用已有 AI 流程处理积分与结果。不要让未启用的功能出现在导航中。
- 上线准备时按产品的实际数据处理方式核对双语隐私与服务条款，检查页脚链接、登录回跳和订阅入口。保留已有站点的定制内容，记录仍需站长确认的资料。
