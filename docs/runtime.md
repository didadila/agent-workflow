# 执行与恢复语义

## 一次运行

预检 Workflow、Worker 和能力 → 固定版本 → 保存检查点 → 执行节点 → 保存结果 → 下个节点。审批节点保存带 subjectHash 的请求并等待；只有授权策略接受当前 approvalId 的决定后才能继续。

运行中 resume 不会跨过 waiting Gate。拒绝可以路由回已有节点，每次重访节点使用新的 visit 值和调用命名空间。

## 工具调用日志

每个调用先保存 pending，再调用工具，成功且结果校验通过后保存 resolved。调用 ID 来自 runId、nodeId、visit 和稳定 key。

- resolved：同一节点重试时返回已保存结果，避免重复外部操作。
- pending：无法证明外部动作是否发生，运行 blocked，不能自动重放。应用回读外部系统后使用 reconcile 记录真实结果，再 resume。
- failed：启用协作策略后，声明为 read 的 Provider 抛错会保存失败回执；可按错误码白名单与预算重试。新的 attempt 使用新读取 ID；write 仍保留 pending，不能按只读失败处理。
- 尚未创建 pending：参数或授权检查失败，没有调用外部实现。

框架不宣称跨外部系统 exactly-once。外部动作与本地检查点不是同一事务；需要外部幂等、回读和人工/应用核对。reconcile 不会替应用核实事实。

Worker 应保持可恢复：将全部外部调用放进 context.call，使用稳定 key，在重试时以相同参数重建同一执行过程。Worker 直接调用外部服务、读取时间决定工具参数或改变调用次序，可能违反重放约定。

## 并发与停止

单 Runtime 实例对同一 run 加执行锁；Store 用 revision 防止静默覆盖。初版执行是串行的，不提供跨进程租约。一个能力调用期间不能即时取消该运行；cancel 在当前执行释放后使用，不代表撤销外部操作。

maxSteps 限制一次推进的节点数。collaboration.recovery 可配置 maxAutomaticRetries、maxAttemptsPerVisit、retryCodes；策略保存到 run。耗尽阶段尝试预算后，普通 resume 不再执行 Worker，需授权的 handoff 决策明确增开一轮。它不是全任务时间/费用预算，也不包含后台调度。Agent 自身的超时仍由适配器提供。

多个 run 可关联同一 task.id/teamId/owner，元数据不授予访问权限。handoff 保留卡点、证据、已尝试、Owner、选项与续作要求；只有明确状态和授权下才能 resolve。review.annotated 是追加事件，不改变原产物、审批对象或规则版本。

## 版本与信任边界

工作流内容变化会触发恢复不匹配；Worker 行为变化需要作者更新 version。Provider 绑定保存函数源码、契约及 revision 的摘要，同 id/version 的可见实现变化会触发 PROVIDER_MISMATCH；闭包与远程系统变化不可由源码摘要证明，需提供方更新 revision。部署需要保留原始版本与应用代码。

工具调用统一在 runtime/tool-executor 中执行：阶段范围、只读限制、Schema、授权、稳定调用键和记账共用同一入口。旧 tool-gateway、capability-registry 两个薄 package 已并入 runtime。

Method 是输入上下文，不是可执行权限；逻辑工具绑定是运行快照，后续 rebind 不影响已有任务。业务 AC、证据是否充分、方案是否变化、哪些批准失效由上层工作流/Worker 判断与实现；框架只提供通用机制。
