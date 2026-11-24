# 本地执行节点

声明支持 Node.js 22+，根目录 npm ci；当前真实运行验证使用 Node 25.2.1，CI 配置了 22/24，但尚无远程执行结果。业务配置推荐放在仓库外，通过 AGENT_WORKFLOW_CONFIG 指定；默认 Run/Artifact 位于 .local，阶段日志及 Agent trace 可按环境配置外置，不应提交 Git。

使用 npm run delivery -- readiness 查看当前缺口；npm run delivery -- start /absolute/input.json 创建真实流程。默认没有执行器、真实工具和授权，任务会在相应阶段 blocked。

通过 --adapter /absolute/adapter.js 注入 configure() 返回的实现。生产环境使用受控 Agent 引擎、工具权限和持久存储；文件参考存储仅支持单进程单实例。Control API 为可嵌入模块，由宿主注入身份认证后 listen 于 127.0.0.1，不默认部署公开服务。
