# 任务中心接入规范

业务需要跟踪受理、执行和交付时，从 [new-task](../.claude/skills/new-task/SKILL.md) 接入统一任务中心。同步与异步任务共用生命周期。模板提供任务记录和后台诊断，执行器、队列、重试策略、业务结果及用户入口由实际功能负责。普通 CRUD 和用户行为埋点继续使用各自的接口。

AI 生成先按[AI 产品接入](ai-product.md)核对实际渠道、输入输出审核和私有结果。模拟审核不能作为公开生图上线依据。涉及扣费或退款时加读[原子写入](database.md)，涉及身份、回调或私有数据时加读[安全规则](security.md)。

## 注册任务类型

在 `src/config/tasks.ts` 的 `taskTypes` 数组中通过 `defineTaskType` 注册。`getTaskType(key)` 查询定义，类型未注册时任务服务会拒绝创建。

- `key` 用稳定、唯一的机器码，`name` 用后台可读的名称。`category` 用于归类，AI 类型使用 `ai`。需要本地化名称时可用 `names` 按语言提供。
- `timeoutSeconds` 是诊断期限，默认 1800 秒。按真实执行时长设置。
- `parameterFields` 是安全参数摘要的字段白名单。只登记必要的技术参数。
- `stages` 声明业务自定义阶段。受理、提交、生成、回调、轮询、审核、存储和交付等已有通用阶段，可按任务需要使用。类型、类别、阶段和事件标识使用小写字母、数字及下划线，以字母开头。

## 受理、执行与结算

在服务端路由或工作流编排层调用 `src/modules/tasks/service.ts`。业务模块继续持有自己的数据。`findTaskRun(id)` 只按 ID 查找未删除的运行记录，调用方负责授权和返回字段投影。

1. **登记请求。** `beginTaskRequest({ typeKey, userId?, requestId? })` 同步返回请求 ID 和开始时间。使用可信的本地请求标识，身份从会话或可信服务端上下文获取。校验权限、限流、输入、审核及业务前置条件。受理前失败时用 `rejectTaskRequest(request, { stage, reason })`，记录稳定原因码。`taskRequest` 只用于未受理请求，匿名拒绝可能合并计数。
2. **建立运行记录。** 通过校验后，用 `createTaskRun({ typeKey, requestId, userId?, id?, source?, businessId?, parameters?, provider?, model? })` 持久化一条 `accepted` 运行及创建事件，再执行任务或提交队列。以 `requestId` 关联请求，以运行 `id` 关联事件，对上游回调与业务结果分别保留 `providerTaskId` 和 `businessId`。请求 ID 在运行表中唯一。业务若允许重试同一次提交，要按该 ID 归属读取已受理记录并返回原回执，处理并发唯一约束冲突，不重复触发副作用。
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

后台只读查询见 [Agent 接口](admin-agent.md)。列表和详情使用 `admin.tasks.read`，日志使用 `admin.tasks.logs`，未受理记录使用 `admin.tasks.rejections`。Agent 令牌不能读取私有内容。旧站按[升级说明](../UPGRADING.md)单独登记浏览器内容权限。

- `taskRun` 是执行快照，`taskEvent` 是按 `runId` 和 `version` 追踪的技术时间线。`taskRequest` 单独反映未受理尝试。统计执行量和成功率时只纳入已受理运行。异常是诊断信息，超过期限的运行仍保留原状态。
- `parameters` 和 `detail` 是服务筛选的 JSON 摘要。使用有限的枚举、数字和布尔值，例如尺寸、计数、耗时或稳定错误码。`parameters` 按类型注册字段筛选，事件详情按 `src/lib/task-fields.ts` 的白名单筛选。业务入口仍须主动选择安全字段和受控值。
- 在任务参数、事件、错误码、拒绝原因和技术日志中排除原始请求、提示词、生成内容、媒体、个人资料、凭据、Cookie、堆栈、签名 URL 和供应商原始响应。用户、业务、供应商任务标识使用指定字段，`provider` 和 `model` 使用服务端确认的标识。错误映射到短机器码，界面通过 i18n 解释。
- 用户读取任务须核对所有者。后台通过现有鉴权和任务权限查看运行、拒绝诊断和日志。私有内容走具有 `admin.tasks.content` 权限的浏览器会话，仍须遵守结果放行判定。用户身份和积分流水继续使用相应读取权限。

## 积分、审核和私有结果

- **积分。** 价格与扣点规则来自服务端。使用积分模块和 `atomic()` 的版本或状态守卫，将任务记录、业务状态与必须一致的扣点或返还原子提交。已有原子流程可在服务端从 `@/core/tasks` 引入 `@/core/tasks` 的 `planTaskRun`、`planTaskTransition` 组合写入步骤。为外部副作用保存可恢复状态及业务幂等标识。状态更新、回调重放和诊断读操作均不会自行返还积分，业务结算必须保证只执行一次。
- **审核。** 需要审核的功能在受理前完成输入审核，受理后在释放结果前完成输出审核。拒绝、无法审核或审核尚未完成时按业务规则阻止继续提交或交付。通用任务只记录安全状态和原因码，具体审核证据由业务保存并授权读取。
- **私有存储。** 结果写入私有对象存储，持久化业务表中的对象引用。授权读取且已放行后生成短期签名链接。前端和后台私有响应均不得公开缓存。AI 存储复用 `ModeratedResultStorage` 的 `putPrivate` 和 `getReadUrl`，使用 `moderated-ai/<taskId>/<objectId>` 路径。自定义 AI 私有预览读适配在服务端使用 `src/server/ai-tasks/private-preview.ts` 的 `registerPrivateTaskReader(typeKey, reader)`，每个类型注册一次，读取布局必须与业务写端相符。后台签发失败时保留无预览状态。

## 一个最小通用示例

下面只演示受理、同步执行和完成。按项目需求把一条定义加入 `src/config/tasks.ts` 的 `taskTypes` 数组，其余代码放在已鉴权、限流的服务端功能入口。示例类型只用于说明接法。

```ts
// src/config/tasks.ts · 在 taskTypes 中加入此项
  defineTaskType({
    key: 'example_task',
    name: '示例任务',
    category: 'general',
    timeoutSeconds: 30,
    parameterFields: ['count'],
  }),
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
- `submission_unknown` 表示提交结果不明。先核对原渠道和原账号，禁止按查询超时直接重提或退点。执行日志只在终态显示徽标，历史事件的状态可在技术字段中查看。

## 验收

- 运行 `pnpm check:tasks` 和 `pnpm test:tasks`。用项目隔离环境验证功能实际入口，涉及数据库变更时按 [升级说明](../UPGRADING.md) 处理站点工作副本和数据库。
- 从入口验证受理成功与拒绝分别入账。确认一次受理只产生一个运行，事件和运行版本匹配。验证同步成功、失败、进度和终态，并按该任务的接入方式覆盖队列、回调、轮询与取消。
- 验证重复及乱序回调、回调和轮询竞态、超时诊断、未知提交结果和业务失败。涉及积分、审核或私有对象时，覆盖并发结算、一次扣点或返还、未放行结果阻断及短期签名授权。
- 核对后台列表、详情、日志和拒绝诊断按权限展示。检查摘要与错误中没有敏感数据，验收跨用户读取和私有结果访问。涉及页面时用仓库 Playwright 验收桌面和手机，从提交到结果展示走完整流程。
