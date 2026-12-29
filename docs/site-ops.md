# 站点运营与 Node 调度

在有后台和数据库的站点把 `src/product/site.json` 的 `overrides.siteOps` 设为 `true` 后重新构建。各预设默认关闭。已有站点先备份数据库，审查和获准后执行 `drizzle/site-ops/001.{sqlite,postgres,mysql}.sql` 中对应方言的一份。回退时停用调度和能力，保留 `site_ops_state` 以便恢复。不要对已有站点重新执行 RBAC 初始化。

后台入口为 `/admin/ops`。除后台入口权外，按职责显式补齐下列权限。全局和域通配符均不授予运营权限。

- `admin.ops.onboarding.read` 查看四阶段清单，额外授予 `admin.ops.onboarding.write` 才能记录完成、跳过可选项和恢复。设置跳转另需设置读取权。清单只记录人工确认，不执行部署或付款。
- `admin.ops.read` 查看站点状态和回执。额外的 `admin.ops.verify` 检查配置是否齐全，`admin.ops.run` 还会构建可索引目录，两者都不向第三方提交。配置齐全不代表服务可用。
- `admin.ops.configure` 控制自动巡检。首次主动提交需要 `admin.ops.submit`，之后自动巡检可推送新增或变化的页面。`admin.ops.cancel` 暂停后续推送，`admin.ops.retry` 恢复并重试已启用的队列。执行中禁止改动，版本冲突应刷新后重试。清单保留最近 100 次决定，运营保留最近 50 次执行。

## 搜索提交

服务端只读取部署环境。使用本站 HTTPS 根网址作为 `VITE_APP_URL`。站点地图与 IndexNow 共用已发布目录。静态页和本地文章排除带 draft 或 noindex 标记的翻译。工具由公开、可索引注册项决定。改动工具主体而登记文案未变时，更新 `SITE_CONTENT_VERSION` 并重启，以触发重发。

- IndexNow 使用 `INDEXNOW_KEY`，在域名根目录提供同名的 .txt 文件，正文为该校验值。每批最多一万条，只在收到 200 或 202 后推进版本。
- Google 搜索提交使用单独的可写授权 `GSC_CLIENT_ID`、`GSC_CLIENT_SECRET`、`GSC_REFRESH_TOKEN` 和可选的 `GSC_PROPERTY`。资源限本站网址或精确域名。请保留流量报表专用的只读授权。
- Bing 使用 `BING_WEBMASTER_API_KEY`，提交前检查站点所有权。未配置的渠道不发请求。暂时错误从 15 分钟开始指数退避，最长一天。权限或域名错误须处理后手动重试。提交回执不等于收录。

## 常驻任务

仅在一台长期运行的生产 Node 实例配置 `ENABLE_IN_PROCESS_SCHEDULER=true`。默认关闭，测试不自启。多副本需指定唯一调度节点。Nitro 的 plugins 列表需注册 `src/server/scheduler-plugin.ts`，让空闲服务启动时也加载 SSR 入口。

- 每 5 分钟恢复已注册的 AI 轮询并检查 Google 报表同步。每 15 分钟检查站点运营队列。每天 03:00 UTC 清理过期流量明细并调用 `src/product/scheduled.server.ts` 中的产品钩子。
- 同一进程按任务防重入。停止信号会停表并等待在途操作。停机期间的时段不补跑，产品钩子应自行幂等。调度结果写系统日志，用户任务只展示用户业务。
- 本地检查运行 `node --import tsx --test tests/ops-discovery.test.ts tests/ops-onboarding.test.ts tests/server-scheduler.test.ts` 和 `node scripts/verify-ops.mjs`。后者仅使用隔离的 SQLite、浏览器和本地 Node 服务。
