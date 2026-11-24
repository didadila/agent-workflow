import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createStageWorker } from '@agent-workflow/worker-runtime';

function worker(inspect) {
  return createStageWorker({node:{id:'a'},stage:{id:'a',tools:[],method:'m',maxVisits:3},role:{id:'r',version:'1'},
    engine:{id:'producer',version:'1',execute:async()=>({status:'passed',artifacts:{a:{value:1}}})},
    mode:'production',project:{},artifactStore:{put:async()=>({id:'ref'})},validate:()=>{},createGateway:()=>({call:async()=>{}}),inspect});
}
const context={runId:'run',visit:0,methods:[],workflow:{},call:async()=>{}};
test('producer claims cannot override independent inspection failure',async()=>{
  const w=worker(async()=>({status:'failed',message:'Missing edge case',evidenceRefs:['evidence']}));
  await assert.rejects(()=>w.execute({input:{},outputs:{}},context),{code:'INDEPENDENT_INSPECTION_FAILED'});
});
test('independent inspection needs evidence, not only a passed label',async()=>{
  await assert.rejects(()=>worker(async()=>({status:'passed',evidenceRefs:[]})).execute({input:{},outputs:{}},context),{code:'INDEPENDENT_INSPECTION_FAILED'});
});
