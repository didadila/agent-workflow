import {test} from 'node:test';
import assert from 'node:assert/strict';
import {resolveEvidence,validateInspectionEvidence} from '../../packages/worker-runtime/src/evidence.js';
const id='a'.repeat(64),record={id,status:'resolved',name:'source.read',key:'inspection:attempt:read',output:{code:'actual source',codeVersion:'head'}};
const context={request:{input:{title:'task'}},records:[record]};
const rubric={criteria:[{id:'R',requiredTools:['source.read']}]};
const report=refs=>({status:'passed',criteria:[{id:'R',verdict:'pass',evidenceRefs:refs}]});
test('evidence resolves actual request values and completed tool receipts',()=>{
 assert.equal(resolveEvidence('request#/input/title',context).value,'task');
 assert.equal(resolveEvidence(`call:${id}#/output/code`,context).value,'actual source');
});
test('invented history, missing paths, unresolved calls and unobserved filenames are rejected',()=>{
 for(const ref of ['history[0].output','request#/input/missing','/tmp/test.json',`call:${'b'.repeat(64)}#/output`,`call:${id}#/output/absent`])
  assert.throws(()=>resolveEvidence(ref,context),{code:'INVALID_EVIDENCE'});
 assert.throws(()=>resolveEvidence(`call:${id}#/output`,{...context,records:[{...record,status:'pending'}]}),{code:'INVALID_EVIDENCE'});
});
test('independent required tools must be cited from the current inspection attempt',()=>{
 validateInspectionEvidence(report([`call:${id}#/output`]),rubric,context,'inspection:attempt:');
 assert.throws(()=>validateInspectionEvidence(report(['request#/input/title']),rubric,context,'inspection:attempt:'),{code:'INSPECTION_OBSERVATION_REQUIRED'});
 assert.throws(()=>validateInspectionEvidence(report([`call:${id}#/output`]),rubric,context,'inspection:new-attempt:'),{code:'INSPECTION_OBSERVATION_REQUIRED'});
});
test('stage policy can forbid passing on author claims alone',()=>{
 assert.throws(()=>validateInspectionEvidence(report(['request#/input/title']),{criteria:[{id:'R'}]},{...context,requiresObservation:true},'inspection:attempt:'),{code:'INSPECTION_OBSERVATION_REQUIRED'});
});
