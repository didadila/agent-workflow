# 团队协作执行流程 v3

目标：把团队任务在成员、Agent 和外部系统之间可靠交接。阶段验收始终存在，人工关口按风险配置；普通可恢复问题先由执行者在边界内处理，必须找人时附带事实、责任人及续作要求。

## 1. 全链路

```mermaid
flowchart TD
  IN[团队接受任务\n关联 taskId、teamId、负责人] --> BASE[冻结流程、Skill、工具与验收标准版本]
  BASE --> S1[1 需求澄清\n来源、范围、AC、未决项]
  S1 --> S2[2 技术方案\n基线、接口、影响、测试与回退]
  S2 --> S3[3 开发自测\n实际修改、命令及证据]
  S3 --> S4[4 独立评审与影响\n实际上下文、消费场景与回归点]
  S4 --> S5[5 独立测试\n覆盖分母、反例、失败与缺口]
  S5 --> S6[6 合版发布准备]
  S6 --> H6{H6 人批准具体合入}
  H6 --> BUILD[合入、构建与差异复验]
  BUILD --> H7{H7 人批准具体发布}
  H7 --> PUB[执行发布并回读事实]
  PUB --> S7[7 观察与交付\n窗口、指标、异常与残留]
  S7 --> DONE[任务结案与归档]
  S1 & S2 & S3 & S4 & S5 & S6 & BUILD & PUB & S7 -->|阻塞| REC[分类、预算及副作用检查]
  REC -->|可自动处理| FIX[修正或安全重试]
  FIX --> RESUME[恢复原 run.cursor\n原阶段重新验收]
  REC -->|需要决策/支持或预算耗尽| HAND[结构化交接\n事实、已尝试、责任人、选项与续作]
  HAND --> HUMAN[有权限的人提供反馈或处置]
  HUMAN -->|外部写结果未知| READ[先回读并 reconcile]
  READ --> RESUME
  HUMAN -->|允许继续| RESUME
  HUMAN -->|终止| CANCEL[取消并保留事实]
  AUDIT[授权成员随时查看日志与验收标准] -.-> HAND
  AUDIT -.-> CAL[追加校准批注\n不覆盖原结论]
  CAL -.-> NEW[确认新规则版本\n新任务或显式迁移后复验]
  classDef person fill:#fff0d2,stroke:#c77c00;
  class H6,H7,HUMAN person;
```

每个阶段包含下一节的验收循环；上述正常顺序仅在阶段通过及其配置的人工 Gate 通过后推进。H1—H5 可按团队风险策略保留或减少，默认研发包仍保留；图没有将它们伪造为已自动批准。正式发布、合入及异常处置关口不能通过 humanGates 列表删除。排除真实发布/观察的任务应使用不含这些节点的独立 workflow。

明确代码缺陷由配置的失败路由回开发；需求/方案实质变化需在流程定义中返回对应确认点，不由框架猜测业务取舍。

## 2. 每个阶段的独立执行循环

```mermaid
flowchart LR
  RULE[锁定判据/输入/版本] --> AUTHOR[作者 Agent + Skill + 工具]
  AUTHOR --> SNAP[保存候选产物\n即使稍后验收失败也可排查]
  SNAP --> H[Harness 与契约检查]
  H --> INSPECT[独立只读验收\n实际观察、判断摘要、反例、未知]
  INSPECT --> RESULT{验收结果}
  RESULT -->|失败/阻塞| REC[恢复分类与交接循环]
  RESULT -->|通过| GATE{流程是否配置人工关口}
  GATE -->|否| NEXT[下一阶段]
  GATE -->|是| HUMAN[责任人审阅具体版本及证据]
  HUMAN -->|批准| NEXT
  HUMAN -->|退回| REWORK[指定阶段返工并重新验收]
```

每条严格判断记录必须包含 scope、observations（fact+evidenceRefs）、rationale、counterexamples、limitations、nextActions；未设计反例需解释原因。执行失败的反例不能与 passed 并存，未执行必须明确 not_run。记录判断摘要，不要求模型内部思维链。

nextActions 是模型建议，不是已授权任务或新建的人工 Gate；只有流程定义和受控交接能推进状态。成员可批注不必要或不存在的建议角色，框架不会自动为它增加审批。

默认研发包在真实模式要求作者 assessment；启用独立验收后，各条判据也要求 assessment。独立验收仍需配置 inspector/requireInspection；没有引擎或工具不能以写满字段代替真实执行。

## 3. 卡点如何处理

```mermaid
flowchart TD
  B[阶段阻塞] --> P{存在 pending 外部调用?}
  P -->|有| U[禁止自动重放\n交操作负责人回读/reconcile]
  P -->|无| R{命中配置的安全重试错误码\n且自动次数和阶段尝试预算未耗尽?}
  R -->|是| AUTO[记录恢复动作并重跑\n新 attempt 的读取获得新回执]
  R -->|否| C[按卡点分类]
  C --> E[环境/权限 → 环境 Owner]
  C --> F[框架/协议 → 维护者]
  C --> D[业务澄清 → 产品负责人]
  C --> DEV[代码/验收失败 → 研发负责人]
  E & F & D & DEV & U --> HAND[生成交接及本地 inbox]
  HAND --> H[责任人决策，附理由与反馈]
  H --> V[仍需原阶段复验\n不得直接将结果改成通过]
```

当前自动恢复为配置错误码的有界重跑，不是通用故障诊断平台；Agent 根据反馈修正输出，工具是否支持具体修复由环境注入。只读 Provider 的失败在启用协作策略时保存 failed 回执，可按策略重试；write 失败保留 pending，必须核实。Provider 的 read/write 声明必须可信。

## 4. 人如何查看与校准

- inspect、artifact、阶段 JSON 查看原始判据、候选产物、命令和验收报告；失败候选也保存为内容寻址产物。
- handoff 与 inbox.json 展示当前责任人及请求。inbox 是本地持久投影，ID 可供通知消费者去重；没有真实钉钉发送、认领/超时升级和消息投递确认。
- annotate 追加带操作者、判据/版本、具体问题及参考材料的校准记录，不改写原产物、不放行审批、不自动修改标准。
- 更新规则仍由环境 Owner 确认版本，新任务使用；进行中任务需要显式迁移。当前没有自动修改 Skill 或降低标准的逻辑。

## 5. 外部配置示例

```yaml
# 完整默认研发 workflow 的例子；不发布任务请另选 workflow。
humanGates: [H1, H5, H6, H7, incident]
collaboration:
  enabled: true
  owners:
    framework: framework-maintainer
    environment: environment-owner
    engineering: engineering-owner
    product: product-owner
    operator: engineering-owner
  recovery:
    maxAutomaticRetries: 1
    maxAttemptsPerVisit: 3
    retryCodes: [INVALID_STAGE_RESULT, INVALID_ASSESSMENT, INVALID_INSPECTION]
```

审批角色成员和 authorize 仍由宿主注入；handoff.resolve 还检查责任人/角色成员。人工增开一轮尝试需明确决策和理由，记录预算增加；普通 resume 不能绕过耗尽的尝试上限。

通用 runtime 默认不启用协作策略；默认 delivery 包启用，外部显式配置可替换。策略保存到 run，新运行继承新配置，旧运行不静默换策略。taskId 关联多个 run 供团队归并，但不是一个共享状态的分布式任务看板。

## 6. 代码对应

| 能力 | 位置 |
| --- | --- |
| 团队任务、尝试预算、恢复、交接决定、批注 | packages/runtime/src/index.js |
| 阻塞分类、交接结构 | packages/runtime/src/collaboration.js |
| 副作用及失败回执处理 | packages/runtime/src/tool-executor.js |
| 候选保存、结构化判断、原阶段复验 | packages/worker-runtime/src/index.js、assessment.js |
| 独立标准、嵌套引用检查 | packages/orchestrator/src/index.js、inspection.js |
| 人工关口策略 | flow-packs/delivery/index.js |
| 阶段日志、attention、本地 inbox | packages/orchestrator/src/audit.js |
| 人工处置和日志入口 | apps/cli/index.js、apps/control-api/index.js |

指标口径仍在 README，不新增展示页面。主动人工工时、模型费用、跨任务质量观察尚无完整采集，本轮不计算 ROI。马拉松保持暂停，未发布。

## 收益指标与统计口径

基线是团队现有的“人＋Agent＋Skill”，按相近任务类型、规模、风险和验收要求比较。以任务为单位，重试、多个 run 和返工归并到同一个团队任务；生产任务与框架冒烟分开，不因失败或取消删除记录。先约定统计期、缺陷观察窗口及角色时薪，不凭完成率宣称收益。

| 指标 | 定义及采集要求 |
| --- | --- |
| 人工投入 | 所有参与者实际工作分钟数之和，包含准备、澄清、审批、排障、复核、返工；等待不计主动工时，多人同时工作分别累加。需主动计时或工时记录，不能用审批事件间隔推算 |
| 交付周期 | 从接受任务到确认交付的自然时间；另拆机器执行、排队、环境等待和等人决定。期末未完成单列账龄，不伪造结束时间 |
| 转人工负担 | 各类别交接次数、涉及人数、人工工时及等待时长。一个卡点的重复催办不算新问题；返工后再出现记新的 episode，并关联原卡点 |
| 无救援合格交付率 | 同一批任务中达标交付且未发生非计划执行救援的任务数 ÷ 已结案任务数（交付、失败终止、取消均纳入）。计划内审批/澄清单列；未结案任务另报账龄，不能悄悄移出样本。按团队任务归并，不以某个成功 run 替代整项结果 |
| 交付质量 | 同一观察窗口内的遗漏、返工及逃逸缺陷，按严重度分类；尚未结束观察的任务单列。用例通过数不替代交付质量 |
| 执行与维护成本 | 所有模型轮次（含失败/验收）、工具/环境费用，以及框架维护和验收规则校准工时。建设投入单列，并按预先约定周期摊销，避免重复计费 |

净收益＝可比任务的基线总成本－框架方案总成本。总成本包含人工、运行、维护/摊销，以及有可靠依据的缺陷处置成本；已经计入人工返工的费用不再重复加。没有可核实损失时不把“潜在事故避免”折成收益。质量不下降是成本比较的前提；没有基线及完整工时数据时只报告观察值，不宣称 ROI。

当前日志可提供部分运行、调用和审批时间；尚无完整主动工时、模型费用、任务归并和质量观察采集，不能据此算出上述全部指标。
