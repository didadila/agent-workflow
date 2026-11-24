# Worker 行为评估

evals.json 是项目级 Agent 行为场景，不是 skill-creator 的 Skill 评测文件。由注入的真实 Agent 引擎执行 prompt，逐条保留证据和评分。npm run eval:check 只校验场景配置，不能宣称实际 Agent 行为已通过。

自动化 tests 验证流程与门禁；examples/delivery 只验证模拟流程。真实模型质量、业务判断及真实构建发布必须单独评估。
