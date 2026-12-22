---
name: new-static-page
description: "Create a static content page (privacy policy, refund policy, cookies, about, etc.) as MDX in the (pages) route group. Use when the user asks for a legal page, info page, static page, or says 'add a page for...', 'I need a refund policy', 'create an about page'."
argument-hint: "<page type and any specific details>"
user-invocable: true
---

# New Static Page — $ARGUMENTS

用户指定 `xianfeng-seo` 时同时遵循该流程。按[页面用途与收录](../../../docs/seo-planning.md)检查是否需要独立页面，确定类型和小写连字符 slug，比如 `refund-policy`、`cookies`、`about`、`faq`。公司及联系方式、退款条件、数据处理、时效和团队信息要有产品事实依据。缺失项明确待确认，禁止发布占位内容。

## 内容与路由

1. 创建 `src/content/pages/<slug>.en.mdx` 和 `src/content/pages/<slug>.zh.mdx`。两份都导出 `meta`（`title`、`description`、`updated_at`），然后写 Markdown 正文。共享布局显示标题、描述和最后更新日期，提供返回首页链接、居中布局及 prose 排版。正文使用描述性标题、清单和已核实的联系方式。
2. 创建 `src/routes/(pages)/<slug>.tsx`，由工厂读取双语 MDX 并注入 title、description、canonical 和语言链接。路由不带 locale 段，`/zh` 由路由器处理。

```tsx
import { createFileRoute } from '@tanstack/react-router';

import { staticPageRouteOptions } from './-static-page';

export const Route = createFileRoute('/(pages)/<slug>')(
  staticPageRouteOptions('<slug>')
);
```

3. 退款页覆盖适用条件、例外、申请步骤及退款时效。Cookie 页覆盖用途、类别、第三方和管理方式。关于页说明产品与使命，FAQ 按服务、账单、账号和数据选题，联系页写核实过的邮箱及服务时间。按站点需求决定页脚和相关入口。

## 验证与交付

执行 `pnpm build` 与 `pnpm exec tsc --noEmit`。用仓库 Playwright 在桌面和手机打开中英文实际路径，验证正文、排版、导航链接和语言切换。按[分层验收](../../../docs/tool-development.md#分层验收)复用同一版本的 `pnpm verify:product` 或 `pnpm verify:ui` 结果并补测本页。按[文案与 SEO 检查](../launch-audit/SKILL.md)复核每种语言的 SSR 标题描述、canonical、hreflang、公开发现及预期收录状态。

报告双语 URL、MDX 与路由文件、页脚入口及待确认事实。
