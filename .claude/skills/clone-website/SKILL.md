---
name: clone-website
description: Rebuild page layout and interactions from one or more reference URLs with auditable browser extraction and parallel component builders. Use for clone, replica, rebuild, reverse-engineering, or pixel-perfect requests within the permitted reference scope.
argument-hint: "<url> [content instructions or product brief]"
user-invocable: true
---

# Clone Website

从 `$ARGUMENTS` 分离一个或多个 URL 和可选的产品简报。默认范围是对应页面的视觉、组件、交互、响应式和演示数据。真实后端、认证、实时服务、SEO 优化和无障碍专项审查按需求另做。涉及真实任务生命周期时走 [new-task](../new-task/SKILL.md)。

用户自有或获准复用的界面和素材可按要求高保真实现。参考第三方专有界面时，使用原创视觉和内容交付所需功能。资产只下载或使用获准范围内的内容。提供产品简报且参考内容可复用时，第 1–5 阶段完成结构后，第 6 阶段替换产品内容。需要原创视图时从第一版使用原创占位或产品内容。没有简报时可跳过第 6 阶段，仍检查交付内容和授权。

## Pre-Flight

- 验证 URL 和浏览器访问。使用现有浏览器 MCP（Chrome、Playwright、Browserbase、Puppeteer）或可用的 `agent-browser`，无浏览器时记录阻塞。只操作有权访问的页面，行为勘察只测试无外部副作用的交互。
- 复用现有 TanStack Start、shadcn/ui 和 Tailwind 脚手架，确认基线 `pnpm build`。检查工作区、任务范围和分支。多站按站点隔离 `docs/research/<hostname>/`、`docs/design-references/<hostname>/` 以及实现与资产路径，资源允许时并行，冲突时顺序处理。

## Phase 1: Reconnaissance

1. 以桌面 1440px 和手机 390px 截全页，存入 `docs/design-references/`。后续再补每个组件的单独截图。
2. 截图后先慢滚再点按。记录固定栏、滚动吸附、阈值、交叉观察器、视差、进场/退出、平滑滚动（Lenis 等）、主题切换、自动轮播和计时行为。再检查可安全操作的按钮、标签、卡片、菜单与弹窗，逐个悬停，采集各状态的样式、文案、资产与转换。于 1440、768、390px 检查列数、间距、显隐和切换断点。行为与实测阈值写到 `docs/research/BEHAVIORS.md`。
3. 提取参考设计的字体、粗细、颜色、间距、图标、favicon、分享图、manifest、全局 CSS 和滚动容器。按实际站点需求与授权选择重用或创建资产。
4. 在 `docs/research/PAGE_TOPOLOGY.md` 记下区块顺序、布局、层叠与固定关系、依赖及触发模型（静态、点击、滚动、悬停、计时或组合）。

## Phase 2: Foundation Build

先完成共用基础，再派发组件。设置 `src/routes/__root.tsx` 的字体与站点元数据，按站点设计维护 `src/product/design.css` 或 `src/styles/globals.css` 的语义 token、全局效果和动画。需要时用 Fontsource 或授权字体。建立 `src/types/` 内容类型及 `src/components/icons.tsx` 的去重图标。允许复用的全局图标、分享素材和 manifest 按站点存入 `public/seo/`，接入根路由。

执行本阶段时读[浏览器资产提取](references/browser-extraction.md#资产发现)。检查懒加载及同容器内的背景图、前景图、叠层、视频和其他动画素材，登记资产及本地路径。通过 `pnpm build` 后开始组件实现。

## Phase 3: Component Specification & Dispatch

按拓扑从上到下滚动执行。当前区块派发后继续提取下一区块，复用已经核实的全局数据。

1. **提取。** 读[组件样式提取](references/browser-extraction.md#组件样式提取)，在浏览器截图，使用 `getComputedStyle()` 获取布局、尺寸、字形、颜色和效果的实测值。逐状态获取前后样式、触发阈值、过渡属性/时长/缓动和内容，区分滚动、点击、悬停和计时。核对视频、Lottie、canvas 与图片层，登记本地素材与图标。提取文本、alt、ARIA 和占位符。授权范围内逐字留证，别用猜测填补缺失证据。
2. **写规格。** 读[组件规格模板](references/component-spec.md)，为每个组件保存 `docs/research/components/<name>.spec.md`。派发前核对截图、目标文件、实际 DOM 层次、实测样式、交互模型、各状态内容和样式、资产（含叠层）及响应式断点。注明不适用项。
3. **派发。** 简单区块交给一个 builder，三个及以上独立复杂子组件分派给不同 worktree，先子组件后容器。每人拿到完整规格正文、截图路径、目标文件、断点、共享组件与 `pnpm exec tsc --noEmit` 验证要求。规格超过约 150 行时按独立组件拆开，避免把不相关区块放在一起。
4. **集成。** 按授权将已验收成果合入指定任务分支，每次集成检查 `pnpm build` 并解决冲突与类型错误。合入共享分支、推送与发布各按项目授权。

## Phase 4: Page Assembly

在目标路由（首页为 `src/routes/index.tsx`）组装组件并连接内容 props，按拓扑接入页面层滚动、动画、主题变化和固定布局。运行 `pnpm build`。

## Phase 5: Visual QA Diff

针对当前版本执行 `pnpm build` 和 `pnpm exec tsc --noEmit`，复用同一版本结果。用仓库 Playwright 在桌面 1440px、手机 390px 截图逐段核对交付设计，按需补中间断点。检查滚动、动效、点击、悬停、标签切换和其他已记录状态。差异先核对规格，提取有误则修正规格并复测。高保真目标对比获准的参考，自定义目标对比本次交付设计。公开页面内容按用户指定的 `xianfeng-seo` 处理，并按[上线检查](../launch-audit/SKILL.md)核对适用的 SEO、页面文案和语言版本。

## Phase 6: Content Replacement

有产品简报时读[内容映射与品牌示例](references/content-and-brand.md)，将每个区块原有用途和对应产品内容写到 `docs/research/CONTENT_MAP.md`。保持约定的区块数量、内容密度与布局，依简报更换文本、按钮、品牌、页脚联系、分享图和页面元数据。使用用户有效资产，缺图且需要生成时走 [generate-image](../generate-image/SKILL.md)，每张单独生成，匹配容器比例、选用统一风格并写入 `no text`。抽象渐变、模糊等已获准的叠层按需沿用。

更新模板 logo、favicon 与引用，已有品牌资产优先。用户指定主题色时更新对应 token 及按钮、标志等强调位。完成后重新构建、类型检查并用 Playwright 在桌面和手机复测结构、交互、元数据、内容及品牌链接。

## Completion

报告区块、组件、规格和资产数量，构建和类型状态，桌面与手机差异及待验证范围。涉及新站仓库时报告已核实的 origin 和 upstream 配置。
