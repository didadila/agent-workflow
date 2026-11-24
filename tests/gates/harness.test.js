import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createStageWorker} from '@agent-workflow/worker-runtime';
test('actual nonzero harness result overrides a producer passed claim',async()=>{
 const worker=createStageWorker({node:{id:'dev'},stage:{id:'dev',tools:['actual.test'],method:'m',maxVisits:3,harness:['actual.test']},role:{version:'1'},
 engine:{id:'e',version:'1',execute:async()=>({status:'passed',versionRefs:{code:'a'}})},mode:'production',project:{},artifactStore:{},validate:()=>{},
 createGateway:()=>({call:async()=>({exitCode:1,evidenceRef:'actual-output'})})});
 await assert.rejects(()=>worker.execute({input:{},outputs:{}},{visit:0,methods:[],workflow:{}}),{code:'HARNESS_FAILED'});
});
test('corrected code versions receive distinct harness journal keys',async()=>{
 const keys=[];let code='a';
 const worker=createStageWorker({node:{id:'dev'},stage:{id:'dev',tools:['actual.test'],method:'m',maxVisits:3,harness:['actual.test']},role:{version:'1'},
 engine:{id:'e',version:'1',execute:async()=>({status:'passed',versionRefs:{code},artifacts:{},evidenceRefs:[]})},mode:'production',project:{},artifactStore:{},validate:()=>{},
 createGateway:()=>({call:async(_name,_input,options)=>{keys.push(options.key);return {exitCode:0,evidenceRef:'actual-output',codeVersion:code};}})});
 const context={visit:0,methods:[],workflow:{}};
 await worker.execute({input:{},outputs:{}},context);
 code='b';await worker.execute({input:{},outputs:{}},context);
 await worker.execute({input:{},outputs:{}},context);
 assert.notEqual(keys[0],keys[1]);assert.equal(keys[1],keys[2]);
});
test('independent inspector receives actual harness proof rather than producer assertions',async()=>{
 const proof={exitCode:0,evidenceRef:'actual-command-log',codeVersion:'a',cwd:'/task'};let candidate;
 const worker=createStageWorker({node:{id:'dev'},stage:{id:'dev',tools:['actual.test'],method:'m',maxVisits:3,harness:['actual.test']},role:{version:'1'},
 engine:{id:'e',version:'1',execute:async()=>({status:'passed',versionRefs:{code:'a'},artifacts:{},evidenceRefs:[]})},mode:'production',project:{},artifactStore:{},validate:()=>{},
 createGateway:()=>({call:async()=>proof}),inspect:async value=>{candidate=value;return {status:'passed',evidenceRefs:['independent-log']};}});
 await worker.execute({input:{},outputs:{}},{visit:0,methods:[],workflow:{}});
 assert.deepEqual(candidate.harnessResults,[{capability:'actual.test',...proof}]);
});
