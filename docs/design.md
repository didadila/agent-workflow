# 数字员工研发全链路项目方案 v2

> 本文保留七阶段业务方案。当前工程边界与目录已按纯框架重构，参见 architecture.md 和 architecture-migration.md；本文旧目录或“未接入”描述不作为当前实现状态。

目标：先跑通需求澄清到上线观察的七大节点，再接入钉钉会话、任务委托与进度同步。项目采用“流程编排＋岗位 Worker＋能力契约＋可替换实现”，不绑定某套 Agent、Skill 或 MCP。

本文为研发流程业务方案，当前实现状态见 implementation-status.md；已有本地工具和真实 Codex 冒烟，发布等平台能力尚未接通。人工节点是建议的首版团队规则，并非所有行业项目的统一要求。

## 1. 全链路总图

图中橙色 H 节点为必须人工决策的关口；常规执行、取证、检查和阶段交接由 Worker 完成。H1–H7 为首版默认人工关口；异常处置为条件触发人工介入。

```mermaid
flowchart TD
    IN[提交需求或工单] --> S1[1 需求澄清]
    S1 --> H1{H1 产品负责人确认范围与 AC}
    H1 -->|退回| S1
    H1 -->|确认| S2[2 技术方案]
    S2 --> H2{H2 研发负责人确认方案}
    H2 -->|退回| S2
    H2 -->|确认| S3[3 开发与自测]
    S3 --> H3{H3 研发负责人确认开发效果}
    H3 -->|不符| S3
    H3 -->|确认| S4[4 代码评审与影响分析]
    S4 -->|缺陷待修复| S3
    S4 --> H4{H4 代码 Owner 确认评审结论}
    H4 -->|退回| S3
    H4 -->|确认| S5[5 测试验收]
    S5 -->|缺陷修复并重新评审| S3
    S5 --> H5{H5 QA 确认当前版本可发布}
    H5 -->|不通过| S5
    H5 -->|确认| S6[6 合版与发布准备]
    S6 --> H6{H6 授权人批准具体合入}
    H6 -->|退回| S6
    H6 -->|批准| BUILD[合入与构建 校验产物]
    BUILD --> H7{H7 发布人批准并执行正式发布}
    H7 -->|退回| S6
    H7 -->|已发布| S7[7 上线观察与交付归档]
    S7 -->|观察达标| DONE[完成]
    S7 -->|异常| HX{人工决策 止损或修复}
    HX -->|修复| S3
    HX -->|回退| RB[按批准方案回退并复验]
    RB --> S7
    classDef human fill:#fff0d2,stroke:#c77c00,color:#4b3100;
    class H1,H2,H3,H4,H5,H6,H7,HX human;
```

所有退回都携带原因、证据和待办；不重新创建同一个需求。需求或方案发生实质变化时回到对应上游确认；代码、配置、构建或发布内容变化时，重新评估哪些评审、验收与批准已经失效。

## 2. 七个节点的独立流程

### 2.1 需求澄清

```mermaid
flowchart LR
    A[原始需求] --> B[读取文档与现状]
    B --> C[拆分范围 规则 AC 和依赖]
    C --> D{存在关键歧义}
    D -->|有| H[人工补充业务意图或取舍]
    H --> C
    D -->|无| R[形成需求规格和测试草案]
    R --> G{H1 产品负责人确认}
    G -->|退回| C
    G -->|通过| O[登记需求版本 交给方案节点]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class H,G human;
```

- **负责：** 协调 Worker；产物为 `requirement`、`acceptance-criteria`、`open-issues`。
- **合格：** 目标与非目标明确；每条 AC 可观察、可验证；阻断开发的业务歧义消除；依赖有负责人；H1 绑定需求版本。
- **能力注入：** 文档读取、需求/工单查询、现状检索【工具】；需求拆分与澄清方法【Skill】。设计稿解析按需注入。

### 2.2 技术方案

```mermaid
flowchart LR
    A[确认后的需求] --> B[定位仓库 基线 接口与依赖]
    B --> C[设计实现 兼容 测试及回退方案]
    C --> D[独立评估方案与风险]
    D --> E{关键条件具备}
    E -->|缺资料或能力| H[人工确定负责人或技术取舍]
    H --> B
    E -->|具备| G{H2 研发负责人确认}
    G -->|退回| C
    G -->|通过| O[方案版本与任务 DAG]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class H,G human;
```

- **负责：** 研发 Worker，评审 Worker 协助；产物为 `technical-plan`、`task-graph`、`test-plan`。
- **合格：** AC 有实现与验证映射；接口和基线明确；历史兼容、依赖、发布及回退路径可执行；H2 绑定方案版本。
- **能力注入：** 代码/符号检索、接口契约读取【工具】；架构、领域约束与方案审查方法【Skill】。

### 2.3 开发与自测

```mermaid
flowchart LR
    A[方案与任务] --> B[检查环境与能力就绪 创建隔离工作区]
    B --> C[实现与必要测试]
    C --> D[静态检查 构建 部署到测试环境]
    D --> E[按 AC 自测 保存证据]
    E --> F{自测通过}
    F -->|否| C
    F -->|是| G{H3 研发负责人确认效果}
    G -->|不符| C
    G -->|确认| O[固定 commit 与自测报告]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class G human;
```

- **负责：** 研发 Worker；产物为代码版本、自测记录、构建与测试证据。
- **合格：** 必要检查通过；证据证明最新代码生效；AC 与未覆盖项逐条记录；H3 确认当前版本的开发效果。发现方案变化则回技术方案节点。
- **能力注入：** 工作区、代码编辑、命令执行、构建、测试部署、交互和取证【工具/执行环境】；编码规范与自测方法【Skill】。

### 2.4 代码评审与影响分析

```mermaid
flowchart LR
    A[当前 diff 与 commit] --> B[正确性 逻辑 规范审查]
    B --> C{存在确认缺陷}
    C -->|有| R[返回开发 附证据与修正建议]
    C -->|无| D[逐项判断历史行为改变]
    D --> E{影响结论}
    E -->|待确认| F[补上下文与消费方证据]
    F --> D
    E -->|有影响| I[梳理消费场景 业务 Owner 与回归点]
    E -->|无影响| G{H4 代码 Owner 确认}
    I --> G
    G -->|退回| R
    G -->|确认| O[评审报告 影响表与测试要求]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class G human;
```

- **负责：** 独立评审 Worker；产物为 `review`、`impact`、`regression-requirements`。
- **合格：** 阻断缺陷解决；关键历史影响已厘清；测试点可执行；H4 绑定实际 head SHA。有影响不等于代码错误，通知业务也不能替代修复缺陷。
- **基础库采用两次检查：** 本节点做 CR 初评；申请 release 合入时，在节点 6 深入检查实际消费版本与业务调用场景。业务同步在合并前后及是否等待验证，使用团队明确策略。
- **能力注入：** 完整 diff、源码上下文、引用链、提交历史与 Owner 查询【工具】；正确性审查和历史兼容判定【Skill】。引用图只能提供线索，需读取消费代码确认实际影响。

### 2.5 测试验收

```mermaid
flowchart LR
    A[评审版本 AC 与回归要求] --> B[固定测试批次 版本 环境和数据]
    B --> C[独立执行功能 异常与影响回归]
    C --> D{测试结果}
    D -->|缺环境| X[blocked 等待环境负责人处理]
    X --> B
    D -->|失败| R[缺陷分派 修复后回开发与评审]
    R --> B
    D -->|通过| E[汇总证据和剩余风险]
    E --> G{H5 QA 确认当前版本可发布}
    G -->|退回| C
    G -->|确认| O[QA 结论与验收版本]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class G human;
```

- **负责：** 测试 Worker，缺陷按团队约定交研发 Worker 或已有修复系统；产物为 `test-report`、缺陷与复验记录。
- **合格：** 必验 AC 和影响回归通过；阻断缺陷关闭；非阻断风险经有权人接受；H5 绑定测试版本和证据。研发自测通过不替代独立验收。
- **能力注入：** 测试管理、设备/浏览器/接口执行、Mock、日志及证据存储【工具/执行环境】；用例设计、回归选择与判定方法【Skill】。

### 2.6 合版与发布

```mermaid
flowchart TD
    A[QA 通过的候选版本] --> B[核对目标分支 依赖 在途修改与 QA 证据]
    B --> C[必要时深入评估基础库消费影响]
    C --> H6{H6 授权人批准当前合入差异}
    H6 -->|退回| B
    H6 -->|批准| D[合入并构建 固定产物]
    D --> E[比较验收版本 补验证合版新增差异]
    E -->|验证失败| R[回开发与测试]
    E -->|通过| F[准备发布清单 观察阈值和回退版本]
    F --> H7{H7 发布人确认并执行正式发布}
    H7 -->|退回| F
    H7 -->|执行| G[回读平台实际发布结果]
    G -->|不确定或失败| X[人工判断续作或止损 先回读再重试]
    G -->|成功| O[实际发布版本与回执]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class H6,H7,X human;
```

- **负责：** 发布 Worker 准备与核验，人工承担合入批准与正式发布；产物为 `release-manifest`、批准记录、产物与发布回执。
- **合格：** QA、代码、构建产物可追溯；合版差异完成必要评审验证；回退方案具备；平台确认发布成功。创建发布单不是上线成功。
- **能力注入：** 分支合入、CI 构建、测试部署、发布状态查询、正式发布、回退【工具】；合版/追版方法与发布检查【Skill】。生产执行权限与普通构建权限分开。

### 2.7 上线观察与归档

```mermaid
flowchart LR
    A[实际发布版本] --> B[业务冒烟 与基线指标对比]
    B --> C{约定观察窗口达标}
    C -->|数据缺失| X[blocked 补数据或人工决定延长观察]
    X --> B
    C -->|异常| H[人工决定回退 修复或暂停放量]
    H --> R[执行批准的处置 并重新验证]
    R --> B
    C -->|达标| D[归档交付与残留事项]
    D --> E[完成 更新知识候选]
    classDef human fill:#fff0d2,stroke:#c77c00;
    class X,H human;
```

- **负责：** 分析 Worker；产物为 `observation-report`、`delivery-summary`、知识更新候选。
- **合格：** 对已发布版本完成冒烟；在约定窗口内达到阈值；残留事项有负责人和处理路径。正常结果可按已确认标准自动归档，异常必须转人工决策。
- **能力注入：** 发布事实、日志/指标/体验查询、业务冒烟、归档【工具】；对照分析与异常归因【Skill】。知识候选经审核后成为正式知识。

## 3. Worker 岗位设计

| Worker | 主责节点 | 交付边界 |
|---|---|---|
| 协调 | 1，跨阶段跟进 | 组织澄清和交接，不代替业务方作取舍 |
| 研发 | 2、3，缺陷修复 | 实现与自测，不签署自己的独立验收 |
| 评审 | 2 的方案审查、4 | 独立评估，不以文档措辞替代代码证据 |
| 测试 | 5 | 基于确认的 AC 独立执行并记录 |
| 发布 | 6 | 准备、核验与受控执行，不自行代替批准人 |
| 分析 | 7 | 观察、诊断与复验，不仅凭时间相关认定因果 |

岗位是可复用配置；实例按任务创建。角色决定职责，能力决定能做什么，权限决定允许做什么。总控负责状态推进，Worker 返回阶段结果；现有大工作流 Skill 接入时需要适配，不能让多个总控重复推进同一任务。

## 4. 能力注入：Skill、工具和环境各管什么

| 层 | 内容 | 替换方式 |
|---|---|---|
| Workflow | 七节点、输入输出、状态转移、人工 Gate | 版本化流程定义 |
| Worker/Role | 职责、所需能力、执行范围 | 岗位配置 |
| Skill/Method | 怎么分析、选择、判断和交付 | 方法提供方注册，经过行为评测后切换 |
| Tool | 真正读取或修改外部系统 | CLI/MCP/API/SDK 适配器，经过契约测试后切换 |
| Knowledge | 领域事实、规则、来源和有效版本 | 按业务域维护、核验和更新 |
| Runtime | Agent 引擎、工作区、网络、设备、凭据 | 执行环境配置与就绪探测 |

工具不承担业务放行决策；Skill 也不能凭说明创造工具权限。MCP 是一种工具接入协议，不是业务能力本身。

**装配发生在三个位置：**

1. 项目初始化：团队填写“能力是否需要、提供方、Owner、验证状态”，注册 Skill 与工具实现。
2. 阶段派发前：按技术栈、环境和任务范围解析能力，检查 Schema、权限、网络、依赖和健康状态，只注入当前岗位必要能力。
3. Worker 执行时：按需加载方法和知识，通过工具网关调用已选实现；参数校验、写操作批准和结果回读由运行时执行。

```mermaid
flowchart LR
    F[流程节点需要逻辑能力] --> R[能力注册表与绑定配置]
    R --> P[就绪探测和权限检查]
    P -->|具备| W[向 Worker 注入方法 工具和环境]
    P -->|缺失| X[输出具体缺口 等待负责人补齐]
    W --> A[Skill 方法加工具适配器]
    A --> O[统一结果与证据 契约校验]
    O --> G[阶段门禁]
```

### 4.1 待团队确认的能力清单

这里固定业务接口，不固定本地 Skill 名称。现有资产仅是候选实现，确认后写入环境绑定配置。

| 能力 ID | 类型 | 首次需要 | 你需要确认或补充 |
|---|---|---|---|
| `document.read` / `requirement.read` | 工具 | 1 | 文档、工单来源与读取权限 |
| `method.requirement` | Skill | 1 | 澄清方法与 AC 模板 |
| `source.search` / `api.contract.read` | 工具 | 2 | 检索范围、版本与接口定义来源 |
| `method.design` / `method.develop` | Skill | 2、3 | 技术栈规范与开发方法 |
| `workspace.prepare` / `code.edit` / `command.run` | 工具/环境 | 3 | Agent 引擎、隔离目录、依赖与执行权限 |
| `build.run` / `test.deploy` | 工具 | 3 | 构建平台、产物格式及测试环境 |
| `repo.diff` / `source.references` / `owner.resolve` | 工具 | 4 | 完整变更、消费链与 Owner 来源 |
| `method.review` / `method.impact` | Skill | 4 | 正确性、兼容性和影响评估标准 |
| `test.execute` / `test.mock` / `evidence.store` | 工具/环境 | 3、5 | 各端执行器、测试数据及取证 |
| `method.test` / `defect.track` | Skill / 工具 | 5 | 用例方法、缺陷分派与复验机制 |
| `repo.merge` / `release.prepare` / `release.status` | 工具 | 6 | 合版、追版、发布平台及回读 |
| `release.execute` / `release.rollback` | 工具 | 6、7 | 人工发布交接或批准后调用方式 |
| `metrics.query` / `logs.query` / `method.observe` | 工具 / Skill | 7 | 指标口径、数据来源与判定方法 |
| `approval.request` / `approval.record` | 平台服务 | 所有人工 Gate | 批准人、版本、结果与恢复入口 |

已有的需求、AJX 开发、基础库评审、设备测试、FT/NCI、AEM 等资产可以分别注册到上述接口。本地存在不代表云端就绪；例如 AJX 执行器不能替代微信小程序执行器。自定义 MCP 市场部署暂不作为前提，可经获授权的执行节点接入现有 CLI 或 MCP 客户端。

### 4.2 当前可替换配置

实际配置入口是仓库外 YAML，由 AGENT_WORKFLOW_CONFIG 指定；完整格式见 external-environment.md。方法通过 methods 加载，工具通过 bindings 指向已注册 Provider，不能把方法名混入工具绑定。

```yaml
adapter: ./environment.mjs
methods:
  - { id: method.review, version: '1', file: ./skills/review.md }
  - { id: method.impact, version: '1', file: ./skills/impact.md }
stageOverrides:
  04-review:
    methods: [method.review, method.impact]
    tools: [repo.diff, source.search]
bindings:
  repo.diff: { id: your-diff-provider, version: '1' }
  source.search: { id: your-search-provider, version: '1' }
```

环境模块负责注册这些 Provider、Agent、授权及其他必需方法。该片段仅展示评审覆盖项，并非完整七阶段启动配置。实际 StageResult 字段以 worker-runtime/contracts/stage-result.schema.json 为准；工具输出由各自契约定义，不统一强制 coverage 等业务字段。

新任务可切换绑定；旧任务固定提供方、方法和 Worker 摘要。当前没有自动中途迁移能力，需保留旧环境或显式新建迁移任务。知识版本闭环仍是后续目标。

## 5. 当前目录与边界

```text
apps/                         CLI、API、钉钉渠道接口
packages/
  core/                       定义、注册及摘要
  runtime/                    状态机、审批与唯一工具执行入口
  orchestrator/               通用装配
  worker-runtime/             阶段、契约及证据检查
  storage/                    Run 存储
  artifact-store/             内容寻址产物存储
  adapters/                   Agent、工具及后端桥接接口
flow-packs/delivery/
  workflows/ workers/         七阶段、岗位与人工关口
  methods/ knowledge/         默认方法与知识预留
  contracts/ policies/ config/ 业务契约和配置
templates/ evals/ tests/ docs/ deploy/
```

完整架构见 architecture.md。业务源码和私有配置可放仓库外；当前使用本地文件存储，不是已部署的数据库或微服务系统。Flow 后端桥接仍是接口预留，不表示已有平台可直接替换 Runtime。

## 6. 统一状态与验收纪律

- 实际 Run 状态：`pending / running / waiting / blocked / completed / rejected / cancelled`；StageResult 为 `passed / failed / blocked`。阶段日志另有 waiting_human、not_applicable 等投影状态，不与 Run 状态混用。
- Worker 返回“完成”不直接推动流程：先验证产物、证据、版本与人工 Gate，再推进。
- 必需能力缺失只阻塞当前必要节点；无证据不判通过；不适用须有理由。后续节点缺工具不妨碍先做需求澄清。
- 已实现节点成功重访次数和单次 Agent 轮次/超时限制；统一等待时间、费用及同 visit 阻塞重试预算尚未实现，属于后续目标。不能把它们描述成已有保证。
- 测试输入固定需求与风险，研发提供实现和自测材料；独立测试自行执行。验收标准不可为迁就实现而自动放宽。
- 批准绑定动作、对象、版本与环境；恢复时重新核验适用性。流程级 Gate 与单次敏感工具授权分别记录，满足要求的已有授权不重复请求。

## 7. 行业项目与内部实践借鉴

本轮已实际搜索 ATA 并读取三篇正文，同时搜索、读取 GitHub 官方仓库。内部案例是作者报告的落地结果；开源框架证明的是组件能力，不代表可直接覆盖本团队生产全链路。

| 来源 | 已看到的实践 | 本项目借鉴 | 边界 |
|---|---|---|---|
| [ATA：Agent Tools 团队的 AI Native 实践](https://ata.atatech.org/articles/11020828053?utm_source=open&utm_medium=hsf&utm_campaign=_OPEN_AONE) | PD/RD/QA 分工，Workflow/Role/Skill/工具资产化；披露 1,149 张登记数字员工参与的工作项 | 阶段契约、独立 QA、反馈回原任务，学习循环独立于业务交付 | 参与量不等于自动完成量；文中仍保留合入与发布审批 |
| [ATA：推灵整体设计与落地](https://ata.atatech.org/articles/12020840089?utm_source=open&utm_medium=hsf&utm_campaign=_OPEN_AONE) | Skill 管方法、Flow 管阶段、Control Plane 管长任务；有需求到预发制品的案例链 | 产物驱动交接、版本绑定、恢复与业务终态分开 | 预发部署证据不等于生产验收；其知识日批控制面不代表全部 Flow 已统一 |
| [ATA：7×24 云端数字分身实践](https://ata.atatech.org/articles/11020772452?utm_source=open&utm_medium=hsf&utm_campaign=_OPEN_AONE) | 区分运行环境、岗位身份、事件入口与任务接续 | 进程存活与任务成功分开，恢复与人工接管同步设计 | 特定运行载体不是岗位能力的必要条件 |
| [GitHub Spec Kit](https://github.com/github/spec-kit/blob/main/docs/reference/agentic-sdd.md) | 规格、澄清、计划、任务、分析与实施分阶段 | 节点 1–3 的规格产物和一致性检查 | 不替代内部测试、发布平台和团队批准制度 |
| [LangGraph](https://github.com/langchain-ai/langgraph) | 长运行状态、持久执行、人工介入 | 暂停/恢复、状态转移与子流程机制 | 是编排基础设施，不是完整研发岗位产品 |
| [OpenHands Software Agent SDK](https://github.com/OpenHands/software-agent-sdk) | Agent、工具、会话与工作区；可在本地或临时环境执行 | Worker 执行器、工具装配及隔离工作区 | 执行器仍需对接团队门禁、工具权限和交付平台 |

**选型建议：** 业务流程与能力契约由本项目掌握；既有 QoderWake/AgentForce 或其他平台只作为运行后端候选。先做状态持久化、人工等待恢复、工具装配及权限传递的验证；若已有平台满足要求就复用，否则再评估 LangGraph 等组件。首版不为引入框架而迁移所有现有 Skill。

## 8. 分期实施与首版验收

1. **流程与契约：** 固定七节点、人工 Gate、产物 Schema 和能力清单；由能力 Owner 确认提供方与缺口。
2. **执行与闭环：** 通过 CLI/API 跑真实任务；接入需求、开发、评审、测试、发布、观察能力。正式发布先由人执行，系统回读结果。
3. **稳定性验证：** 验证退回修复、中断恢复、重复事件、版本变更使批准失效、工具替换、能力缺失和发布超时回读。
4. **钉钉入口：** 最后接入私聊/群聊接单、任务续接、进度查询、人工确认与结果通知；复用同一 taskId、Gate 和状态接口。

首版合格：真实需求完成七节点且证据可追溯；必须人工节点不能绕过；中断后不重做已确认的外部写操作；更换一个工具实现后流程和 Worker 无需改写，契约与行为回归通过；缺工具、缺环境或缺批准时能准确停在对应节点。
