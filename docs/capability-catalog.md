# 能力注册清单

本表是 delivery 流程包的默认逻辑能力名称，不是框架内核的固定能力。flow-packs/delivery/config/bindings/local.yaml 默认空。configure() 注册 providers、bindings、engines、authorize；通过 AGENT_WORKFLOW_CONFIG 或 --adapter 注入。

| 阶段 | 必需能力 |
|---|---|
| 需求 | document.read、requirement.read |
| 方案 | source.search、api.contract.read |
| 开发 | workspace.prepare、code.edit、command.run、build.run、test.deploy、test.execute、evidence.store |
| 评审 | repo.diff、source.search、source.references、owner.resolve |
| 测试 | test.execute、test.mock、evidence.store、defect.track |
| 发布准备 | release.prepare、release.status |
| 合版构建 | repo.merge、build.run、test.execute |
| 正式发布 | release.execute、release.status |
| 观察 | release.status、metrics.query、logs.query、test.execute |
| 回退 | release.rollback、release.status、test.execute |

这些是默认阶段依赖，可在 flow-packs/delivery/workflows/stages 或仓库外 stageOverrides 调整。Skill requires、Harness 列表及独立标准 requiredTools 也参与阶段工具依赖。如果任务输入已直接提供文档、不需要某项查询，应调整依赖和方法，而不是注册假成功工具。

每项 Provider 由使用方实现 execute，声明 id、version、read/write、参数与结果校验；接入时确认维护人、网络、认证、支持平台、数据范围及超时/回读策略。当前没有为这些能力选定任何实际产品。
