# 任务中心接入规范

业务需要跟踪受理、执行和交付时，从 [new-task](../.claude/skills/new-task/SKILL.md) 接入统一任务中心。同步与异步任务共用生命周期。模板提供任务记录和后台诊断，执行器、队列、重试策略、业务结果及用户入口由实际功能负责。普通 CRUD 和用户行为埋点继续使用各自的接口。

AI 生成先按[AI 产品接入](ai-product.md)核对实际渠道、输入输出审核和私有结果。模拟审核不能作为公开生图上线依据。涉及扣费或退款时加读[原子写入](database.md)，涉及身份、回调或私有数据时加读[安全规则](security.md)。

## 注册任务类型

在 `src/product/tasks.ts` 的 `productTasks` 数组中注册，引擎统一调用 `defineTaskType` 校验。`getTaskType(key)` 查询定义，类型未注册时任务服务会拒绝创建。

- `key` 用稳定、唯一的机器码，`name` 用后台可读的名称。`category` 用于归类，AI 类型使用 `ai`。需要本地化名称时可用 `names` 按语言提供。
- `timeoutSeconds` 是诊断期限，默认 1800 秒。按真实执行时长设置。
- `parameterFields` 是安全参数摘要的字段白名单。只登记必要的技术参数。
- `stages` 声明业务自定义阶段。受理、提交、生成、回调、轮询、审核、存储和交付等已有通用阶段，可按任务需要使用。类型、类别、阶段和事件标识使用小写字母、数字及下划线，以字母开头。

## 受理、执行与结算

在服务端路由或工作流编排层调用 `src/modules/tasks/service.ts`。业务模块继续持有自己的数据。`findTaskRun(id)` 只按 ID 查找未删除的运行记录，调用方负责授权和返回字段投影。

1. **登记请求。** `beginTaskRequest({ typeKey, userId?, requestId? })` 同步返回请求 ID 和开始时间。使用可信的本地请求标识，身份从会话或可信服务端上下文获取。校验权限、限流、输入、审核及业务前置条件。受理前失败时用 `rejectTaskRequest(request, { stage, reason })`，记录稳定原因码。`taskRequest` 只用于未受理请求，匿名拒绝可能合并计数。
2. **建立运行记录。** 通过校验后，用 `createTaskRun({ typeKey, requestId, userId?, id?, source?, entry?, businessId?, parameters?, provider?, model? })` 持久化一条 `accepted` 运行及创建事件，再执行任务或提交队列。以 `requestId` 关联请求，以运行 `id` 关联事件，对上游回调与业务结果分别保留 `providerTaskId` 和 `businessId`。请求 ID 在运行表中唯一。业务若允许重试同一次提交，要按该 ID 归属读取已受理记录并返回原回执，处理并发唯一约束冲突，不重复触发副作用。
3. **推进状态。** `transitionTask(id, { status?, stage?, kind?, progress?, providerTaskId?, detail?, anomaly?, errorCode?, expectedVersion? })` 以版本保护更新运行和事件。仅报进度用 `reportTaskProgress(id, progress)`，仅记技术事件用 `recordTaskEvent(id, kind, detail?)`。进度未知时省略，已知时传 0–100 的整数且不回退，成功时完成到 100。`expectedVersion` 用于按读取时的版本竞争写入。冲突后重新读取，只有目标变更仍适用时才继续。
4. **收敛到终态。** 成功、确定失败和取消分别使用 `completeTask(id)`、`failTask(id, errorCode)`、`cancelTask(id)`。业务结果和必须完成的审核、存储或结算均已成立后才能标记成功。取消在业务确认无需继续执行时落地。仅超出 `deadlineAt`、一次查询失败或提交响应丢失，只足以标记异常并核对结果。终态保持稳定，迟到的回调、旧轮询和重复通知不得重新打开任务或重复结算。

| 状态                            | 含义                         | 可进入的其他非终态                 |
| ------------------------------- | ---------------------------- | ---------------------------------- |
| `accepted`                      | 已受理并建立运行记录         | `pending`、`processing`、`waiting` |
| `pending`                       | 已排队，等待开始             | `processing`、`waiting`            |
| `processing`                    | worker 或供应商正在执行      | `waiting`                          |
| `waiting`                       | 等待外部完成、审核或交付条件 | `processing`                       |
| `success`、`failed`、`canceled` | 执行结束                     | 无                                 |

非终态可以在原状态下推进阶段或追加事件，也可进入合适的终态。`status` 表示全局执行状态，`stage` 表示实际业务步骤。例如审核未通过且尚未受理属于请求拒绝，生成结果未通过审核则是已受理运行的失败。

## 同步和异步执行

- **同步。** 受理后转为 `processing`，执行并持久化结果，再结算。同步函数确认为失败时记录安全错误码。API 返回业务结果或任务回执，由功能定义。
- **异步。** 受理后持久入队或提交供应商，按实际进展推进 `pending`、`processing` 或 `waiting`，返回本地任务 ID。拿到稳定的供应商任务 ID 后绑定一次。采用业务幂等键、可恢复工作记录或已有队列机制，覆盖受理后中断和供应商响应丢失的情况。保持在途任务的供应商、账号和模型归属，未知时核对同一任务，避免重复提交或切换渠道。
- **回调。** 在服务端按已有供应商适配验证真实性及归属，再匹配本地运行、供应商和已绑定的供应商任务 ID。对尚未绑定的任务通过供应商重试或可信轮询补齐。回调和轮询进入同一个结算入口，通过状态、版本和业务唯一键处理重放、并发和乱序。
- **轮询。** 服务端用原供应商任务 ID 和原账号查询，限制频率与超时。前端通过 `@/lib/api-client` 和 TanStack Query 查询功能的鉴权状态接口，终态时停止轮询。前端只渲染响应中允许公开的状态、进度及已授权结果。

## 诊断和权限

后台只读查询见 [Agent 接口](admin-agent.md)。列表和详情使用 `admin.tasks.read`，日志使用 `admin.tasks.logs`，未受理记录使用 `admin.tasks.rejections`。只读任务的账号不请求未授权的日志或未受理记录，手动和自动刷新沿用相同规则。看得到活动但无权打开任务时，参与记录保留可复制编号，隐藏详情链接。Agent 令牌不能读取私有内容。浏览器内容权限见[升级说明](../UPGRADING.md)。

- `taskRun` 是执行快照，`taskEvent` 是按 `runId` 和 `version` 追踪的技术时间线。`taskRequest` 单独反映未受理尝试。统计执行量和成功率时只纳入已受理运行。异常是诊断信息，超过期限的运行仍保留原状态。
- `parameters` 和 `detail` 是服务筛选的 JSON 摘要。使用有限的枚举、数字和布尔值，例如尺寸、计数、耗时或稳定错误码。`parameters` 按类型注册字段筛选，事件详情按 `src/lib/task-fields.ts` 的白名单筛选。业务入口仍须主动选择安全字段和受控值。
- 在任务参数、事件、错误码、拒绝原因和技术日志中排除原始请求、提示词、生成内容、媒体、个人资料、凭据、Cookie、堆栈、签名 URL 和供应商原始响应。用户、业务、供应商任务标识使用指定字段，`provider` 和 `model` 使用服务端确认的标识。错误映射到短机器码，界面通过 i18n 解释。
- 用户读取任务须核对所有者。后台通过现有鉴权和任务权限查看运行、拒绝诊断和日志。私有内容走具有 `admin.tasks.content` 权限的浏览器会话，仍须遵守结果放行判定。用户身份和积分流水继续使用相应读取权限。

## 积分、审核和私有结果

- **积分。** 价格与扣点规则来自服务端。使用积分模块和 `atomic()` 的版本或状态守卫，将任务记录、业务状态与必须一致的扣点或返还原子提交。已有原子流程可在服务端从 `@/core/tasks` 引入 `@/core/tasks` 的 `planTaskRun`、`planTaskTransition` 组合写入步骤。为外部副作用保存可恢复状态及业务幂等标识。状态更新、回调重放和诊断读操作均不会自行返还积分，业务结算必须保证只执行一次。
- **审核。** 需要审核的功能在受理前完成输入审核，受理后在释放结果前完成输出审核。拒绝、无法审核或审核尚未完成时按业务规则阻止继续提交或交付。通用任务只记录安全状态和原因码，具体审核证据由业务保存并授权读取。
- **私有存储。** 结果写入私有对象存储，持久化业务表中的对象引用。授权读取且已放行后生成短期签名链接。前端和后台私有响应均不得公开缓存。AI 存储复用 `ModeratedResultStorage` 的 `putPrivate` 和 `getReadUrl`，使用 `moderated-ai/<taskId>/<objectId>` 路径。自定义 AI 私有预览读适配在服务端使用 `src/server/ai-tasks/private-preview.ts` 的 `registerPrivateTaskReader(typeKey, reader)`，每个类型注册一次，读取布局必须与业务写端相符。后台签发失败时保留无预览状态。

## 一个最小通用示例

下面只演示受理、同步执行和完成。按项目需求把一条定义加入 `src/product/tasks.ts` 的 `productTasks` 数组，其余代码放在已鉴权、限流的服务端功能入口。示例类型只用于说明接法。

```ts
// src/product/tasks.ts · 在 productTasks 中加入此项
  {
    key: 'example_task',
    name: '示例任务',
    category: 'general',
    timeoutSeconds: 30,
    parameterFields: ['count'],
  },
```

```ts
// 服务端功能入口 · userId 由可信会话提供
import {
  beginTaskRequest,
  completeTask,
  createTaskRun,
  rejectTaskRequest,
  transitionTask,
} from '@/modules/tasks/service';

async function runExample(userId: string, count: unknown) {
  const request = beginTaskRequest({ typeKey: 'example_task', userId });
  if (
    typeof count !== 'number' ||
    !Number.isInteger(count) ||
    count < 1 ||
    count > 100
  ) {
    await rejectTaskRequest(request, {
      stage: 'validation',
      reason: 'invalid_count',
    });
    return { code: 'invalid_count' } as const;
  }

  const run = await createTaskRun({
    typeKey: request.typeKey,
    requestId: request.id,
    userId,
    source: 'api',
    parameters: { count },
  });
  await transitionTask(run.id, { status: 'processing' });
  const result = count * 2;
  await completeTask(run.id);
  return { code: 'success', taskId: run.id, result } as const;
}
```

## 现有 AI 流程参考

已有 AI 任务走 `src/modules/ai-tasks/service.ts`，支持审核和私有交付的入口见 `src/server/ai-tasks/moderation.ts`。AI 运行默认 `typeKey: 'ai'`，`category: 'ai'`，统一运行与 `aiTask` 使用同一个 ID。需要独立类型时注册 `category: 'ai'` 的定义，并把 `typeKey` 传入现有入口。AI 流程负责写入和同步两条记录。非 AI 功能只建通用任务记录以及必要的业务记录。

`submitModeratedTask` 审查输入后受理生成。生成回调若无法判断供应商是否受理，抛出 `SubmissionUnknownError`，任务保留在等待状态并标记 `submission_unknown`，须人工核对。普通异常沿用原来的确定失败处理。生成回调使用已审的输入，返回同步终态或带 `providerTaskId` 的异步结果。异步任务在供应商回调验证后或可信服务端轮询确认后调用 `settleModeratedTask`。输出审核通过且私有写入成功后才能放行。生成、输出审核或存储确定失败时由 AI 工作流按已有规则结算扣点或返还。用户通过 `getModeratedTaskForUser` / `getModeratedTasksForUser` 读取授权结果。[现有审核与存储说明](../UPGRADING.md#2026-12-09-opt-in-ai-task-moderation)

### 单进程 Node 后台查询

异步服务如果只在用户刷新时查询，断网或关页后可能止步于“供应商已受理”。单个常驻 Node 进程可接入[后台查询](../src/server/ai-tasks/polling.ts)，每个功能和供应商账号组合共用一个实例。多进程部署应由共享队列或带租约的执行器协调，Workers 使用持久队列、定时触发器或已验证的回调。

```ts
// 服务端的固定配置。queryReceipt 只查询原回执，完成后返回经校验的内容。
const poller = createModeratedTaskPoller({
  key: 'image_primary',
  provider: 'apimart',
  storage: privateStorage,
  query: queryReceipt,
});
await poller.resume(); // 在应用启动、数据库可用时执行。启动失败时由宿主重试。
const result = await submitModeratedTask(poller.deps, input);
```

- 由服务端提供稳定的 `key`，按功能和供应商账号区分，禁止复用旧账号的标识处理新账号任务。站点保留原有审核策略和私有存储。写入 `aiTask.taskInfo.pollingKey` 并绑定供应商回执后才开始查询。重启恢复按每页 50 条读取，跳过无标记、无回执、已删除、异常和已结束任务。迁移已有轮询器时避免同一笔任务由两个实例执行。
- `query({ providerTaskId, model, signal })` 必须遵守超时信号并校验返回的供应商任务号。处理中返回 `undefined`，读取异常抛错，确认终态才返回 `{ providerTaskId, generation }`。其中 `generation` 的类型为 `TerminalGeneration`。产品负责安全读取和校验媒体，结果交由 `settleModeratedTask` 统一审核、私有存储与结算。禁止把供应商原始响应、临时链接或凭证塞进任务日志。
- 每个实例最多同时检查 4 笔，首次等待 8 秒，此后间隔翻倍，上限 5 分钟。创建满 72 小时停止自动查询，保留原记录待核对。为每次查询提供 30 秒超时信号。用户状态接口鉴权、限频后可调用 `await poller.refresh(session.user.id, taskId)`，再按原归属读取结果。并发查询共享进行中的请求。关停时调用 `poller.stop()` 停止新调度。
- `submission_unknown` 表示提交结果不明。先核对原渠道和原账号，禁止按查询超时直接重提或退点。

## 任务来源与分类

- 后台入口为 `/admin/tasks`，自定义后台前缀沿用同一相对路径。导航、列表、汇总、分组、详情和日志按相同规则识别用户任务。记录须匹配已注册的业务类型和类别，所有者为注册用户或访客。AI 任务还要有同 ID、同所有者的业务记录。服务账号、无主运行和未登记的类型不进入任务中心。注册 `logCategory` 的手动同步、定时任务等进入[系统日志](system-logs.md)。后台定时查询用户的生成结果不会改变任务归属。
- 「全部任务」包括已受理的未结束、成功、失败和取消。每个任务只有一个当前状态。「异常任务」从中筛选失败、超时未结束、有异常标记或有权查看的积分异常。同一任务命中多项只计一次。页签切换清除执行状态、异常代码和页码，类型、身份及日期范围保持一致。「未受理」单独统计产品请求次数，含验证阶段尚未识别所有者的合并请求，不参与任务总数或成功率。
- 任务名优先使用已注册的业务名称。通用生成任务按媒体类型显示名称。用 `#` 加末尾 8 位可搜索短编号，授权、详情请求和日志始终使用完整 ID。短编号可能重复。活动参与记录和用户时间线通过 `/admin/tasks?taskId=…` 直达对应详情。刷新后仍可读取，权限和归属由后端重新检查。
- 从服务端工具目录取工具 ID。多个活动共用入口时，用 `const submissionPages = ['/events/winter-poster']` 登记额外公开路径。自定义提交在服务端使用 `entry: toolTaskEntry(request, toolId, submissionPages)`，函数见 [task-entry.ts](../src/server/task-entry.ts)。非页面调用可提供 `source: 'api'` 等短码。禁止直接透传请求体中的来源字段。
- 提交页面只接受同源、匹配已登记工具路径或公开路径的浏览器来源提示。只保存规范路径，不保存完整网址、查询参数或片段。缺少证据时标为未记录，不根据会员身份、最近访问或命中活动推测页面。来源不参与鉴权、计价和活动选择。
- 访客试用由成功预留额度时实际匹配的活动决定。任务创建时把工具、页面、访客使用方式与活动 ID、名称写入运行参数中保留的 `entry`，与通用参数白名单分开。后续改名、轮询和结算不修改该记录。访客付费不带试用活动。列表、详情仅向拥有 `admin.guest.read` 的管理者展示活动名和 ID。用户本人只看到已公开的工具、提交页和试用或积分方式。活动预算、访客凭据和风控信息不进入任务。
- 用户的「我的任务」支持全部、进行中、成功、失败、取消。收件箱用于在途和未读提醒，历史列表按所有者查询，两者均只展示已受审且可见的本人任务。

## 从任务详情排查问题

- 后台任务中心的执行日志按版本倒序排列。标题显示整单状态，每步显示自己的结果和时间。例如供应商受理后仍需等待生成。即使生成失败，已完成的积分退回仍显示通过。未启用的审核标为已跳过，开始事件、进度和待确认回执各自标明。自定义事件没有明确结论时显示已记录，缺失的步骤不补造结果。
- 失败或待确认节点直接展示可用原因和排查提示。点「技术字段」查看本步结果、事件代码、当时的任务状态和已授权的诊断字段。相邻轮询只有在阶段、状态、结果和诊断一致时才合并，保留次数、首次和最后时间以及最近一次明细。单次查询失败只描述该次查询。未记录的查询不会出现在时间线里。生成内容无效和私有存储写入失败分别写入 `generation` 和 `storage`，中间事件缺失也能确定失败阶段。
- 用户从「我的任务」或任务通知打开自己的受审 AI 任务。`GET /api/ai/tasks?taskId=…` 的 `steps` 按最近步骤在前排列，每个公开阶段只展示最后一条记录，字段为 `step`、`outcome` 和 `createdAt`。只展示有记录的受理、提交、生成、结果审核、存储、交付或处理状态。列表和通知摘要不查询步骤。技术字段、内部标识和积分事件不进入用户时间线。结果内容仍按原有放行条件提供。

## 验收

- 运行 `pnpm check:tasks` 和 `pnpm test:tasks`。用项目隔离环境验证功能实际入口，涉及数据库变更时按 [升级说明](../UPGRADING.md) 处理站点工作副本和数据库。
- 从入口验证受理成功与拒绝分别入账。确认一次受理只产生一个运行，事件和运行版本匹配。验证同步成功、失败、进度和终态，并按该任务的接入方式覆盖队列、回调、轮询与取消。
- 验证重复及乱序回调、回调和轮询竞态、超时诊断、未知提交结果和业务失败。涉及积分、审核或私有对象时，覆盖并发结算、一次扣点或返还、未放行结果阻断及短期签名授权。
- 核对后台列表、详情、日志和拒绝诊断按权限展示。检查摘要与错误中没有敏感数据，验收跨用户读取和私有结果访问。涉及页面时用仓库 Playwright 验收桌面和手机，从提交到结果展示走完整流程。
