---
name: quick-start
description: 从已有需求创建独立站点，匹配能力、规划页面、引导配置服务、联调并交付。
argument-hint: "<站点名称、产品简报或文档地址、参考图或品牌要求>"
user-invocable: true
---

# Quick Start — $ARGUMENTS

新站执行[五阶段流程](../../../docs/tool-development.md)。已有站从[任务导航](../../../docs/README.md)直接进入对应步骤。升级按 [UPGRADING.md](../../../UPGRADING.md) 核对基线。

1. 读取已有简报和[能力矩阵](../../../docs/product-capabilities.md)。确定名称、首条用户流程与最小预设，合并询问必要的商业及授权决策。
2. 从母模板已提交 HEAD 预览创建计划。确认目标是独立且不存在的目录后去掉 `--dry-run` 创建。默认路径为 `~/Desktop/Projects/Commercial/<slug>/`。选择示例时检查预设兼容性。只在获准初始化全新 SQLite 和角色时使用 `--init-db`。

   ```bash
   pnpm site:create --name my-tool --preset light --dry-run
   ```

   进入子站，保留 upstream 基线，产品自己的远程使用 origin。传入的简报保存在子站私有的 `.git/PRODUCT-BRIEF.md`，文档链接由 Agent 按授权读取。按[配置引导](../../../docs/configuration-guide.md)列服务表，按[SEO 规划](../../../docs/seo-planning.md)安排公开页面。

3. 读生成的设计文件，按[设计系统](../../../docs/design-system.md)定稿，接入正式工具、双语页面与真实用户流程。缺少凭证时可先隔离模拟。
4. 复用服务表，按[自主配置](../../../docs/agent-configuration.md)和[服务商手册](../../../docs/provider-setup.md)查找资源，通过已授权接口或浏览器自行配置、验证及排错。需要本人操作时定位页面，记录进度并在接管后续办。涉及生成时查[AI 专项](../../../docs/ai-product.md)，记录真实审核及费用证据。
5. 按[验证导航](../../../docs/README.md#最短验证路径)补查，交付[统一报告](../launch-audit/SKILL.md)，标明预览地址、站长事项与上线判断。

## 既有营销站与可选模块

已有 legacy 项目沿用原站路由和外观，不运行新站创建命令。若用户要求调整营销页，分别确认产品资料来源和视觉参考。有独立内容源时以该内容源为准，只有参考站时使用自己的产品信息，只有描述时从用户的核心任务组织页面。按实际需求重组首页区块，保留公共组件、语言切换与已有业务入口。

- 核对中英文元数据、站点名和公共域名。优先使用用户提供的 Logo 和 favicon，缺少时可用产品首字与品牌色生成清晰的 SVG 标记，并在浏览器标签和导航中检查。
- 需要登录、定价或控制台时复用现有页面、权限和结算服务。需要独立业务任务时按 [任务系统](../../../docs/task-system.md) 登记，使用已有 AI 流程处理积分与结果。不要让未启用的功能出现在导航中。
- 上线准备时按产品的实际数据处理方式核对双语隐私与服务条款，检查页脚链接、登录回跳和订阅入口。保留已有站点的定制内容，记录仍需站长确认的资料。
