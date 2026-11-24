# 扩展与适配器协议

框架只约定对象协议，不固定具体传输、模型或存储。CLI/MCP/HTTP/SDK 均可封装成 Capability.execute。SDK 客户端的创建、凭据、超时和网络策略归应用层。

## 工具实现

1. 声明稳定 id/version 和 effect。
2. 定义输入输出校验器；使用结构化结果，不把工具进程正常退出直接解释成业务成功。
3. 将框架提供的 idempotencyKey 传给支持幂等的外部系统。
4. 返回 JSON 数据或产物引用。大文件放到应用的证据存储中。
5. 外部失败抛出错误；明确失败与超时结果不确定的细分恢复策略由应用提供，框架默认保守暂停。

注册后的逻辑能力绑定可从使用方 JSON/YAML 配置加载。框架不执行配置里的 shell 字符串，也不自动连接未经注册的 URL。

## Skill / Agent 引擎

应用读取 Skill 内容，通过 createMethod 注册。Worker 可以把 context.methods 交给注入的 Agent 引擎，并将引擎工具调用映射到 context.call。工具名称必须在 Worker.requires 中声明。引擎不应绕过 call 直接执行外部副作用，否则框架无法记录、授权或恢复该操作。

纯计算 Worker 不需要模型；同一框架也可用于确定性函数和人与 Agent 混合工作流。

## 存储

```js
const store = {
  async load(runId) { /* Run 或 null */ },
  async save(run, expectedRevision) { /* 原子 CAS，返回 revision 增加 1 的 Run */ },
  async list() { /* Run[] */ }
};
```

初次保存 expectedRevision 为 null，必须保证 id 不存在；其后必须匹配现有 revision。冲突应抛出 REVISION_CONFLICT，不能静默覆盖。持久化必须包含完整运行状态及调用日志。

文件参考适配器只在同一个实例内部串行写入，不提供多实例/多进程文件锁。生产适配器需要数据库原子事务、执行租约与故障恢复方案，不能仅将目录换成共享盘。

## 接入渠道

CLI、Web、钉钉或其他入口均通过 runtime API 交互。渠道负责身份认证、消息去重和访问授权；框架不会将自然语言“通过”自动匹配到任意 Gate。必须携带 runId 和当前 approvalId。
