# 前台双语与后台词表

英文首页为 `/`，中文首页为 `/zh`。语言切换器、语言 Cookie 和中文 MDX 继续独立于后台。编辑 `messages/en.json` 和 `messages/zh.json` 时同步添加扁平点键。静态键用 `m['landing.title']()` 这类编译函数，运行时组成的键用 `tDynamic`。不要手改 Paraglide 生成目录。

## 加载顺序

- 服务端和开发模式使用完整编译词表。正式浏览器构建由 `paraglide.config.ts` 的 `splitMessages()` 限制动态查找与首页 FAQ 可见的词表。共享的积分、工具名和奖励验证文案须保留在 `isDashboardOnlyMessage` 的例外中。
- 后台文档使用服务端提供的 `data-admin-panel` 标记。浏览器在路由水合前异步装入后台词表并使用中文，显式语言参数仍可传给编译函数。不要在模块顶层直接执行翻译函数。日志级别和分类在渲染时解析。
- 新增使用动态键的公共功能时，同步检查分组和测试。新增后台入口仍须走服务端权限校验。延迟加载只影响包体积，不能控制授权。
- 富文本编辑器挂载后再加载 Tiptap 与 Turndown。SSR 仅渲染占位，存储能力关闭时保留隐藏上传入口的行为。

## 回归检查

先运行 `pnpm build`，再运行 `node --import tsx scripts/verify-performance.mjs`。脚本用隔离 SQLite 和 Chromium 启动本机 Node 产物，逐页检查英中首页的脚本响应、后台专用文案和懒加载文件。以每个唯一 JS 资源的原始字节及其单独 gzip 字节求和，预算分别为 1,300,000 和 420,000 字节。仅统计页面加载至网络空闲的同源构建资源。词表用例运行 `node --import tsx --test tests/admin-locale.test.ts`。另用登录态直达后台日志，选择分类和级别，再打开文章编辑器检查输入。
