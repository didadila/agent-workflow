import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createProject} from '@agent-workflow/orchestrator';
import {createMemoryStore} from '@agent-workflow/storage';
test('failed candidates, handoff packet and local inbox survive for team diagnosis',async()=>{
 const dir=await mkdtemp(join(tmpdir(),'team-audit-'));try{
  const service=await createProject({root:dir,store:createMemoryStore(),flow:{id:'team',version:'1',start:'work',limits:{maxStageVisits:2},nodes:[{id:'work',type:'task',stage:'review',next:'done'},{id:'done',type:'end'}]},
   stages:[{id:'review',worker:'writer',method:'m',tools:[],checks:[],artifacts:['report'],assessmentPolicy:{required:true}}],
   roles:[{id:'writer',version:'1',engine:'default'}],methods:[{id:'m',version:'1',instructions:'Check evidence'}],
   engines:{default:{id:'writer',version:'1',execute:async()=>({status:'passed',artifacts:{report:{claim:'all good'}},checks:{},gaps:[],versionRefs:{},evidenceRefs:['request#/input/title'],simulated:false})}},
   validate:()=>{},collaboration:{enabled:true,recovery:{maxAutomaticRetries:0,maxAttemptsPerVisit:2,retryCodes:[]}}});
  const run=await service.start({title:'Review with missing facts'},{task:{id:'TEAM-5',owner:'owner'}});
  assert.equal(run.error.code,'INVALID_ASSESSMENT');assert.ok(run.error.details.candidateRef.id);
  const candidate=await service.artifacts.get(run.error.details.candidateRef.id);
  assert.equal(candidate.candidate.artifacts.report.claim,'all good');
  const path=join(dir,'.local/audit',run.id);
  const log=JSON.parse(await readFile(join(path,'review.json')));
  assert.equal(log.task.id,'TEAM-5');assert.ok(log.events.some(e=>e.type==='stage.candidate'));assert.equal(log.handoff.id,run.handoff.id);
  const inbox=JSON.parse(await readFile(join(path,'inbox.json')));assert.equal(inbox.items[0].id,run.handoff.id);
  assert.ok(run.events.find(e=>e.type==='handoff.opened').handoff.question);
 }finally{await rm(dir,{recursive:true,force:true});}
});
