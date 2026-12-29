---
name: new-module
description: "Create a new business module with service layer and API routes following the xianfeng_Tanstack module pattern. Use when the user needs new backend functionality — a new service, a new data model, a new API. Triggers on: 'add a module for...', 'I need backend for...', 'create a service for...'"
argument-hint: "<module name and what it does>"
user-invocable: true
---

# New Module — $ARGUMENTS

先按[能力矩阵](../../../docs/product-capabilities.md)核对现有模块、产品目录和数据表。已有能力优先接入或扩展。确认模块名、数据归属、CRUD、业务副作用，以及需要哪些用户或后台入口。涉及外部服务时用[配置与验证](../../../docs/configuration-guide.md)。有受理、执行和结算的功能先读 [new-task](../new-task/SKILL.md) 和[任务系统](../../../docs/task-system.md)。

## 数据与服务

1. 优先复用现有表。内容查 `post` / `taxonomy`，设置查 `config`，积分和交易查 `credit` / `order`，执行记录走 `taskRun`、`taskEvent`、`taskRequest`，AI 专属数据由已有工作流按同 ID 关联 `aiTask`。确需新表时遵循[数据库规则](../../../docs/database.md)，保护工作副本 `src/config/db/schema.ts` 的站点定制，共用 SQLite、PostgreSQL、MySQL 模板同步变更。数据库操作须核对目标与授权。
2. 在 `src/modules/<name>/service.ts` 写单域函数。依赖限于 `core`、`config`、`lib` 和 Drizzle，无 React、路由或中间件。跨模块调用放在 `src/server/<name>/`，包括积分消费和发放、支付结算、审核及任务编排。沿用既有支付履约路径，已有模块依赖例外见[后端接口](../../../docs/backend.md)。
3. ID 由服务端以 `getUuid()` 生成，订单等顺序编号用 `getSnowId()` 或 `getUniSeq()`。用 `deletedAt` 软删除。用户列表、详情、更新、删除的查询或更新条件都包含会话归属和未删除状态，单条操作再按资源 ID 限定。更新直接在写入条件约束归属，结果不存在时按资源不可见处理。写入对象使用具体类型，并显式列出允许修改的字段。服务端独立设置 ID、所有者、状态及计费字段。
4. 多语句或跨表写入用 `atomic()` 与 `guard()`，先读再准备全部写入。D1 上 `db().transaction()` 没有这些多语句回滚保证。D1 单语句最多 100 个绑定参数，需给 `inArray` 和批量插入留出余量。资金、积分、权限、凭证和外部输入按[安全规则](../../../docs/security.md)处理。

## API 和权限

- `src/routes/api/<name>.ts` 使用 `createFileRoute` 和 `server.handlers`。动态路径用 `$param.ts` 和 `params.param`，通配路径用 `$.ts`。路由限流、检查能力和授权、校验请求、调用服务并用 `respData` / `respErr` / `respOk` / `respPage` 返回。数据库查询留在模块和编排层。
- 用户接口先按 IP 限流，通过 `getAuth().api.getSession` 读取会话，再按会话用户限流并执行所需功能和权限检查。所有者 ID 来自 `session.user.id`（访客产品用既有服务端业务会话）。用 Zod 等校验请求体、路径和查询参数，处理无效 JSON。创建和更新时逐项映射通过校验的业务字段，例如 `service.create({ userId: session.user.id, title: input.title })`。禁止展开请求体，也禁止把整个校验对象透传到写入。
- 在非 `legacy` 预设中，工具接口放在 `/api/tools/*`，其他新顶层前缀在 `src/lib/site-access.ts` 登记路径和能力，否则返回 404。可选用户功能在 API 使用 `userFeatureEnabled()`。
- 后台业务路由用 `runAdminRoute('<op>', context)`。在 `src/lib/admin-operations.ts` 登记路径、方法及显式权限 `admin.<resource>.<action>`，接入 `src/server/admin/handlers/<name>.ts` 和 `handlers.ts`，同步权限定义与种子。敏感操作使用专用权限码，角色赋权受调用者权限上限约束。前端可见性由页面权限处理，服务端仍须独立鉴权。

## Product events

决定后台用户时间线应显示什么。已有业务记录（如订单、订阅、积分、AI 任务、工单）从 `src/server/admin/timeline-sources.ts` 接入，按示例应用 `from`、`by`、`limit`，避免重复记事件。

无业务记录的关键动作在 `src/product/events.ts` 注册种类与 `tone`，在 API 做完决定后调用 `recordEvent`。允许浏览器上报的种类才标 `client: true`，前端用 `track`。钱款、风控和权限事件由服务端记录。每个新种类在双语消息加入 `admin.user_detail.timeline_<kind>`。事件 `detail` 最多 10 个扁平字段，值为不超过 200 字符的字符串、数字或布尔值，排除秘密、邮件和个人数据。Agent 通过 `users_timeline` 读取。首次接入需核实已有库的 `user_event` 表，按[升级说明](../../../UPGRADING.md)处理。

## 验证与交付

- `pnpm build`、`pnpm exec tsc --noEmit`、`pnpm verify:fast`。后台接口和共享 schema 另查 `pnpm check:contracts`。在隔离本地环境通过 `pnpm dev` 或已有应用验证 API 正常入口、能力关闭、未登录、无权限、跨账号、软删除记录和无效或额外字段。资金、积分和权限改动加回归测试，包含并发情形。
- 跟踪任务执行 `pnpm check:tasks` 和 `pnpm test:tasks`，验证受理前拒绝、生命周期、终态结算和私有结果。原子写入执行 `pnpm test:atomic`，涉及 D1 路径加跑 `pnpm test:atomic:d1`。
- 交付说明模块位置、路由和方法、使用的表、权限、后台时间线与验证范围。需要补应用页面时接 [new-page](../new-page/SKILL.md)。
