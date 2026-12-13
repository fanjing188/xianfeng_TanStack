# xianfeng_TanStack · Agent 开发入口

面向 Agent 快速开发和迭代的 SaaS 模板。默认中文，结论在前。仓库自带完整流程，按相对路径读 Markdown，无需全局 Skill。

## 开工

- 核对目标、验收条件、`git status -sb`、`git worktree list` 和[进度](docs/PROGRESS.md)中相关条目。保护已有改动，评审只读，目标分支不明先确认。
- 修复先复现，迭代先找相邻实现。选下表最匹配的一行，跨模块再补读相关规则。无需通读全部手册。找不到入口再查[开发导航](docs/README.md)。
- 直接打开链接中的仓库 Skill。共用能力留在模板，站点配置和具体业务留在子站。

## 按任务路由

| 要做的事                               | 先读                                                                                                                     |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| 新站、首次运行                         | [环境](docs/setup.md)，新站用 [quick-start](.claude/skills/quick-start/SKILL.md)                                         |
| 页面、文案、主题                       | [前端](docs/frontend.md)，表单或请求加读[数据交互](docs/forms.md)，新页面用 [new-page](.claude/skills/new-page/SKILL.md) |
| 模块、API                              | [服务端](docs/backend.md)，新增模块用 [new-module](.claude/skills/new-module/SKILL.md)                                   |
| 后台任务、AI 生成、轮询                | [任务规范](docs/task-system.md) 和 [new-task](.claude/skills/new-task/SKILL.md)，复用 AI 流程，区分未受理和执行失败      |
| 后台 Agent 排查                        | [授权操作](docs/admin-agent.md)，用 [shipany-admin](.claude/skills/shipany-admin/SKILL.md)                               |
| 身份、权限、外部输入、密钥、支付或回调 | [安全规则](docs/security.md)                                                                                             |
| 表结构、积分、原子写入                 | [数据库](docs/database.md)，已存在的站点保留工作 schema                                                                  |
| 子站同步、兼容性变化                   | [升级说明](UPGRADING.md)，需要子站操作时同步补条目                                                                       |

## 通用边界

- React 组件使用 TanStack Query 与 `@/lib/api-client`，不直接 fetch 或导入服务端模块。中英词条同步，应用名取配置，勿手改生成文件或 shadcn 原语。
- API 服务端鉴权并校验归属，返回 `respData` / `respErr`。模块保持独立，多步写入用 `atomic()` 和必要的 guard。禁止泄露密钥、原始输入和私有结果。
- 推送、PR、上线、迁移、删数据和敏感配置变更需要明确授权。下级手册和命令示例遵守相同边界。

## 交付

- 按[验证清单](docs/README.md#最短验证路径)选相关测试，运行 `pnpm build` 和 `pnpm exec tsc --noEmit`。页面用 Playwright 验收桌面和手机。改规则或手册运行 `pnpm check:guides`。
- 更新项目进度，未知写 UNKNOWN。只暂存本任务文件，提交前执行 [security-scan](.claude/skills/security-scan/SKILL.md)，HIGH 阻断提交。中文提交，使用 noreply 身份。
- 按授权本地合并并复验。核对磁盘、进程、分支和工作树，只清理本任务获准且闲置的资源。报告实际结果、未验证项和发布状态。
