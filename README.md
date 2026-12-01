# Agent Workflow

面向团队协作的 Agent 工作流框架。它把阶段任务、工具调用、验收证据和人工决策记录在同一个流程中，帮助成员在任务阻塞、返工或交接时接着做。

框架使用 JavaScript ESM。通用内核负责执行和恢复，业务流程由流程包定义。仓库内置七阶段研发交付流程，也提供一个独立的通用任务示例。

## 快速开始

需要 Node.js 22.13 或更新版本。

```sh
npm ci
npm run example
npm run delivery:demo
```

`example` 演示如何使用通用内核，`delivery:demo` 使用模拟适配器运行完整的研发流程。两个示例都可以在没有外部服务凭据的环境中运行。

```sh
npm run check
npm test
npm run eval:check
```

这些命令分别检查项目、运行自动化测试、校验评测场景定义。

## 能力

- **流程执行与恢复**。定义阶段、角色、产物、返工路径和审批关口。保留运行检查点，支持有界重试和人工反馈后续作。
- **工具权限与版本**。由宿主装配 Agent、Skill 和工具提供方。工具经过统一入口校验权限、参数和输出，运行绑定到选定的工具版本。
- **验收与证据**。按阶段配置结构检查、独立验收和人工审批。可引用任务输入或工具回执，保留失败候选、检查结论与后续校准。
- **团队交接**。按阻塞类型路由责任人，记录影响、证据、已尝试动作和恢复方式，并生成本地待办。

研发流程依次覆盖需求、设计、开发、评审、测试、发布和观察。每阶段可配置验收标准，人工审批按流程策略启用。

## Bug 修复试点

Go 库存服务使用 PostgreSQL 与 Redis。试点包含三张可重复注入的 Bug 工单，Coder 提出候选补丁，QA 独立执行修前复现与修后回归。通过后进入人工评审，可从本机监控页查看进度和下载补丁。

```sh
npm run repair:prepare
npm run repair:serve
# 另一个终端
npm run repair -- seed
```

查看[启动与部署说明](docs/bug-repair.md)。

## 接入自己的流程

通用项目可通过 `@agent-workflow/orchestrator` 的 `createProject` 装配流程定义、角色、方法、工具、引擎和存储。研发类项目可直接使用 `flow-packs/delivery/index.js` 导出的 `createDelivery`。

使用 CLI 时，可以通过 `AGENT_WORKFLOW_CONFIG` 指向仓库外的 YAML，再检查工具、执行器和授权是否就绪。

```sh
AGENT_WORKFLOW_CONFIG=/absolute/path/to/config.yaml npm run delivery -- readiness
```

外部 Skill、环境配置和凭据可由宿主独立管理。配置格式见[外部环境配置](docs/external-environment.md)。

## 仓库结构

| 路径 | 用途 |
| --- | --- |
| [packages/](packages/) | 内核、编排、Worker、存储与适配器 |
| [flow-packs/delivery/](flow-packs/delivery/) | 七阶段研发流程的角色、产物契约与策略 |
| [apps/](apps/) | CLI、Control API 和钉钉渠道接口 |
| [examples/](examples/) | 通用流程、研发模拟和集成示例 |
| [docs/](docs/) | 架构、运行语义与接入文档 |
| [tests/](tests/) 和 [evals/](evals/) | 自动化测试和模型评测场景定义 |

## 当前状态

目前支持单机运行和文件持久化。完整研发流程已通过模拟运行，本机 Codex 可运行[只读摘要示例](examples/summary/index.js)。团队身份认证、钉钉消息投递、真实发布与观察、分布式执行仍待接入。

进一步了解[系统架构](docs/architecture.md)、[运行语义](docs/runtime.md)、[团队协作](docs/team-workflow.md)、[证据与验收](docs/evidence-and-calibration.md)和[模块验证状态](docs/implementation-status.md)。
