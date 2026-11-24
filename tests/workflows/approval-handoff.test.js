import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createWorkflow,createWorker,createRegistry} from '@agent-workflow/core';
import {createRuntime} from '@agent-workflow/runtime';
import {createMemoryStore} from '@agent-workflow/storage';
test('next stage receives immutable approval receipts rather than inferring from old artifact labels',async()=>{
 const flow=createWorkflow({id:'approval-handoff',version:'1',start:'H1',nodes:[{id:'H1',type:'approval',role:'owner',next:'task'},{id:'task',type:'task',worker:'worker',next:'done'},{id:'done',type:'end'}]});
 const worker=createWorker({id:'worker',version:'1',execute:async(_,context)=>({approvals:context.approvals})});
 const runtime=createRuntime({workflows:[flow],workers:[worker],registry:createRegistry(),store:createMemoryStore(),authorize:async()=>true});
 const pending=await runtime.start({workflowId:flow.id,version:'1'});
 const result=await runtime.decide(pending.id,{approvalId:pending.approval.id,actor:'human',decision:'approve',comment:'Scope confirmed'});
 const receipt=result.outputs.task.approvals[0];
 assert.equal(receipt.nodeId,'H1');assert.equal(receipt.actor,'human');assert.equal(receipt.subjectHash,pending.approval.subjectHash);
 assert.equal(receipt.decision,'approve');assert.equal(receipt.comment,'Scope confirmed');
});
test('blocked-stage correction is logged and passed to worker without approving gates',async()=>{
 let first=true;
 const flow=createWorkflow({id:'feedback',version:'1',start:'task',nodes:[{id:'task',type:'task',worker:'worker',next:'H1'},{id:'H1',type:'approval',role:'owner',next:'done'},{id:'done',type:'end'}]});
 const worker=createWorker({id:'worker',version:'1',execute:async(_,context)=>{if(first){first=false;throw Error('Revise the candidate');}return {feedback:context.feedback};}});
 const runtime=createRuntime({workflows:[flow],workers:[worker],registry:createRegistry(),store:createMemoryStore()});
 const blocked=await runtime.start({workflowId:flow.id,version:'1'});
 const waiting=await runtime.resume(blocked.id,{feedback:{finding:'Concrete correction'}});
 assert.equal(waiting.status,'waiting');assert.equal(waiting.approval.nodeId,'H1');
 assert.equal(waiting.outputs.task.feedback.details.correctionFeedback.finding,'Concrete correction');
 assert.ok(waiting.events.some(event=>event.type==='run.blocked'&&event.error.message==='Revise the candidate'));
 assert.ok(waiting.events.some(event=>event.type==='feedback.added'));
 assert.equal(waiting.events.some(event=>event.type==='approval.decided'),false);
 await assert.rejects(()=>runtime.resume(waiting.id,{feedback:'Cannot bypass gate'}),{code:'FEEDBACK_NOT_APPLICABLE'});
});
