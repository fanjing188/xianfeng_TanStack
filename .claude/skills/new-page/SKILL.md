---
name: new-page
description: "Create a new page in the dashboard with proper patterns — client component, API integration, nav entry. Use when the user asks to add a page, create a view, build a dashboard section, or says 'I need a page for...'"
argument-hint: "<page name and what it should show/do>"
user-invocable: true
---

# New Page — $ARGUMENTS

先核对现有路由、工具注册和产品能力。公开工具走[新增工具](../../../docs/tool-development.md#新增工具)，复用[工作区组件](../../../docs/design-system.md)，页面内容按用户指定的 `xianfeng-seo` 和[页面规划](../../../docs/seo-planning.md)处理，并验收各语言的 SEO 与文案。静态内容走 [new-static-page](../new-static-page/SKILL.md)。应用页面使用下列流程。

## 确定入口和权限

确认路由（如 `/settings/projects`）、角色、数据来源、读写动作与必要的表格、表单或弹窗。复用现有接口，需要新接口时走 [new-module](../new-module/SKILL.md)。核对后台页面权与 API 操作权，非 `legacy` 站点的新增 API 前缀按能力登记。

设置页继承 `src/routes/settings/route.tsx` 的 `AppLayout`、导航和鉴权。可选功能用 `<FeatureGate feature="...">` 并在 API 调用 `userFeatureEnabled()`。后台页继承 `src/routes/admin/route.tsx`，按[后台权限边界](../../../docs/admin-access-boundaries.md)接入。登录后页面要鉴权并禁止收录，跳过关键词规划。

跟踪型操作先读 [new-task](../new-task/SKILL.md) 和[任务系统](../../../docs/task-system.md)。显示受理前拒绝与执行后失败，查询有归属限制的状态 API，只展示接口允许的状态、进度和结果，终态停止轮询。

## 实现页面

- 路由用 `createFileRoute('/settings/<feature>')` 等无语言前缀的路径，语言重写交给路由器。界面使用已有语义样式（如 `bg-card`、`text-muted-foreground`）和 `lucide-react` 图标。复用 shadcn 组件，确需新增用 `npx shadcn add`。Base Nova 的链接按钮用 `Link` 搭配 `buttonVariants`。
- 通过 TanStack Query 和 `@/lib/api-client` 读写，通过 `useMutation` 处理提交、反馈与相关查询失效。分页沿用 `pageQuery`、`PageResult`、`keepPreviousData` 与 `DataTable loading={query.isFetching}`。组件禁止原始 `fetch` 或引入模块、数据库、编排等服务端代码。参考 [后台用户页](../../../src/routes/admin/users.tsx)。
- 在 `messages/en.json` 和 `messages/zh.json` 添加相同的扁平消息键，通过 `m['...']()` 渲染。将入口按角色和能力登记在对应 settings 或 admin 布局，链接用 `@/core/i18n/navigation` 的 `Link`。
- 有升级提示、付费墙或关键操作时，按 [Product events](../new-module/SKILL.md#product-events) 登记允许浏览器上报的行为及双语标签。资金、风控和权限事件只在服务端记录。
- 空态或页头确实需要插图时，用 [generate-image](../generate-image/SKILL.md) 生成，每张单独调用。空态可用 600×400 的 `flat_design`，横图可用 1280×400 或 1600×500。提示词含 `no text`，引用工具返回的 `/imgs/generated/<file>.png`。纯表或表单可跳过。

## 验证与交付

执行 `pnpm build` 和 `pnpm exec tsc --noEmit`，用仓库 Playwright 在桌面与手机验收改动页面和入口。按[分层验收](../../../docs/tool-development.md#分层验收)用 `pnpm verify:product` 或 `pnpm verify:ui` 复用同一版本结果，补测套件未覆盖的角色及业务流程。覆盖适用的加载、空态、错误、提交和重试。任务页另查提交拒绝、终态及私有结果的可见性。

逐语言做[文案与 SEO 检查](../launch-audit/SKILL.md)。登录后页面至少核对未授权入口、禁止收录信号及公开发现文件无私有路由。报告页面路径、入口、权限和已验证范围。
