import {test} from 'node:test';
import assert from 'node:assert/strict';
import {validateAssessment} from '@agent-workflow/worker-runtime/assessment';
const valid=()=>({scope:['Actual changed function'],observations:[{fact:'Non-string throws TypeError',evidenceRefs:['request#/input']}],rationale:'Observed exception matches required rejection rule',counterexamples:[],counterexampleReason:'No additional runtime available; not claimed tested',limitations:['Other runtimes unverified'],nextActions:[{owner:'qa',action:'Run boundary cases'}]});
test('structured assessment requires facts, scope, rationale and explicit counterexample gaps',()=>{
 assert.deepEqual(validateAssessment(valid()),['request#/input']);
 for(const value of [{rationale:'All good'},{...valid(),observations:[]},{...valid(),counterexampleReason:''},{...valid(),nextActions:[{action:'test'}]}])
  assert.throws(()=>validateAssessment(value),{code:'INVALID_ASSESSMENT'});
});
test('executed counterexamples require real references and unexecuted cases stay explicit',()=>{
 const value=valid();value.counterexamples=[{scenario:'Symbol input',status:'passed',reason:'expected rejection',evidenceRefs:[]}];
 assert.throws(()=>validateAssessment(value),{code:'INVALID_ASSESSMENT'});
 value.counterexamples[0].status='not_run';validateAssessment(value);
 value.counterexamples[0]={...value.counterexamples[0],status:'failed',evidenceRefs:['request#/input']};
 assert.throws(()=>validateAssessment(value,{verdict:'pass'}),{code:'INVALID_ASSESSMENT'});
});
