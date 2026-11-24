# 架构迁移说明

- 默认研发入口：从 @agent-workflow/orchestrator 的 createDelivery 改为 flow-packs/delivery/index.js 的 createDelivery。
- 新的通用装配：@agent-workflow/orchestrator.createProject，显式接收 flow/stages/roles/methods/validate 等定义。
- 根目录 workflows/workers/methods/knowledge/policies/config 移入 flow-packs/delivery；业务产物 Schema 同样迁移。通用 StageResult Schema 位于 worker-runtime/contracts。
- capability-registry 与 tool-gateway 两个包移除；注册/就绪查询位于 runtime/capabilities，实际执行位于 runtime/tools。
- createStageValidator 从 artifact-store 移到 worker-runtime/validation；研发版本关系在 delivery 包。
- Codex 引擎升到 v2：提示词要求可解析证据，返回工具描述与回执引用。自定义引擎也须按此契约返回引用。
- 真实阶段只接受 request#/... 和 call:ID#/output/...；实际内容必须存在。独立标准 requiredTools 约束当前检查自身调用，不能借用作者调用。
- 资源路径以 Skill 入口目录为根；YAML frontmatter 可声明 resources/requires/appliesTo。多个 Skill 使用阶段 methods 数组。
- Provider revision 表达外部配置、闭包或远端实现变化；自动摘要不能证明远端行为未变。未声明 Schema 的旧提供方保留兼容模式。
- 本次不自动迁移任何历史 run。旧流程、Worker、Provider 或引擎不匹配时停住是预期行为，不能修改旧摘要强行恢复。已 completed 的历史任务保留历史结果，不重新认证为新门禁通过。

配置仍可保留在仓库外。原 small-task 已完成记录及马拉松暂停状态未修改；恢复业务前建立新的兼容环境与可信代码基线。

## 团队协作 v3

- Codex 引擎现为 v3，新增 assessment 契约与恢复上下文。默认研发包真实模式要求作者及独立判据的结构化判断；旧输出不能直接视为符合新标准。
- 默认研发包启用 collaboration，通用内核默认关闭；策略复制到 run，不按后来的配置静默变更。
- maxAttemptsPerVisit 限制同 visit 的执行，maxStageVisits 限制成功节点重访，maxAutomaticRetries 控制一次推进的自动重试。费用/时间总预算未实现。
- 启用协作时 read 失败可记 failed，新的 attempt 使用新读取 ID；write 保持稳定调用键，pending 必须回读。旧未启用运行继续原保守策略。
- CLI/API 新增任务关联、handoff.resolve、annotate、artifact 查询；宿主需授权 handoff.resolve 和 review.annotate。Owner 路由身份不等于身份认证。
- humanGates 只在创建流程时显式选择，不给旧任务补“自动批准”。默认发布及 incident 授权关口受保护。
