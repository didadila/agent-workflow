import { test } from 'node:test';
import assert from 'node:assert/strict';
import { setupDelivery, approve, untilGate } from '../helper.js';

test('stage evidence is required even if every boolean check claims passed', async () => {
  const service = await setupDelivery({ transform: result => ({ ...result, evidenceRefs: [] }) });
  const run = await service.start({ title: 'test' });
  assert.equal(run.error.code, 'MISSING_EVIDENCE');
  assert.equal(run.approval, null);
});

test('production rejects simulated evidence before human approval', async () => {
  const service = await setupDelivery({ mode: 'production' });
  const run = await service.start({ title: 'test' });
  assert.equal(run.error.code, 'SIMULATED_EVIDENCE');
});

test('review cannot approve evidence for a different code version', async () => {
  const service = await setupDelivery({ transform(result, request) {
    return request.nodeId === '04-review' ? { ...result, versionRefs: { code: 'unrelated-sha' } } : result;
  } });
  const run = await approve(service, await untilGate(service, 'H3'));
  assert.equal(run.status, 'blocked');
  assert.equal(run.error.code, 'VERSION_MISMATCH');
});

test('artifact schema rejects incomplete or extra business deliverables', async () => {
  const service = await setupDelivery({ transform: result => ({ ...result, artifacts: {} }) });
  const run = await service.start({ title: 'test' });
  assert.equal(run.error.code, 'INVALID_ARTIFACT');
});

test('human confirmation cannot be bypassed by a worker or an unauthorized actor', async () => {
  const service = await setupDelivery({ authorize: async () => false });
  const run = await service.start({ title: 'test' });
  await assert.rejects(() => approve(service, run), { code: 'NOT_AUTHORIZED' });
  assert.equal((await service.runtime.get(run.id)).status, 'waiting');
});

test('QA rejection re-executes tests and generates fresh gate requests', async () => {
  const service = await setupDelivery();
  const h5 = await untilGate(service, 'H5');
  const testVersion = h5.outputs['05-test'];
  const returned = await service.runtime.decide(h5.id, { approvalId: h5.approval.id, actor: 'test-actor', decision: 'reject' });
  assert.notEqual(returned.approval.id, h5.approval.id);
  assert.equal(returned.approval.nodeId, 'H5');
  assert.notDeepEqual(returned.outputs['05-test'].artifactRefs, testVersion.artifactRefs);
  await assert.rejects(() => service.runtime.decide(h5.id, { approvalId: h5.approval.id, actor: 'test-actor', decision: 'approve' }), { code: 'STALE_APPROVAL' });
});
