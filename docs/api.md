# API

所有包使用 ESM。持久化运行数据、方法资产及工具输入输出只允许 JSON 值；执行器、授权和校验器等配置槽位显式接收函数，不属于持久化数据。

## core

- `createWorkflow({ id, version, start, nodes })`：检查节点唯一性、转移目标、可达性与结束节点。
- `createWorker({ id, version, requires?, methods?, execute })`：声明逻辑能力、方法与执行函数。
- `createMethod({ id, version, instructions, resources?, resourceContents?, requires?, appliesTo? })`：注册方法资产并生成内容摘要。仓库外加载器读取声明的资源；core 本身不访问文件或执行脚本。
- `createCapability({ id, version, effect, execute, description?, inputSchema?, outputSchema?, revision?, validateInput?, validateOutput? })`：effect 为 read/write；Schema 在统一工具入口校验，自定义校验函数须返回 true。未声明 Schema 兼容为任意 JSON；实现摘要不覆盖闭包及远端行为，变化须更新 revision。
- `createRegistry()`：提供 register、bind、snapshot、resolve、list。相同实现 id/version 不能覆盖注册。

### 节点

```js
{ id: 'a', type: 'task', worker: 'worker-id', input: { optional: 'data' }, next: 'b' }
{ id: 'b', type: 'approval', role: 'owner', next: 'done', reject: 'a' }
{ id: 'done', type: 'end' }
```

approval 不提供 reject 路由时，拒绝将运行置为 rejected。每次进入 Gate 都生成新 approvalId，旧请求不能复用。角色是交给应用授权策略判断的元数据，不是认证结果。

### Worker

`execute({ input, nodeInput, outputs }, context)` 返回 JSON 产物。outputs 以节点 ID 索引，包含当前运行此前的节点产物。回退后原产物保留，重跑成功会更新该节点产物，应用负责业务失效策略。

context 包含 runId、nodeId、methods、visit、workflow、feedback、approvals、emit、tools()、evidence() 及 call(name, input, { key, readOnly? })。tools() 提供当前绑定描述，evidence() 提供本阶段 visit 的已完成回执。每次调用须使用稳定且本次执行唯一的 key，并 await；不允许并行工具调用。

Capability 的 `execute(input, { runId, nodeId, idempotencyKey })` 由使用方实现。工具凭据不放入运行输入；从受控进程环境或客户端取得。

## runtime

`createRuntime({ workflows, workers, methods?, registry, store, authorize?, onEvent?, maxSteps?, capabilityResolution? })`；capabilityResolution 为 eager 或 stage。

| 方法 | 用途 |
|---|---|
| `start({ workflowId, version, input? })` | 预检依赖，创建并执行到等待、阻塞或结束 |
| `resume(runId, { feedback? })` | 从检查点继续；feedback 仅用于 blocked，不自动批准或重放未知调用 |
| `decide(runId, { approvalId, decision, actor, comment? })` | 对当前 Gate approve 或 reject |
| `reconcile(runId, { callId, output, actor })` | 应用已回读核实外部结果后，登记未知调用的实际输出 |
| `cancel(runId, { actor })` | 取消非终态运行；不回退已经发生的外部副作用 |
| `get(runId)` / `list()` | 查询运行记录 |
| `resolveHandoff(runId, { handoffId, actor, decision, reason, feedback? })` | 当前交接的授权决策；不代替验收，未知写先 reconcile |
| `annotate(runId, { actor, nodeId, criterionId, ruleVersion, kind, observation, references? })` | 追加标准校准观察，不修改原产物或批准 |

状态为 pending、running、waiting、blocked、completed、rejected、cancelled。错误使用 FrameworkError，带 code、message、details。Worker 与工具错误导致 blocked；无效预检、过期批准、授权拒绝和冲突作为异常返回给调用者。

`authorize(request)` 必须明确返回 true 才允许动作。action 包括 capability.write、approval.decide、capability.reconcile、run.cancel。请求携带对应的运行、调用或批准对象。应用必须从已认证会话获得 actor；不能直接相信客户端传入的任意名字。读取类数据的认证、访问控制与租户隔离也由接入应用提供。

`onEvent(event, runId)` 是观察回调，不能作为可靠消息队列或审批业务逻辑。回调失败不会回滚运行，事件同时保存在检查点里；可靠通知需在适配层实现游标消费或 outbox。

start 支持 task（id/teamId/owner）元数据；createProject.start(input, {task}) 和 CLI --task 可透传。createRuntime 支持 collaboration，策略固定到任务。新的授权 action 为 handoff.resolve、review.annotate，仍要求宿主明确返回 true。

Control API 新增 POST /tasks（input+task）、GET /runs/:id/handoff、GET /runs/:id/artifacts/:artifactId、POST /runs/:id/resolve-handoff、annotate、reconcile。API 忽略 body 内的 actor，使用 authenticate 返回值。项目级访问隔离仍由宿主补齐。

## storage

通用装配入口是 `@agent-workflow/orchestrator.createProject`，显式传入 flow/stages/roles/methods/validate 等定义。默认研发入口是 `flow-packs/delivery/index.js` 的 createDelivery，不再从 orchestrator 导出。结构校验位于 worker-runtime/validation，证据解析位于 worker-runtime/evidence。

- `createMemoryStore()`：适用于测试和短生命周期进程。
- `createFileStore(directory)`：从 `@agent-workflow/storage/file` 导入，适用于单进程开发；临时文件写入后 rename。

存储接口详见 adapters.md。运行记录包含输入、产物、方法和事件，接入方需要自行控制数据访问、留存与脱敏。
