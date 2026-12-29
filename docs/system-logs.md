# 系统日志中心

后台的「日志中心」汇总同步任务、定时任务、服务端异常和管理写操作。任务中心继续展示产品任务。日志中心按分类、级别、来源、操作人、关键词和时间筛选，记录详情提供稳定的日志编号和执行步骤。页面顶部按 UTC 自然日统计，各条记录按浏览器本地时间显示。

## 接入与升级

- 从三方言模板手工合并 `systemLog` 到现有站点的工作 schema，保留站点自定义字段。已有库使用 [独立升级 SQL](../drizzle/system-logs) 或在其现有迁移链中加入等价建表及索引。按实际方言选择 SQLite（含 D1 / Turso）、PostgreSQL 或 MySQL 版本。先应用结构，再发布代码。
- 已有角色通过 `pnpm admin:token sync-permissions` 补齐权限定义。权限同步保留现有角色。按职责分配 `admin.logs.read` 和 `admin.logs.audit.read`。已有全局 `*` 包含两项。撤回应用版本时保留日志表、索引和历史。
- 站点在 `src/product/tasks.ts` 给同步、定时或其他运维任务注册 `logCategory`，并通过共享任务流程记录运行和未受理请求。已经登记的类型会在两处读取时按当前分类呈现，无需改写历史。产品任务省略该字段。
- 服务端用 `recordSystemLog` 写入轻量运行诊断。选择固定的分类、级别、事件和来源代码，按需传入稳定的操作人 ID、结果代码、关联 ID、耗时。保留异常状态码和稳定诊断标识。请求正文、网址、令牌、原始错误、回调内容、任务参数和账务回执留在所属私有系统中。日志写入失败输出一条固定告警，并保留原业务结果。

## 读取权限与数据范围

`GET /api/admin/logs` 使用 `logs_list`，需 `admin.logs.read`。支持 `category`、`level`、`source`、`actor`、`q`、`page`、`pageSize`、`from` 和 `until`。时间参数用 UTC 毫秒，结束值排除。返回 `items`、`total`、`stats`、`canAudit`。关联编号按完整值查找。拥有 `admin.users.read` 时可按操作人姓名查询，其余读取者使用编号。

管理审计限已获 `admin.logs.audit.read` 或全局 `*` 的浏览器会话。普通读权限、局部通配权限和 Agent 令牌会从列表、总数和统计中排除审计记录，显式请求审计分类返回 403。既有 Agent 执行历史保留原有代理范围，浏览器调用该接口的 `scope=all` 同样需要独立审计权限。管理操作使用已有执行日志，Agent 账号和密钥变更另外记录操作结果。只读操作仍按原有规则登记于执行日志。

产品任务执行日志继续要求 `admin.tasks.logs`。私有任务内容要求浏览器会话显式持有 `admin.tasks.content` 或全局 `*`。管理任务接口在列表、详情及搜索中遮蔽历史供应商任务 ID 字段中的 URL。

## 验证

运行 `pnpm test:admin`、`pnpm test:tasks` 与 `pnpm check:contracts`。检查普通读者、审计员和 Agent 看到的范围，撤权后刷新日志及详情。浏览器验收覆盖桌面、手机、筛选、翻页、详情和权限变更。
