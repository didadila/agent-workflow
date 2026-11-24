import {test} from 'node:test';
import assert from 'node:assert/strict';
import {createRuntime} from '@agent-workflow/runtime';
import {createRegistry,createWorkflow,createWorker,FrameworkError} from '@agent-workflow/core';
import {createMemoryStore} from '@agent-workflow/storage';
function setup({execute,provider,authorize=async()=>true,policy={}}={}){
 const store=createMemoryStore(),registry=createRegistry();
 if(provider)registry.register({id:'provider',version:'1',...provider}).bind('operation',{id:'provider',version:'1'});
 const workflow=createWorkflow({id:'team',version:'1',start:'work',nodes:[{id:'work',type:'task',worker:'worker',next:'gate'},
  {id:'gate',type:'approval',role:'owner',next:'done'},{id:'done',type:'end'}]});
 const worker=createWorker({id:'worker',version:'1',requires:provider?['operation']:[],execute});
 const make=()=>createRuntime({workflows:[workflow],workers:[worker],registry,store,authorize,collaboration:{enabled:true,owners:{framework:'maintainer'},recovery:{maxAutomaticRetries:1,maxAttemptsPerVisit:2,retryCodes:['INVALID_STAGE_RESULT','TEMPORARY_UNAVAILABLE'],...policy}}});
 const runtime=make();return {runtime,make,store,start:()=>runtime.start({workflowId:'team',version:'1',input:{title:'Team task'},task:{id:'TEAM-42',teamId:'team'}})};
}
test('safe bounded recovery preserves task identity and still stops at planned approval',async()=>{
 let tries=0;const {start}=setup({execute:async(_input,ctx)=>{tries++;if(tries===1)throw new FrameworkError('INVALID_STAGE_RESULT','Fix result');return {status:'passed',attempt:ctx.attempt};}});
 const run=await start();assert.equal(run.status,'waiting');assert.equal(tries,2);assert.equal(run.task.id,'TEAM-42');
 assert.equal(run.workflowSnapshot.nodes.find(n=>n.id==='gate').type,'approval');
 assert.equal(run.events.filter(e=>e.type==='recovery.scheduled').length,1);assert.equal(run.events.some(e=>e.type==='approval.decided'),false);
});
test('budget exhaustion produces a structured handoff, cannot be bypassed by resume, and authorized feedback revalidates',async()=>{
 let fixed=false,tries=0;const h=setup({execute:async(_input,ctx)=>{tries++;if(!fixed)throw new FrameworkError('INVALID_STAGE_RESULT','Concrete format failure');assert.equal(ctx.feedback.details.correctionFeedback.fix,'applied');return {status:'passed'};},authorize:async r=>r.actor==='maintainer'});
 let run=await h.start();assert.equal(run.status,'blocked');assert.equal(tries,2);assert.equal(run.handoff.owner,'maintainer');
 assert.ok(run.handoff.evidence.error);assert.ok(run.handoff.attempted.length);assert.ok(run.handoff.resumePlan);
 run=await h.make().resume(run.id);assert.equal(tries,2);assert.equal(run.error.code,'ATTEMPT_LIMIT');
 const id=run.handoff.id;
 await assert.rejects(()=>h.runtime.resolveHandoff(run.id,{handoffId:id,actor:'forged',decision:'retry',reason:'retry'}),{code:'NOT_AUTHORIZED'});
 fixed=true;run=await h.runtime.resolveHandoff(run.id,{handoffId:id,actor:'maintainer',decision:'retry',reason:'Fixed adapter',feedback:{fix:'applied'}});
 assert.equal(run.status,'waiting');assert.equal(run.approval.nodeId,'gate');assert.equal(tries,3);
 await assert.rejects(()=>h.runtime.resolveHandoff(run.id,{handoffId:id,actor:'maintainer',decision:'retry',reason:'old'}),{code:'STALE_HANDOFF'});
});
test('uncertain writes never auto-retry and require reconciliation before handoff resolution',async()=>{
 let effects=0;const h=setup({provider:{effect:'write',execute:async()=>{effects++;throw new FrameworkError('TEMPORARY_UNAVAILABLE','Lost response');}},
 execute:async(_input,ctx)=>ctx.call('operation',{}, {key:'stable-write'})});
 let run=await h.start();assert.equal(effects,1);assert.equal(run.handoff.category,'uncertain_effect');
 await assert.rejects(()=>h.runtime.resolveHandoff(run.id,{handoffId:run.handoff.id,actor:'operator',decision:'verify_result',reason:'guess'}),{code:'UNCERTAIN_EFFECT'});
 await h.runtime.reconcile(run.id,{callId:run.calls[0].id,actor:'operator',output:{externalId:'confirmed'}});
 run=await h.runtime.resolveHandoff(run.id,{handoffId:run.handoff.id,actor:'operator',decision:'verify_result',reason:'Read back actual external result'});
 assert.equal(effects,1);assert.equal(run.status,'waiting');assert.deepEqual(run.outputs.work,{externalId:'confirmed'});
});
test('read-only transient failure can recover with a fresh attempt and retains failed receipt',async()=>{
 let calls=0;const h=setup({provider:{effect:'read',execute:async()=>{calls++;if(calls===1)throw new FrameworkError('TEMPORARY_UNAVAILABLE','Temporary read failure');return {value:42};}},execute:async(_input,ctx)=>ctx.call('operation',{}, {key:'read'})});
 const run=await h.start();assert.equal(run.status,'waiting');assert.equal(calls,2);
 assert.deepEqual(run.calls.map(c=>c.status),['failed','resolved']);assert.notEqual(run.calls[0].id,run.calls[1].id);
});
test('calibration annotations preserve original results, waiting approval and its subject',async()=>{
 const h=setup({execute:async()=>({status:'passed',proof:'original'})});const run=await h.start();
 const noted=await h.runtime.annotate(run.id,{actor:'reviewer',nodeId:'work',criterionId:'C-1',ruleVersion:'1',kind:'missed_issue',observation:'Missing malformed input case',references:['review-case-1']});
 assert.deepEqual(noted.outputs,run.outputs);assert.deepEqual(noted.approval,run.approval);assert.equal(noted.status,'waiting');
 assert.equal(noted.events.at(-1).type,'review.annotated');
});
