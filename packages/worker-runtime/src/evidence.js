import { FrameworkError } from '@agent-workflow/core';

function pointer(root, path) {
  if (!path.startsWith('/')) throw new Error('A non-root JSON pointer is required');
  if (/~(?:[^01]|$)/.test(path)) throw new Error('Invalid JSON pointer escape');
  let value=root;
  for(const part of path.slice(1).split('/').map(p=>p.replace(/~1/g,'/').replace(/~0/g,'~'))){
    if(value===null||typeof value!=='object'||!Object.hasOwn(value,part))throw new Error('Evidence path does not exist');
    value=value[part];
  }
  return value;
}
export function resolveEvidence(ref, {request,records=[]}) {
  try {
    if(typeof ref!=='string')throw new Error('Reference must be a string');
    if(ref.startsWith('request#'))return {value:pointer(request,ref.slice(8)),kind:'request'};
    const match=ref.match(/^call:([a-f0-9]{64})#(\/output(?:\/.*)?)$/);
    if(!match)throw new Error('Use request#/path or call:ID#/output/path');
    const record=records.find(c=>c.id===match[1]&&c.status==='resolved');
    if(!record)throw new Error('Resolved tool receipt not found in this stage visit');
    return {value:pointer(record,match[2]),kind:'call',record};
  }catch(error){throw new FrameworkError('INVALID_EVIDENCE', `${ref}: ${error.message}`);}
}
export function validateEvidence(refs, context) {
  return refs.map(ref=>resolveEvidence(ref,context));
}
export function validateInspectionEvidence(report,rubric,context,attemptPrefix) {
  let ownObservation=false;
  for(const criterion of report.criteria){
    const resolved=validateEvidence(criterion.evidenceRefs,context);
    ownObservation ||= resolved.some(e=>e.kind==='call'&&e.record.key.startsWith(attemptPrefix));
    if(criterion.verdict!=='pass')continue;
    const rule=rubric.criteria.find(c=>c.id===criterion.id);
    for(const name of rule.requiredTools??[]){
      if(!resolved.some(e=>e.kind==='call'&&e.record.name===name&&e.record.key.startsWith(attemptPrefix)))
        throw new FrameworkError('INSPECTION_OBSERVATION_REQUIRED', `${criterion.id} must cite its own ${name} observation`);
    }
  }
  if(report.status==='passed'&&context.requiresObservation&&!ownObservation)
    throw new FrameworkError('INSPECTION_OBSERVATION_REQUIRED','Inspection must cite its own tool observation');
}
