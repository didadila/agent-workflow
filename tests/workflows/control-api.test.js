import { test } from 'node:test';
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createControlServer } from '../../apps/control-api/index.js';
import { setupDelivery } from '../helper.js';

test('control API requires authentication and ignores a body-supplied approval actor', async () => {
  const service = await setupDelivery({ authorize: async request => request.actor === 'trusted' });
  const server = createControlServer({ service, authenticate: request => request.headers.authorization === 'test-session' ? 'trusted' : null });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    assert.equal((await fetch(`${base}/runs`)).status, 401);
    const headers = { authorization: 'test-session', 'content-type': 'application/json' };
    const initial = await fetch(`${base}/runs`, { method: 'POST', headers, body: '{"title":"test"}' }).then(response => response.json());
    assert.equal(initial.approval.nodeId, 'H1');
    const result = await fetch(`${base}/runs/${initial.id}/decide`, { method: 'POST', headers,
      body: JSON.stringify({ approvalId: initial.approval.id, decision: 'approve', actor: 'forged' }) }).then(response => response.json());
    assert.equal(result.approval.nodeId, 'H2');
    assert.equal(result.events.find(event => event.type === 'approval.decided').actor, 'trusted');
  } finally { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); }
});
test('team API exposes failure evidence and records authenticated handoff decisions and calibration',async()=>{
 const service=await setupDelivery({transform:result=>({...result,evidenceRefs:[]}),authorize:async request=>request.actor==='trusted'});
 const server=createControlServer({service,authenticate:request=>request.headers.authorization==='team-session'?'trusted':null});
 server.listen(0,'127.0.0.1');await once(server,'listening');
 const base=`http://127.0.0.1:${server.address().port}`,headers={authorization:'team-session','content-type':'application/json'};
 try{
  const run=await fetch(`${base}/tasks`,{method:'POST',headers,body:JSON.stringify({input:{title:'team'},task:{id:'TEAM-API'}})}).then(r=>r.json());
  assert.equal(run.task.id,'TEAM-API');assert.equal(run.status,'blocked');
  const handoff=await fetch(`${base}/runs/${run.id}/handoff`,{headers}).then(r=>r.json());assert.equal(handoff.id,run.handoff.id);
  const artifact=await fetch(`${base}/runs/${run.id}/artifacts/${run.error.details.candidateRef.id}`,{headers}).then(r=>r.json());assert.equal(artifact.type,'stage-candidate');
  const note=await fetch(`${base}/runs/${run.id}/annotate`,{method:'POST',headers,body:JSON.stringify({actor:'forged',nodeId:'01-requirement',criterionId:'REQ-1',ruleVersion:'1',kind:'insufficient_evidence',observation:'No source evidence supplied'})}).then(r=>r.json());
  assert.equal(note.events.at(-1).actor,'trusted');assert.equal(note.status,'blocked');
  const closed=await fetch(`${base}/runs/${run.id}/resolve-handoff`,{method:'POST',headers,body:JSON.stringify({handoffId:handoff.id,actor:'forged',decision:'cancel',reason:'Keep failure for diagnosis'})}).then(r=>r.json());
  assert.equal(closed.status,'cancelled');assert.equal(closed.handoff.actor,'trusted');
 }finally{server.closeAllConnections();await new Promise(resolve=>server.close(resolve));}
});
