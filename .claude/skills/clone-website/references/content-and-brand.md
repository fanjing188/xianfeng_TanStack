# 内容映射与品牌示例

第六阶段用以下格式完成 `docs/research/CONTENT_MAP.md`，逐个映射现有区块。未经授权的参考文案只概括用途，产品名称、文案、链接及法律事实以用户提供的内容为准。

```markdown
| Clone Section | Original Content | New Content (from brief) |
|---|---|---|
| Hero H1 | "Work with most powerful agents..." | "Your AI companion with soul" |
| Hero subtitle | "Works with Claude, ChatGPT..." | "Not just a chatbot — a long-term AI..." |
| Feature section 1 | "Bring your own model" | "TieMei — your AI companion" |
| ... | ... | ... |
```

## Logo 与 favicon

模板的 `public/logo.svg` 和 `public/favicon.svg` 已接入默认 `app_logo` 与根路由 head。产品已有标识时沿用产品文件，必要时同时更新配置和 favicon 链接。没有标识时可把产品名首字符（或已有英文名称首字母）放入字标，使用产品主题主色和易读的对比色。下面是 SVG 示例，favicon 使用更大的字号以便在 16px 下识别。

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" rx="112" fill="#0a0a0a"/>
  <text x="50%" y="50%" dy="0.04em" text-anchor="middle" dominant-baseline="central"
        font-family="Inter, ui-sans-serif, system-ui, sans-serif"
        font-size="300" font-weight="700" fill="#ffffff">A</text>
</svg>
```

只移除本任务下载、确认已闲置且获准清理的旧参考图标和演示文件，保留工作区已有产品资产。确需兼容 `.ico` 时，可用 `magick public/favicon.svg -define icon:auto-resize=64,32,16 public/favicon.ico` 转换并补充图标链接。
