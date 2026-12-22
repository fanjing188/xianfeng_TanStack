# Google 流量报表同步

Google Search Console 和 GA4 使用独立于登录的只读 OAuth。同步记录保存到站点数据库，后台打开报表时只查缓存。功能默认关闭。启用第一方流量分析的站点也需单独开启 `googleTrafficSync`。

## 升级和授权

1. 备份目标数据库，选择当前方言的 `drizzle/traffic/003.<dialect>.sql` 并审阅。启用后需要 `traffic_google_sync` 并使用已存在的 `config`、RBAC 和共享任务表。将新增表合并到该站点的工作 schema。D1 和 Turso 使用 SQLite 方言。使用自动迁移链的站点，将等价 SQL 纳入自己的迁移链。
2. 在 `src/product/site.json` 的 `overrides` 同时启用 `trafficAnalytics` 和 `googleTrafficSync`。确认 `VITE_APP_URL` 是本站公开 HTTPS 地址。本地测试允许环回 HTTP。
3. 为当前运行环境配置 `CONFIG_ENCRYPTION_KEY`。浏览器管理的 OAuth client secret、刷新令牌和待确认状态一起加密。请在服务的既有密钥管理流程中保存此密钥。普通自定义配置 API 无法读写这些凭据。
4. 为 GSC、GA4 建立用于报表的 Google OAuth Web 应用，注册 `<站点源>/api/traffic-google/callback`。客户端配置和授权均要求专用权限。使用专用 Google Cloud 项目，避免与登录共享授权。GSC 资源只能是本站精确主机的 `sc-domain:<hostname>` 或 `https://<hostname>/`。GA4 输入数字属性 ID，所有报表查询按本站主机过滤。无流量属性可完成可读性验证。
5. 报表读取要求 `admin.analytics.traffic.read`。浏览器连接和断开需要额外的 `admin.analytics.traffic.google.manage`，保存客户端还需要 `admin.analytics.traffic.google.configure`。同步、补拉和频率设置要求显式的 `admin.analytics.traffic.google.sync`。通配符不能授予同步权限。
6. 既有 SQLite、Turso、PostgreSQL 或 MySQL 站点可在显式设置 `DATABASE_PROVIDER` 和 `DATABASE_URL`、选对工作 schema 后执行 `node --import tsx scripts/bootstrap-google-sync.ts --grant-to-super-admin`。它只补同步权限定义及对启用状态 `super_admin` 角色的授权，支持重复执行。D1 在获准后通过站点已有 RBAC 管理流程补同一权限。新站的 RBAC 初始化会登记三个权限定义，同步授权使用同一显式流程。

本地 SQLite 文件并发首次授权时，脚本在执行原子写入的同一连接上等待短暂的读写锁。每轮按剩余重试时间设置 `busy_timeout`，初始预算为 2 秒。SQLite 对每次锁等待单独计时，命令总耗时可能超过 2 秒。持续占锁导致失败时先检查长事务，确认锁释放后再重跑同一授权命令。不要重置 RBAC。此设置只对当前脚本连接有效。

如由部署环境托管报表客户端，GSC 使用 `TRAFFIC_GSC_CLIENT_ID`、`TRAFFIC_GSC_CLIENT_SECRET` 和 `TRAFFIC_GSC_PROPERTY`，GA4 使用 `GA4_CLIENT_ID`、`GA4_CLIENT_SECRET` 和 `GA4_PROPERTY_ID`。可选的 `TRAFFIC_GSC_REFRESH_TOKEN` 与 `GA4_REFRESH_TOKEN` 由部署环境托管。环境与数据库的凭据不会混用。断开浏览器授权会先清除本地授权。需在 Google 端主动撤销时，可在 Google 帐号中移除访问。仅当站点已确认专用项目且设置相应的 `TRAFFIC_GSC_REVOKE_DEDICATED_CLIENT_ID` 或 `GA4_REVOKE_DEDICATED_CLIENT_ID` 时，应用才会请求 Google 撤销。

## 操作和数据范围

- `GET /api/traffic-google` 返回连接及权限状态。使用浏览器同源 JSON `POST /api/traffic-google` 发起 `configure`、`connect`、`disconnect`、`schedule`、`sync` 或 `backfill`。每个操作都附带 `provider`，值为 `gsc` 或 `ga4`。状态和写入接口只接受普通用户的后台浏览器会话。
- 后台只读报表位于 `/api/admin/analytics/traffic/google/`。请求 `search-summary` 获取页面摘要，向 `search` 传入 `group` 获取单页报告。向 `ga4` 传入 `range`（`24h`、`7d`、`30d`）与可选的 `group`。向 `history` 传入 `provider`。页面路径沿用 `src/product/traffic.ts` 的公开流量页面清单。
- Node 生产服务轮询已连接资源，GSC 初始间隔 6 小时，GA4 初始间隔 1 小时。频率可设 `0`、`1`、`6`、`12`、`24` 小时，`0` 停止定时拉取。Cloudflare Workers 支持后台手动触发，应用内不会启动常驻定时器。
- GSC 每页读取最近可用的两个 28 天窗口、最多各 100 条查询以及 URL 索引状态。GA4 只读取会话来源、媒介和落地页，来源及媒介按名单脱敏过滤。GA4 的 `24h` 为属性时区的昨日。历史查询最多覆盖 90 天。普通同步每日最多尝试一次历史和 GSC 索引检查，手动补拉会立即重新查询。
- 同一个资源仅有一个运行租约，重复或并发触发不会写出两个结果。部分失败时保留可用分段，无法确认的数据仍按未知或空结果展示。断开或更换授权后，旧缓存不会通过 API 返回。接受的同步任务使用共享任务类型 `traffic_google_sync`，只保存运行方式及固定错误码。同步作业在[日志中心](system-logs.md)查看。连接、断开与配置变更进入独立审计，升级时同时合并日志表和权限。
- 停用时关闭 `googleTrafficSync`。如需撤销 Google 访问，先通过已授权站点操作断开。保留同步表、RBAC 和共享任务历史，便于原地恢复。

本地验证使用 `pnpm test:traffic:google`、`pnpm check:contracts` 和 `pnpm check:tasks`。Google OAuth 和报告 API 参考 [网页应用 OAuth](https://developers.google.com/identity/protocols/oauth2/web-server)、[Search Analytics](https://developers.google.com/webmaster-tools/v1/searchanalytics/query)、[URL Inspection](https://developers.google.com/webmaster-tools/v1/urlInspection.index/inspect) 与 [GA4 Data API](https://developers.google.com/analytics/devguides/reporting/data/v1/rest/v1beta/properties/runReport)。
