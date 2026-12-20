---
name: new-task
description: "Register and integrate a tracked synchronous or asynchronous task in the xianfeng_Tanstack task center. Use for work with acceptance, status, progress, provider callbacks, polling, or settlement."
argument-hint: "<task name and what it does>"
user-invocable: true
---

# New Task — $ARGUMENTS

AI 生成按[AI 专项](../../../docs/ai-product.md)复用受审提交、结算和私有结果。普通 CRUD 无需登记任务。

新增生图功能先按[注册生图工具](../../../docs/ai-product.md#注册生图工具)分配功能 ID，登记模型、双语名称和继承关系。复用 AI 任务类型，验证后台和服务端解析一致。执行 `pnpm check:tasks` 与 `pnpm test:product`。

Read the [task system guide](../../../docs/task-system.md) and the repository's `AGENTS.md`. Use the guide as the contract for service APIs, lifecycle, diagnostic fields, and acceptance checks.

1. Identify what makes the request eligible for acceptance, how work executes, how the caller reads it, and what makes it finish. Decide the authoritative path for status, business results, retries, and cancellation.
2. Register the requested type with `defineTaskType` in `src/config/tasks.ts`. Choose a stable key, readable name, category, diagnostic deadline, and the smallest necessary set of summary fields and custom stages. Use the template's existing AI workflow for generation and reuse `ai` when a separate AI type is unnecessary.
3. Wire the server entry point. Build a request context before eligibility checks, record rejected requests through `rejectTaskRequest`, and persist one accepted run through the shared service or the existing AI integration. Put domain data in its owning module. Use [new-module](../new-module/SKILL.md) when a domain service or API is needed.
4. Record lifecycle changes through the shared task service. Route callbacks and polls through one idempotent settlement path. Preserve server-side pricing, credit atomicity, moderation, and private storage when the feature uses them. Keep diagnostic summaries safe and enforce ownership or admin permissions on reads.
5. If the feature calls for a page, use [new-page](../new-page/SKILL.md) with an authorized status endpoint and terminal-aware polling. Show acceptance failures, execution state, and authorized results from the server.
6. Run `pnpm check:tasks` and `pnpm test:tasks` and cover the applicable feature-specific cases from the guide. Report the registered type, entry point, execution and result path, checks run, and any unverified cases.

For a design-only request, deliver the type definition and integration design. Implement only task types and wiring the product asks for. The guide's example shows how to connect a task without adding a default business feature.

接入 AI 供应商时按[审核与供应商诊断](../../../docs/ai-product.md#审核与供应商诊断)区分明确拒绝和回执不确定。验证提交失败、生成拦截及诊断脱敏。

同步、定时等运维作业登记 `logCategory`，按[日志中心](../../../docs/system-logs.md)核对其运行及拒绝记录不会进入产品任务列表。
