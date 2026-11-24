# 当前架构：框架、流程包、适配器、宿主

团队协作执行已扩展到 v3：完整七阶段、阶段验收、恢复/交接与标准校准流程见 [team-workflow.md](team-workflow.md)。以下组件图包含新增的协作能力，不表示已部署远程服务。

本轮重构后，七阶段研发交付是可选流程包；通用框架不再加载研发目录，也不按阶段编号判断代码、发布或观察规则。

通用结果可没有业务版本字段（versionRefs 为空对象）；需要代码版本和上下游同版本的要求由研发包检查，工具与流程本身的绑定仍由 Runtime 保存。

```mermaid
flowchart TB
  HUMAN[人：需求、取舍、审批]
  subgraph HOST[宿主入口]
    CLI[CLI / Control API]
    CONFIG[仓库外环境配置\nSkill、工具、引擎、权限、存储]
    IM[钉钉接口 · 未接通]
  end
  subgraph PACK[可替换流程包]
    DEV[delivery 七阶段包\n阶段、岗位、产物、版本关系、人工关口]
    OTHER[其他业务流程\n摘要示例已验证]
  end
  subgraph FRAME[通用框架]
    ASSEMBLE[Orchestrator\n装配流程定义与依赖]
    STATE[Runtime\n状态、等待恢复、审批]
    REC[协作策略\n尝试预算、阻塞分类、交接及校准批注]
    WORK[Worker Runtime\n组合 Skill、派发 Agent、交付产物]
    CHECK[验收执行\nHarness / 契约 / 独立 Agent]
    EVIDENCE[证据解析\n实际请求路径、调用回执\n独立观察要求]
    EXEC[唯一工具执行入口\n绑定与摘要、范围、Schema\n授权、幂等调用键、记账]
  end
  subgraph ADAPTER[适配器与外部资源]
    ENGINE[Agent Engine\n当前：Codex CLI v3]
    TOOL[可替换工具 Provider\n本地 / CLI / API / MCP transport]
    RESOURCE[工作区、文档、测试及业务平台]
  end
  subgraph DATA[持久化]
    RUN[Run Store\n状态、版本、调用及审批账本]
    ART[Artifact Store\n内容寻址存取及完整性]
    AUDIT[按流程阶段投影的日志\nAgent trace、命令回执]
  end
  HUMAN --> CLI
  HUMAN -.-> IM
  CONFIG -.-> ASSEMBLE
  CLI --> ASSEMBLE
  IM -.-> ASSEMBLE
  DEV --> ASSEMBLE
  OTHER --> ASSEMBLE
  ASSEMBLE --> STATE
  STATE --> WORK
  STATE --> REC
  REC -->|安全恢复| WORK
  REC -->|交接请求| HUMAN
  REC --> RUN
  WORK --> ENGINE
  ENGINE -->|逻辑工具请求| EXEC
  EXEC --> TOOL
  TOOL --> RESOURCE
  WORK --> CHECK
  CHECK -->|验证命令| EXEC
  CHECK --> EVIDENCE
  STATE --> EVIDENCE
  CHECK -->|阶段结果| STATE
  STATE -->|需要决策| HUMAN
  STATE --> RUN
  WORK --> ART
  RUN --> AUDIT
  ENGINE --> AUDIT
  classDef pending fill:#f3f4f6,stroke:#9ca3af,stroke-dasharray:5 5;
  class IM pending;
```

图中分组是代码职责边界，不是微服务；当前仍为本机 Node.js 单进程串行执行。

## 四个边界

| 边界 | 负责 | 不负责 |
| --- | --- | --- |
| 框架 | 通用状态、节点执行、工具执行、证据解析、产物存取 | 决定研发必须几阶段、如何发布 |
| 流程包 | 拓扑、岗位、产物 Schema、版本关系、业务验收及人审策略 | 绑定某厂商工具或模型 |
| 适配器 | Agent 调用、工具 transport、存储实现 | 自行推进流程或代替人批准 |
| 宿主 | 配置加载、选择流程包、可信身份、授权和入口 | 把工具注册视作业务已验收 |

## Skill 与工具如何插拔

```mermaid
flowchart LR
  S[阶段声明 methods 数组] --> K[加载 Skill 指令与资源\n版本、摘要、适用范围]
  K --> DEP[汇总 requires 工具依赖]
  DEP --> B[逻辑能力绑定\nid + version + digest]
  B --> A[向 Agent 提供工具描述和 Schema]
  A --> X[统一执行入口]
  X --> P1[Provider A]
  X -.-> P2[Provider B：新任务可切换]
```

- Skill 是分析与交付方法，资源作为文本注入；脚本不会因被引用而自动执行。
- 工具完成动作。Skill 的 requires 只声明依赖，权限由宿主 authorize 控制。
- Provider 可声明 inputSchema/outputSchema/description/revision；旧提供方不声明 Schema 时兼容为任意 JSON，不冒充严格契约。
- 任务绑定固定提供方摘要，新任务可换实现；暂停任务仍需原实现或显式迁移，不支持偷偷热替换。
- 摘要覆盖函数源码、声明契约和 revision；闭包与远端行为变化需提供方主动更新 revision。

## 验收如何分工

作者 Agent 生成产物与声明 → Harness 按配置执行确定性命令 → 契约校验 → 独立 Agent 语义检查 → 产物落库 → 流程定义的人工 Gate。

证据采用 request#/path 或 call:ID#/output/path，必须能解析到本次输入或当前阶段 visit 中已完成调用。伪造 history、文件路径、未知调用和不存在字段均拒绝。每条验收标准可声明 requiredTools，要求验收者自己调用并引用；研发包开发、评审、测试阶段至少要求独立工具观察。

路径真实性不等于语义判断正确；框架没有声称用 JSON Pointer 即可证明业务无缺陷。独立新增反例、跨仓影响、浏览器和发布能力仍由相应流程包与工具实现负责。

## 目录

```text
apps/                         CLI、API、钉钉接口
flow-packs/delivery/           七阶段、岗位、业务契约及策略
packages/
  core/                       定义、注册表及摘要
  runtime/                    状态机、工具执行、绑定及就绪查询
  orchestrator/               通用装配
  worker-runtime/             阶段执行、结构验收、证据解析
  storage/                    Run 存储
  artifact-store/             产物存储
  adapters/                   Agent、工具和后端桥接
examples/summary/             真实只读非研发冒烟
tests/                        契约、门禁及流程测试
```

原 capability-registry、tool-gateway 两个薄 package 合并进 runtime，避免重复执行边界；独立存储模型保留，不为减少目录合并 Run 与 Artifact。

## 兼容与范围

旧 createDelivery 导入应改为 flow-packs/delivery/index.js；通用入口为 createProject。目录、引擎及严格 assessment 会改变恢复条件，历史任务不被重写为通过新标准；旧环境应保留或显式迁移。外部配置里的旧路径需调整。

钉钉、远程身份、分布式租约、真实发布及观察未在本轮接通。马拉松项目继续暂停，未做业务修改或发布。

当前团队协作验证：73 项测试通过，语法检查与七阶段模拟正常。真实 v3 摘要任务 `242a8fc7-ba92-4643-8177-adac52dd49d1` completed，作者和独立验收均提交 assessment、各自读取工具并引用回执；未执行反例明确为 not_run。更早 v2 任务和阻塞记录仍保留。完整模型评测、最新协议下的研发五阶段重跑、真实发布和跨平台兼容不在此验证范围内。
