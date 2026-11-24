import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProject} from '@agent-workflow/orchestrator';
import {createMemoryStore} from '@agent-workflow/storage';
test('automatic recovery receives rejected candidate and still must produce a complete factual assessment',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'candidate-recovery-'));let tries=0;
 try{
  const service=await createProject({root:dir,store:createMemoryStore(),flow:{id:'review',version:'1',start:'work',limits:{maxStageVisits:2},nodes:[{id:'work',type:'task',stage:'review',next:'done'},{id:'done',type:'end'}]},
   stages:[{id:'review',worker:'writer',method:'m',tools:[],checks:[],artifacts:['report'],assessmentPolicy:{required:true}}],roles:[{id:'writer',version:'1',engine:'default'}],methods:[{id:'m',version:'1',instructions:'Check input'}],validate:()=>{},
   collaboration:{enabled:true,recovery:{maxAutomaticRetries:1,maxAttemptsPerVisit:2,retryCodes:['INVALID_ASSESSMENT']}},
   engines:{default:{id:'writer',version:'1',execute:async request=>{
    tries++;const result={status:'passed',artifacts:{report:{claim:'candidate'}},checks:{},gaps:[],versionRefs:{},evidenceRefs:['request#/input/title'],simulated:false};
    if(tries===1)return result;
    assert.equal(request.previousCandidate.rejected,true);assert.equal(request.previousCandidate.candidate.artifacts.report.claim,'candidate');
    return {...result,assessment:{scope:['Input title'],observations:[{fact:'Title is present',evidenceRefs:['request#/input/title']}],rationale:'Actual supplied title satisfies input requirement',counterexamples:[],counterexampleReason:'No runtime behavior claimed',limitations:['Only presence checked'],nextActions:[]}};
   }}}});
  const run=await service.start({title:'Task'});
  assert.equal(run.status,'completed');assert.equal(tries,2);assert.equal(run.handoff,null);
  assert.equal(run.events.filter(e=>e.type==='stage.candidate').length,2);assert.ok(run.events.some(e=>e.type==='stage.rejected'));
 }finally{await rm(dir,{recursive:true,force:true});}
});
