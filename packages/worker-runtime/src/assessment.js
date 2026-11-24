import {FrameworkError} from '@agent-workflow/core';
export const assessmentContract={scope:['实际检查范围'],observations:[{fact:'观察事实',evidenceRefs:['request#/path 或 call:ID#/output/path']}],
  rationale:'规则与事实如何支撑结论的判断摘要，不要求内部思维链',counterexamples:[{scenario:'反例',status:'passed|failed|not_run',reason:'结果说明',evidenceRefs:['实际引用']}],
  counterexampleReason:'没有反例时说明原因，不把未运行记为通过',limitations:['未覆盖或未知'],nextActions:[{owner:'责任人',action:'下一动作'}]};
export function validateAssessment(value,{verdict}={}){
  const fail=message=>{throw new FrameworkError('INVALID_ASSESSMENT',message);};
  const text=x=>typeof x==='string'&&x.trim().length>0;
  const list=x=>Array.isArray(x)&&x.every(text);
  if(!value||!list(value.scope)||!value.scope.length||!text(value.rationale)||!list(value.limitations)||!Array.isArray(value.nextActions))fail('Scope, rationale, limitations and next actions required');
  if(!Array.isArray(value.observations)||!value.observations.length)fail('Concrete observations required even when passed');
  for(const item of value.observations)if(!text(item.fact)||!list(item.evidenceRefs)||!item.evidenceRefs.length)fail('Each fact requires actual evidence');
  if(!Array.isArray(value.counterexamples))fail('Counterexamples must be listed');
  if(!value.counterexamples.length&&!text(value.counterexampleReason))fail('Explain omitted counterexamples');
  for(const item of value.counterexamples){
    if(!text(item.scenario)||!text(item.reason)||!['passed','failed','not_run'].includes(item.status)||!list(item.evidenceRefs))fail('Invalid counterexample');
    if(item.status!=='not_run'&&!item.evidenceRefs.length)fail('Executed counterexamples require evidence');
    if(['pass','passed'].includes(verdict)&&item.status==='failed')fail('A passed assessment cannot contain a failed counterexample');
  }
  for(const item of value.nextActions)if(!text(item.owner)||!text(item.action))fail('Next actions require owner and concrete action');
  return [...value.observations.flatMap(x=>x.evidenceRefs),...value.counterexamples.flatMap(x=>x.evidenceRefs)];
}
