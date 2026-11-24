import {createHash,randomUUID} from 'node:crypto';
import {assert,assertJSON} from '@agent-workflow/core';
export const subjectHash=run=>createHash('sha256').update(JSON.stringify({workflow:run.workflow,cursor:run.cursor,input:run.input,outputs:run.outputs,
  error:run.error,calls:run.calls.map(c=>({id:c.id,status:c.status,binding:c.binding}))})).digest('hex');
export function normalizeCollaboration(config={}) {
  assert(config.enabled===undefined||typeof config.enabled==='boolean','Collaboration enabled must be boolean');
  assert(config.owners===undefined||(config.owners&&typeof config.owners==='object'&&!Array.isArray(config.owners)&&Object.values(config.owners).every(x=>typeof x==='string'&&x.trim())),'Owners must map to non-empty identities or roles');
  const recovery={maxAutomaticRetries:0,maxAttemptsPerVisit:3,retryCodes:[],...config.recovery};
  assert(Number.isInteger(recovery.maxAutomaticRetries)&&recovery.maxAutomaticRetries>=0,'Invalid automatic retry budget');
  assert(Number.isInteger(recovery.maxAttemptsPerVisit)&&recovery.maxAttemptsPerVisit>0,'Invalid per-visit attempt budget');
  assert(Array.isArray(recovery.retryCodes)&&recovery.retryCodes.every(c=>typeof c==='string'),'Invalid retry codes');
  const routes=config.routes??{};
  for(const value of Object.values(routes))assert(value&&typeof value.category==='string'&&typeof value.owner==='string'&&typeof value.question==='string'&&Array.isArray(value.options)&&value.options.length&&value.options.every(x=>['retry','provide_information','verify_result','cancel'].includes(x)),'Invalid handoff route');
  return assertJSON({enabled:config.enabled??false,recovery,owners:config.owners??{},routes});
}
export function classifyBlock(run) {
  const code=run.error?.code==='ATTEMPT_LIMIT'?run.error.details?.previousError?.code:run.error?.code;
  if(run.calls.some(c=>c.status==='pending'))return {category:'uncertain_effect',owner:'operator',question:'请回读外部调用结果并 reconcile，确认事实后再恢复。',options:['verify_result','cancel']};
  if(Object.hasOwn(run.collaboration.routes??{},code))return structuredClone(run.collaboration.routes[code]);
  if(['MISSING_ENGINE','MISSING_CAPABILITY','NOT_AUTHORIZED','TEMPORARY_UNAVAILABLE','TOOL_UNAVAILABLE','ETIMEDOUT','ECONNRESET','EAI_AGAIN'].includes(code))return {category:'environment_support',owner:'environment',question:'请核查所列能力、环境、服务或授权；无需业务方猜测技术原因。',options:['retry','provide_information','cancel']};
  if(['STAGE_BLOCKED','REQUIREMENT_CONFLICT'].includes(code))return {category:'clarification',owner:'product',question:'请根据缺口提供明确事实或业务取舍。',options:['provide_information','cancel']};
  if(['STAGE_FAILED','HARNESS_FAILED','INDEPENDENT_INSPECTION_FAILED'].includes(code))return {category:'execution_rescue',owner:'engineering',question:'请审阅失败证据，提供修订方向或授权新一轮尝试；不能直接改成通过。',options:['retry','provide_information','cancel']};
  return {category:'framework_support',owner:'framework',question:'请定位协议、实现或证据问题，给出修正反馈后重新执行原验收。',options:['retry','provide_information','cancel']};
}
export function createHandoff(run,classification) {
  const recent=run.events.filter(e=>e.nodeId===run.cursor&&['attempt.started','run.blocked','recovery.scheduled'].includes(e.type));
  const pending=run.calls.filter(c=>c.status==='pending');
  return {id:randomUUID(),status:'open',taskId:run.task.id,runId:run.id,nodeId:run.cursor,visit:run.visits[run.cursor]??0,
    category:classification.category,owner:Object.hasOwn(run.collaboration.owners,classification.owner)?run.collaboration.owners[classification.owner]:classification.owner,
    question:classification.question,options:classification.options,recommendation:pending.length?'verify_result':classification.options.includes('provide_information')?'provide_information':classification.options[0],
    whyHuman:pending.length?'外部结果未确定，自动重放可能造成重复副作用。':'自动处理预算或安全条件不再满足，需要有责任人的处置。',
    impact:{blockedNode:run.cursor,nextAction:'原阶段复验通过后才推进，不代替验收或审批。'},
    evidence:{error:run.error,calls:run.calls.filter(c=>c.nodeId===run.cursor).map(c=>({id:c.id,status:c.status,key:c.key})),events:recent.map(e=>e.id)},
    attempted:recent.map(e=>({id:e.id,type:e.type,time:e.time,attempt:e.attempt??null})),
    budget:{attempts:run.attempts?.[`${run.cursor}:${run.visits[run.cursor]??0}`]??0,limit:run.collaboration.recovery.maxAttemptsPerVisit+(run.attemptAllowances?.[`${run.cursor}:${run.visits[run.cursor]??0}`]??0)},
    subjectHash:subjectHash(run),createdAt:new Date().toISOString(),resumePlan:'处理反馈并重新执行当前阶段；pending 调用必须先 reconcile。'};
}
