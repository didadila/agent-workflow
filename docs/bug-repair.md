# Bug 修复工作流与监控

工作流接收已知 Go Inventory 示例工单。QA 在真实 PostgreSQL 和 Redis 上复现目标断言，Coder 使用 Codex 提出候选修改，QA 独立执行目标场景与回归。通过后进入待人工评审，可在监控页下载补丁。

## 启动

需要 Node.js 22.13+、Docker 与 Compose、`patch`、`diff`、已登录的 Codex CLI。工作流任务从宿主启动，Go 测试在隔离的 Docker 容器内执行。宿主路径需可供 Docker 挂载。

```sh
npm ci
npm run repair:prepare
npm run repair:check-fixtures
npm run repair:serve
```

打开 [本地监控](http://127.0.0.1:4173)。另一个终端提交工单。

```sh
npm run repair -- seed
npm run repair -- list
npm run repair -- inspect JOB_ID
npm run repair -- patch JOB_ID > .local/candidate.patch
```

重复执行 `seed` 会使用原来的三张工单。要单独开启新一轮，运行 `npm run repair -- submit CASE_ID`。用 `retry JOB_ID REASON` 处理已排除的阻塞，用 `cancel JOB_ID` 取消排队或执行中的任务。监控页每 2.5 秒刷新，展示阶段、责任人、命令回执和检查点。

### 请求入口

受信任的本机工单转发器可以向 `POST /api/jobs` 发送 `{"caseId":"missing-item","submission":"source:stable-event-id"}`。认证使用 `Authorization: Bearer …`，令牌位于状态目录的 `operator-token`。同一提交 ID 的重投会返回原任务。同一案例已有活动任务时，新的提交返回 409。看板及补丁下载供本机操作员使用。

试点的工单源是 CLI 或这一本地入口。状态和责任人保存在监控服务及框架 inbox。接入真实工单平台时需另装事件转发与外部更新适配器。

### 模型限流时交接

Coder 默认使用 Codex CLI。若模型返回 429 并要求长时间等待，当前任务会保留检查点并释放执行槽。模型额度恢复后可用 CLI 重试。

可信操作员也可用 `REPAIR_CODER_DRAFTS` 配置本机草稿目录，在其中写入 `RUN_ID.json` 后重试。草稿必须绑定详情中修前 QA 的 `proof.version`。候选仍经过相同的隔离执行、版本核对和 QA 门禁，监控时间线记录草稿接收事件。将草稿目录放在 `.local/` 或仓库之外。

```json
{
  "baseline": "修前 QA 回执的版本",
  "summary": "根据源码与复现结果说明根因",
  "edits": [{ "file": "main.go", "before": "基线中唯一匹配的原文", "after": "替换内容" }]
}
```

## Go 副本与三张工单

示例需求是按 ID 注册、更新和读取库存数量。PostgreSQL 是数据源，Redis 缓存读结果，更新后失效。拉起健康服务可以直接验证 HTTP 请求。

```sh
docker compose -f examples/go-inventory/compose.yaml up -d --build inventory
curl -i http://127.0.0.1:8080/health
curl -i -X PUT http://127.0.0.1:8080/items/demo -H 'Content-Type: application/json' -d '{"quantity":7}'
curl -i http://127.0.0.1:8080/items/demo
```

| 工单 | 目标 QA 断言 |
| --- | --- |
| `missing-item` | 查询不存在的库存应返回 404。 |
| `stale-cache` | 预热缓存后把数量由 2 更新为 5，下一次查询应返回 5。 |
| `missing-insert` | PUT 新商品后，直接查询 PostgreSQL 应看到新行和正确数量。 |

[Go 源码](../examples/go-inventory/) 保留健康服务和可信测试。三张 [故障补丁](../examples/go-inventory/defects/) 分别注入到独立基线。Coder 可以提交对 `main.go` 和 `inventory.go` 的精确文本替换。QA 要求基线命中指定断言，候选修复后实际通过 4 项回归。第一版候选未通过时会回到 Coder 一次，第二次失败则阻塞并记录下一责任人。待评审补丁应用于对应的故障基线。

## 角色与运行边界

- [Coder Skill](../flow-packs/bug-repair/skills/coder/SKILL.md) 约定诊断、最小修复、候选身份和交付证据。Coder 使用已登录的 Codex CLI。
- [QA Skill](../flow-packs/bug-repair/skills/qa/SKILL.md) 约定可信验证原则，由程序实施。QA 测试容器只读挂载源码与测试，使用专用内部网络访问本例数据库和 Redis。
- [共用任务 Skill](../flow-packs/bug-repair/skills/bug-repair.md) 定义库存语义和流程边界。人工评审发生在补丁交付之后。

队列使用 SQLite，运行状态和回执沿用文件 Store。服务持有单实例锁，恢复时核对已有 Run 与候选清单，先清理自身上次遗留的 QA 容器，再从持久状态推进。任务有整次执行预算，命令和 Codex 子进程还有自己的超时。默认状态目录为 `.local/repair-monitor`。工作区、模型记录、令牌、数据库和运行产物都应留在这个目录或仓库之外。

超时、未复现、QA 失败都会留下明确的阻塞记录。当前试点在单机运行，支持本机查看和运维。公开访问、多租户、跨主机高可用和外部工单回写需要独立接入。

可选环境变量包括 `REPAIR_STATE_DIR`、`REPAIR_PORT`、`REPAIR_BUDGET_MS` 和 `REPAIR_CODER_EXECUTABLE`。用 `REPAIR_CONFIG` 指向可信的本机 JSON，可覆盖角色版本、Skill 文件和责任人。Skill 路径相对于配置文件。

```json
{
  "roles": {
    "coder": { "version": "1" },
    "qa": { "version": "1" }
  },
  "owners": {
    "engineering": "Coder",
    "triage": "QA",
    "environment": "环境维护",
    "reviewer": "人工评审"
  }
}
```

长期运行可在持续在线的 Linux 主机上使用 [systemd 模板](../deploy/repair-monitor.service.example)。服务账号需要访问 Docker、Node、Codex CLI 和它自己的 Codex 登录。以该账号完成依赖安装和 `repair:prepare` 后，再配置常驻服务及开机启动。停机升级前处理在途任务，避免新配置覆盖旧任务绑定的流程、Skill 或测试镜像。

## 参考

设计参考本地 `ai-agent-handbook` 的 Agent 循环、评估、失败模式、运行时恢复以及 Go 服务边界与数据一致性章节。执行记录与模型对话分别存储，退出码与目标测试事件一起验证，复现与候选回归分别记录证据。
