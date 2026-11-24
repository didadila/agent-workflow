import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateInspection } from '../../packages/orchestrator/src/inspection.js';
const rubric={id:'r',version:'1',prompt:'Check exact requirement',criteria:[{id:'A',allowNotApplicable:false},{id:'B',allowNotApplicable:false}]};
const item=id=>({id,verdict:'pass',evidenceRefs:['file:source'],reason:'Actual assertion verified',finding:'',severity:'none'});
test('all independent criteria must pass with evidence',()=>{assert.equal(validateInspection({status:'passed',criteria:[item('A'),item('B')]},rubric).status,'passed');});
test('missing, duplicated or invented criteria cannot pass',()=>{for(const criteria of [[item('A')],[item('A'),item('A')],[item('A'),item('X')]])assert.throws(()=>validateInspection({status:'passed',criteria},rubric),{code:'INVALID_INSPECTION'});});
test('no evidence, unjustified N/A and false overall pass are rejected',()=>{
 for(const a of [{...item('A'),evidenceRefs:[]},{...item('A'),verdict:'not_applicable'},{...item('A'),verdict:'blocked'}])assert.throws(()=>validateInspection({status:'passed',criteria:[a,item('B')]},rubric),{code:'INVALID_INSPECTION'});
});
test('concrete failed finding is retained rather than averaged into a pass',()=>{const result=validateInspection({status:'failed',criteria:[{...item('A'),verdict:'fail',finding:'Boundary value not handled'},item('B')]},rubric);assert.equal(result.status,'failed');});
