# 当前实现状态

本表对应 docs/architecture.md。完成状态区分实现、程序测试和真实环境验证。

| 模块 | 代码实现 | 验证状态 |
| --- | --- | --- |
| core/runtime | 通用定义、状态推进、检查点、审批、受控工具调用 | 单元/集成测试；真实本地任务运行 |
| orchestrator | 接收显式流程定义，装配阶段、方法、引擎和验收 | 非研发摘要流程及研发流程测试 |
| worker-runtime | 组合 Skill、Harness、Schema、证据解析、独立验收 | 结构/引用/独立观察测试；真实摘要验收 |
| flow-packs/delivery | 七阶段、六岗位、业务契约、版本关系、H1–H7 | 七阶段模拟通过；旧小任务前五阶段真实运行，新证据门禁尚未重新跑完研发五阶段 |
| runtime/capabilities 与 runtime/tools | 注册/绑定/就绪、Schema、授权、只读、调用记账 | 替换工具、摘要锁定、错误契约及权限测试 |
| Skill 加载 | 仓库外指令、文本资源、requires/appliesTo、组合 | 资源加载/边界、组合及摘要测试；不是任意 Skill 脚本的自动执行系统 |
| Codex 适配器 | 真实子进程、多轮工具协议、原始 Trace、结构化判断契约 | v3 摘要任务 242a8fc7-ba92-4643-8177-adac52dd49d1 completed；作者与检查器 assessment 和独立回执均已核验 |
| 通用 Agent/工具 transport 接口 | 由宿主传入实现函数 | 对象接口及测试，不等于所有厂商 SDK 已接通 |
| Run/Artifact/Audit | 文件状态、内容寻址产物、按阶段投影日志 | 存储/完整性测试及真实本机写入；单进程 |
| CLI | readiness/start/inspect/resume/approve/reject/list/logs | 命令可运行；reconcile/cancel 目前主要通过 Runtime API |
| Control API | 可嵌入任务/确认 HTTP 接口 | API 行为测试；远程身份、租户隔离及部署未完成 |
| 钉钉 | decode/dispatch/send 渠道接口 | 无真实连接、消息通知及审批回调 |
| 发布、回退、观察提供方 | 流程及逻辑接口有定义 | 未接真实平台，不计为生产交付完成 |
| knowledge | 研发包内配置预留 | 未实现知识检索/更新闭环 |
| flow-backends | 对象方法存在性检查的桥接接口 | 未接入通用装配以替换执行内核，未实测平台后端 |
| evals | 3 条模型评测场景定义及格式检查 | 未执行完整模型评测 |
| CI | Node 22/24 配置 | 首轮远端 Node 22 和 24 检查通过 |

旧 capability-registry、tool-gateway 包已并入 runtime；artifact-store 只负责存取和完整性；原根目录业务配置移入 flow-packs/delivery。templates/ 是研发交付参考，不是通用框架强制契约。根 contracts/ 中 Provider/event Schema 为参考文件，并未全部挂载到每次调用的 AJV 检查。

新增团队协作基线：task 关联、有界安全恢复、错误码及配置路由、结构化交接、授权反馈续作、候选证据保存、严格 assessment、校准批注和本地 inbox，均有代码及集成测试。maxAttemptsPerVisit 与节点重访限制分开，普通 resume 不绕过尝试上限；工具 read 语义仍依赖可信 Provider 声明。

整套数字员工产品未完成：钉钉、真实发布/观察、远程认证、分布式租约、消息认领升级、时间/费用预算和完整业务评测仍未交付。

历史小任务 completed 不代表其旧证据已通过新门禁；新版的真实证明来自非研发摘要任务 1530ef50-a342-4ad0-a534-2760b5cfa9ff。马拉松仍暂停。

Bug 修复试点包含本机监控、持久化队列和 Go 库存示例。运行与边界见 [Bug 修复工作流与监控](bug-repair.md)。
