# 运行与接管

团队卡点处理遵循 [转人工与交接规范](human-handoff.md)，验收日志复查遵循 [证据与标准校准规范](evidence-and-calibration.md)。这些规范中未实现的自动路由、预算和通知不能当作已有运行保证。

项目默认 production 模式，providers、bindings 和 engine 都未配置，批准角色成员为空。创建任务后会 blocked，readiness 列出各节点能力缺口。不要把阻塞改成通过。

1. 配置项目仓库、发布平台、同步策略、观察窗口与阈值。
2. 编辑方法清单或注入 methods；注册提供方，设置逻辑能力绑定。
3. 注入 Agent engine；其 execute(request, context) 只能通过 context.call 调用当前阶段工具。
4. 通过外部 approvalRoles 配置主体（默认清单位于 flow-packs/delivery/policies/approvals.yaml），注入 authorize 验证身份、角色、环境及动作权限。
5. 通过 CLI 或 Control API 创建任务；每个人工 Gate 使用当前 approvalId。

工具结果不确定会保留 pending，核对外部事实后通过 runtime.reconcile 登记真实输出，再 resume。不要直接重复执行写操作。已配置能力在启动时固定版本；缺失能力可补齐后在进入阶段时绑定。修改已执行阶段的方法、引擎或 Gate 定义会导致版本不匹配，需要明确迁移或新建任务，不能悄悄沿用旧证据。

默认研发包回到开发并成功重跑后，按 invalidates 清理下游产物；通用内核不推断业务依赖。新 Gate 使用新 approvalId。maxStageVisits 限制节点重访；启用 collaboration 后，maxAttemptsPerVisit 另限制同 visit 的执行尝试。预算耗尽需授权 resolveHandoff 明确理由并增开尝试，不能只反复 resume。Agent 轮次/超时与它们不同，不是全任务费用预算。

CLI 可用 handoff、resolve-handoff、annotate、artifact 查看与处置。handoff 决策文件包含 handoffId、decision、reason、feedback；actor 来自命令或可信 API 身份。外部写结果未知必须先 reconcile，不以 retry 代替回读。

release-publish 必须在 H7 后执行，并需要独立的 capability.write 权限。默认未授予。API 的 authenticate 只提供身份入口；生产部署还需要团队范围及项目级访问控制、凭据与日志治理。文件状态存储不适合分布式部署。

阶段验收器核对产物结构、必要检查、版本和证据引用是否齐备；无法仅靠布尔值和 URI 证明业务事实正确，真实引擎和工具还须经过 evals 与真实环境验证。
