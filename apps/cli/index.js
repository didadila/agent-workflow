import { readFile } from 'node:fs/promises';
import { bootstrap } from './bootstrap.js';

const args = process.argv.slice(2);
const adapterIndex = args.indexOf('--adapter');
const adapter = adapterIndex >= 0 ? args.splice(adapterIndex, 2)[1] : undefined;
const taskIndex=args.indexOf('--task');
const taskId=taskIndex>=0?args.splice(taskIndex,2)[1]:undefined;
const [command = 'help', id, requestId, actor] = args;
if (command === 'help') {
  console.log(`Delivery CLI
  delivery readiness [--adapter /absolute/adapter.js]
  delivery start /absolute/input.json [--adapter /absolute/adapter.js]
  delivery inspect RUN_ID | resume RUN_ID
  delivery resume RUN_ID FEEDBACK_JSON
  delivery approve RUN_ID APPROVAL_ID ACTOR
  delivery reject RUN_ID APPROVAL_ID ACTOR
  delivery list
  delivery handoff RUN_ID
  delivery resolve-handoff RUN_ID DECISION_JSON ACTOR
  delivery annotate RUN_ID NOTE_JSON ACTOR
  delivery artifact RUN_ID ARTIFACT_ID
  delivery logs RUN_ID
  start supports --task TEAM_TASK_ID to group related runs.
Default: production mode, no providers, no engine, no permissions.
Adapter module exports configure() -> { providers, bindings, engines, authorize, store? }.
Approval actor is only an identifier; injected authorize must establish its authenticity.`);
} else {
  try {
    const service = await bootstrap(adapter);
    let result;
    if (command === 'readiness') result = service.readiness();
    else if (command === 'start') result = await service.start(JSON.parse(await readFile(id, 'utf8')),taskId?{task:{id:taskId}}:{});
    else if (command === 'inspect') result = await service.snapshot(id);
    else if (command === 'resume') result = await service.runtime.resume(id, requestId ? { feedback: JSON.parse(await readFile(requestId, 'utf8')) } : {});
    else if (command === 'list') result = await service.runtime.list();
    else if(command==='handoff')result=(await service.runtime.get(id)).handoff??null;
    else if(command==='resolve-handoff')result=await service.runtime.resolveHandoff(id,{...JSON.parse(await readFile(requestId,'utf8')),actor});
    else if(command==='annotate')result=await service.runtime.annotate(id,{...JSON.parse(await readFile(requestId,'utf8')),actor});
    else if(command==='artifact'){
      await service.runtime.get(id);result=await service.artifacts.get(requestId);
      if(result.runId!==id)throw Error('Artifact does not belong to this run');
    }
    else if (command === 'logs') { await service.rebuildLogs(id); result = { runId: id, projected: true }; }
    else if (['approve', 'reject'].includes(command)) result = await service.runtime.decide(id, { approvalId: requestId,
      decision: command, actor });
    else throw new Error(`Unknown command ${command}`);
    console.log(JSON.stringify(result, null, 2));
    if (result?.status === 'waiting') console.error(`需要人工介入：${result.approval.role} / ${result.approval.nodeId}\n确认对象：${result.approval.subjectHash}\n请审核阶段产物后 approve/reject ${result.id} ${result.approval.id}`);
    if (result?.status === 'blocked') console.error(`任务阻塞，需要处理：${result.cursor} / ${result.error?.code}: ${result.error?.message}`);
    if(result?.handoff?.status==='open')console.error(`转交 ${result.handoff.owner}：${result.handoff.question}\n交接ID：${result.handoff.id}；请审阅证据、已尝试动作及续作计划。`);
    if (result?.status === 'blocked') process.exitCode = 2;
  } catch (error) { console.error(JSON.stringify({ code: error.code ?? 'CLI_ERROR', message: error.message })); process.exitCode = 1; }
}
