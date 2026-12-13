# xianfeng_TanStack 开发导航

这是面向 Agent 快速开发和持续迭代的 SaaS 模板。给 Agent 一个目标、验收条件和允许操作的范围，让它先读 [AGENTS.md](../AGENTS.md)。仓库自带工作流程，支持直接阅读 Markdown，无需全局 Skill、特定编辑器或协同平台。

## 按目标选入口

| 目标                         | 先读                                                                                                                                                | 交付重点                                                |
| ---------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------- |
| 从产品需求启动新站           | [quick-start](../.claude/skills/quick-start/SKILL.md)                                                                                               | 确定站点配置与首条用户流程，复用登录、支付和积分        |
| 修复缺陷、迭代已有功能       | [项目进度](PROGRESS.md) 和最近的同类实现                                                                                                            | 先复现，沿页面、API、服务、数据库定位，补回归用例       |
| 新增业务 API 或页面          | [new-module](../.claude/skills/new-module/SKILL.md)、[new-page](../.claude/skills/new-page/SKILL.md)                                                | 服务端鉴权与校验，双语页面，覆盖空态和失败态            |
| 提交后台任务、接收回调或轮询 | [new-task](../.claude/skills/new-task/SKILL.md) 和 [接入规范](task-system.md)                                                                       | 先确定受理与终态，复用已有 AI 流程，其他类型按需注册    |
| 后台排查任务                 | [Agent 接口](admin-agent.md) 和 [shipany-admin](../.claude/skills/shipany-admin/SKILL.md)                                                           | 先发现授权操作，分开查正式任务、日志和未受理记录        |
| 调整外观、内容               | [design-theme](../.claude/skills/design-theme/SKILL.md)、[new-static-page](../.claude/skills/new-static-page/SKILL.md)                              | 复用组件，按站点替换区块，检查桌面和手机                |
| 子站同步母模板               | [升级说明](../UPGRADING.md)                                                                                                                         | 确认同步基线，保留定制代码，单独核对 schema、权限和迁移 |
| 上线前验收                   | [launch-audit](../.claude/skills/launch-audit/SKILL.md)、[容器构建](container-build.md)、[Cloudflare](../.claude/skills/deploy-cloudflare/SKILL.md) | 分开报告本地验证、构建、迁移和发布状态                  |

## 按需查阅

- 初始化、环境变量和沙箱见[环境](setup.md)，找文件或公共函数见[目录与公共能力](architecture.md)。
- 视图见[页面与国际化](frontend.md)，查询和提交见[数据请求与表单](forms.md)。按参考站搭建用 [clone-website](../.claude/skills/clone-website/SKILL.md)，装饰图用 [generate-image](../.claude/skills/generate-image/SKILL.md)。
- 接口分层见[服务端](backend.md)，身份、支付、回调与密钥见[安全规则](security.md)，多步写入见[数据库](database.md)。
- [用户行为事件](events.md)和[付费投稿](guest-posts.md)各有独立规则。
- 无法自动发现 Skill 时直接打开表中链接。新增能力优先补充所属手册，只有新增独立开发路径时才调整根路由。

## 最短验证路径

先选与改动相关的检查。脚本以 [package.json](../package.json) 为准。

- 规则、文档或 Skill 变更运行 `pnpm check:guides`。它检查入口、相对链接和命令，仍需复核示例和权限语义。
- 任务运行 `pnpm check:tasks` 和 `pnpm test:tasks`。后台权限运行 `pnpm test:admin`，覆盖无权限、部分权限和允许访问三种情形。
- AI 渠道运行 `pnpm test:ai`，审核运行 `pnpm test:moderation`。默认使用模拟适配器，真实付费调用需授权。
- 积分或多步写入运行 `pnpm test:atomic`，涉及 D1 加跑 `pnpm test:atomic:d1`。投稿运行 `pnpm test:guest-posts`。
- 运行 `pnpm build` 生成路由和翻译，再运行 `pnpm exec tsc --noEmit`。页面用 Playwright 验收桌面和手机，记录操作结果。没有可用浏览器时说明缺口。
- 更新 [项目进度](PROGRESS.md)，写明改动、实测、未验证项和升级影响。提交前按 [安全扫描](../.claude/skills/security-scan/SKILL.md) 检查本次差异。

## 可直接交给 Agent 的任务

> 先读 AGENTS.md，按 docs/README.md 选择必要的仓库流程。目标是【功能或问题】，验收条件是【用户能观察到的结果】，允许范围是【仓库、分支、是否允许提交和合并】。优先复用现有实现，完成后报告验证证据、未验证项和上线前需要单独处理的事项。
