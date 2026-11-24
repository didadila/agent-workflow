# 仓库外配置与诊断

通过环境变量 AGENT_WORKFLOW_CONFIG 指向仓库外的 YAML。仓库不需要包含私有工具、Skill、凭据或环境模块，也不要求安装 Aone。

```yaml
adapter: ./environment.js
options: {}
auditDirectory: ./logs
bindings:
  document.read: { id: your-reader, version: '1' }
methods:
  - { id: method.requirement, version: '1', file: ./skills/requirement.md }
  # 也可读取 SKILL.md 的 YAML frontmatter；支持 resources、requires、appliesTo。
# 配置 methods 时需列出流程所需的方法；不传则使用项目默认清单。
```

environment.js 的 configure(options) 返回 providers、engines、authorize、approvalRoles、inspector、requireInspection 和可选 store。模块由环境 Owner 显式指定，不自动发现并执行远程代码。审批身份须从可信宿主认证，不可仅相信 CLI 的 actor 字符串。

也可返回 createProject 工厂替换 CLI 默认研发流程包。通用 orchestrator 不再导出 createDelivery；研发入口为 flow-packs/delivery/index.js。原根目录 workflows、workers、methods、knowledge、policies、config 和业务产物契约已移入该包，旧路径需调整。

阶段可配置 methods 数组组合 Skill；Skill requires 会加入工具需求，appliesTo 限定阶段。资源相对 Skill 目录读取，禁止逃逸目录；内容参与摘要，不自动执行脚本。声明依赖不授予权限。

可配置 humanGates 和 collaboration（enabled/recovery/owners/routes），例子见 team-workflow.md。默认研发包启用团队策略，通用内核默认关闭。真实模式作者及独立判据默认要求 assessment；stageOverrides 可按团队流程显式调整策略，不应在失败时临时降低标准。

```sh
AGENT_WORKFLOW_CONFIG=/absolute/environment/config.yaml npm run delivery -- readiness
AGENT_WORKFLOW_CONFIG=/absolute/environment/config.yaml npm run delivery -- start /absolute/input.json
AGENT_WORKFLOW_CONFIG=/absolute/environment/config.yaml npm run delivery -- logs RUN_ID
```

## 日志

每个 run 按所选流程包的阶段定义产生 JSON；默认研发包为七份，摘要示例为一份。日志包含输入、方法/工具绑定版本、产物、调用回执、事件、错误及待处理审批。尚未执行为 pending，流程未包含的阶段为 not_applicable，不能看成成功。events.json 是全局事件表；attention.json 是待人工/阻塞事项。保存运行后投影日志，失败时操作报错；可用 logs 命令重新投影，不应重放外部动作。

CLI 输出中文介入提醒，内含角色、Gate、对象摘要和操作 ID。当前是本地提醒和持久 attention 文件，不是钉钉推送或操作系统通知；钉钉仍未接入。

inbox.json 是当前审批或交接的本地持久投影，ID 可用于消费者去重，不代表已发送通知。stage-candidate 保存失败或通过前的候选；inspection.reported 为模型自报，inspection.completed/rejected 为框架核验结果，不能混作都已通过。

真实 Codex 引擎按 run/node/visit/独立调用保存 prompt、JSONL 事件、stderr 和最终响应。文件权限为仅当前用户，目录不应提交 Git。日志可能包含业务输入与源码；提供方不得将密码/token 作为普通工具输入，应使用宿主凭据引用。

## 独立验收

requireInspection=true 时缺少 inspector 会阻塞。检查器逐项标准来自仓库外 rubric；每条可声明 requiredTools，必须引用本次检查自身的对应工具调用。研发包开发、评审、测试阶段默认至少要求一个独立工具观察。引用必须是 request#/path 或 call:RECEIPT_ID#/output/path；不接受不存在的 history 引用或文件路径。工具内容与业务结论是否相符仍需语义判断。

Provider 可声明 description、inputSchema、outputSchema、revision；未声明 Schema 的旧提供方处于兼容模式。修改闭包配置、远程行为或依赖时需显式更新 revision。旧 run 的旧证据格式不会被自动升级为新标准。
