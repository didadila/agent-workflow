import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProject} from '@agent-workflow/orchestrator';
import {createMemoryStore} from '@agent-workflow/storage';
import {createStageValidator} from '@agent-workflow/worker-runtime/validation';
import resultSchema from '@agent-workflow/worker-runtime/result-schema' with {type:'json'};

const flow={id:'summarize',version:'1',start:'summarize',limits:{maxStageVisits:2},nodes:[{id:'summarize',stage:'summary',type:'task',next:'done'},{id:'done',type:'end'}]};
const stage={id:'summary',worker:'writer',methods:['style','domain'],tools:[],artifacts:['summary'],checks:[]};
const methods=[{id:'style',version:'1',instructions:'Write clearly',requires:['document.read']},{id:'domain',version:'1',instructions:'Preserve facts',resources:['guide.md'],resourceContents:{'guide.md':'Fact guide'}}];
const provider=(id,text)=>({id,version:'1',effect:'read',description:'Read source',inputSchema:{type:'object',additionalProperties:false},outputSchema:{type:'object',required:['content'],properties:{content:{type:'string'}},additionalProperties:false},execute:async()=>({content:text})});
const roles=[{id:'writer',version:'1',engine:'default'}];
const engine={id:'test-agent',version:'1',async execute(request,context){
 assert.equal(request.methods.length,2);assert.equal(request.tools[0].name,'document.read');
 const value=await context.call('document.read',{}, {key:'read'});
 const receipt=context.evidence().at(-1);
 return {status:'passed',artifacts:{summary:{content:value.content}},checks:{},evidenceRefs:[`call:${receipt.id}#/output/content`],versionRefs:{},gaps:[],simulated:false};
}};
async function setup(directory,extra={}){return createProject({root:directory,store:createMemoryStore(),flow,stages:[stage],roles,methods,engines:{default:engine},providers:[provider('one','alpha'),provider('two','beta')],bindings:{'document.read':{id:'one',version:'1'}},validate:createStageValidator(resultSchema,{requireEvidence:true}),...extra});}
test('a non-development flow runs with multiple Skills and interchangeable tool implementations',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'generic-flow-'));try{
  const service=await setup(dir);
  const first=await service.start({title:'summary'});assert.equal(first.status,'completed');assert.equal(first.outputs.summarize.artifacts.summary.content,'alpha');
  service.registry.bind('document.read',{id:'two',version:'1'});
  const second=await service.start({title:'summary'});assert.equal(second.status,'completed');assert.equal(second.outputs.summarize.artifacts.summary.content,'beta');
  assert.equal((await service.runtime.get(first.id)).capabilities['document.read'].id,'one');
 }finally{await rm(dir,{recursive:true,force:true});}
});
test('valid independent observations pass while forged history references block the stage',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'generic-inspection-'));try{
  const rubric={id:'check',version:'1',prompt:'Read source independently',criteria:[{id:'FACT',requiredTools:['document.read']}]};
  const inspector={id:'inspector',version:'1',async execute(_request,ctx){await ctx.call('document.read',{}, {key:'independent-read'});const call=ctx.evidence().at(-1);return {status:'passed',criteria:[{id:'FACT',verdict:'pass',evidenceRefs:[`call:${call.id}#/output/content`],reason:'Observed source',finding:'',severity:'none'}]};}};
  const good=await setup(dir,{inspector,requireInspection:true,inspectionRubrics:{summary:rubric}});
  assert.equal((await good.start({title:'summary'})).status,'completed');
  const bad=await setup(dir,{inspector:{...inspector,execute:async()=>({status:'passed',criteria:[{id:'FACT',verdict:'pass',evidenceRefs:['history[0].output'],reason:'Claimed read',finding:'',severity:'none'}]})},requireInspection:true,inspectionRubrics:{summary:rubric}});
  const rejected=await bad.start({title:'summary'});
  assert.equal(rejected.error.code,'INVALID_EVIDENCE');
  assert.ok(rejected.events.some(e=>e.type==='inspection.reported'));
  assert.ok(rejected.events.some(e=>e.type==='inspection.rejected'));
  assert.equal(rejected.events.some(e=>e.type==='inspection.completed'),false);
  const authorOnly=await setup(dir,{inspector:{...inspector,execute:async()=>({status:'passed',criteria:[{id:'FACT',verdict:'pass',evidenceRefs:['request#/result/artifacts/summary/content'],reason:'Author says so',finding:'',severity:'none'}]})},requireInspection:true,inspectionRubrics:{summary:rubric}});
  assert.equal((await authorOnly.start({title:'summary'})).error.code,'INSPECTION_OBSERVATION_REQUIRED');
 }finally{await rm(dir,{recursive:true,force:true});}
});
