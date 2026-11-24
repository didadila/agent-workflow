import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createDelivery } from '../../flow-packs/delivery/index.js';
import { createMemoryStore } from '@agent-workflow/storage';
import { root } from '../../apps/cli/bootstrap.js';
import { setupDelivery, approve, untilGate } from '../helper.js';
import { demoAdapter } from '../../examples/delivery/demo-adapter.js';

test('seven-stage delivery stops at all seven mandatory human gates', async () => {
  const service = await setupDelivery();
  let run = await service.start({ title: 'test' });
  const gates = [];
  while (run.status === 'waiting') { gates.push(run.approval.nodeId); run = await approve(service, run); }
  assert.deepEqual(gates, ['H1', 'H2', 'H3', 'H4', 'H5', 'H6', 'H7']);
  assert.equal(run.status, 'completed');
  assert.ok(run.outputs['07-observe'].artifactRefs.length > 0);
  assert.ok(Object.values(run.outputs).every(result => result.simulated));
});

test('unconfigured real project creates a blocked run rather than fake success', async () => {
  const service = await createDelivery({ root, store: createMemoryStore() });
  const run = await service.start({ title: 'real request' });
  assert.equal(run.status, 'blocked');
  assert.equal(run.cursor, '01-requirement');
  assert.equal(run.error.code, 'MISSING_ENGINE');
});

test('missing future publishing capability does not prevent requirements or human H1', async () => {
  const service = await setupDelivery({ exclude: ['release.execute'] });
  const first = await service.start({ title: 'test' });
  assert.equal(first.approval.nodeId, 'H1');
  let run = first;
  while (run.status === 'waiting') run = await approve(service, run);
  assert.equal(run.status, 'blocked');
  assert.equal(run.cursor, 'release-publish');
});

test('review rejection returns to development and does not retain later QA outputs', async () => {
  let failReview = true;
  const service = await setupDelivery({ transform(result, request) {
    if (request.nodeId === '04-review' && failReview) {
      failReview = false;
      return { ...result, status: 'failed', gaps: ['confirmed defect'] };
    }
    return result;
  } });
  let run = await untilGate(service, 'H3');
  run = await approve(service, run);
  assert.equal(run.approval.nodeId, 'H3');
  assert.equal(run.visits['03-develop'], 2);
  assert.equal(run.outputs['05-test'], undefined);
  run = await approve(service, run);
  assert.equal(run.approval.nodeId, 'H4');
});

test('post-release anomaly pauses for incident owner; approved rollback is observed again', async () => {
  let anomaly = true;
  const service = await setupDelivery({ transform(result, request) {
    if (request.nodeId === '07-observe' && anomaly) {
      anomaly = false;
      return { ...result, status: 'failed', gaps: ['metric outside threshold'] };
    }
    return result;
  } });
  let run = await untilGate(service, 'incident');
  assert.equal(run.approval.role, 'incident-owner');
  run = await approve(service, run);
  assert.equal(run.status, 'completed');
  assert.ok(run.outputs['release-rollback']);
  assert.equal(run.visits['07-observe'], 2);
});

test('a run blocked before an engine is configured can resume after injection', async () => {
  const store = createMemoryStore();
  const initial = await createDelivery({ root, store, mode: 'demo' });
  const blocked = await initial.start({ title: 'test' });
  assert.equal(blocked.error.code, 'MISSING_ENGINE');
  assert.deepEqual(blocked.workers, {});
  const configured = await createDelivery({ root, store, mode: 'demo', ...demoAdapter(initial.stages) });
  const resumed = await configured.runtime.resume(blocked.id);
  assert.equal(resumed.approval.nodeId, 'H1');
});

test('repeated automatic repair loops stop at the configured stage budget', async () => {
  const service = await setupDelivery({ transform(result, request) {
    return request.nodeId === '04-review' ? { ...result, status: 'failed', gaps: ['persistent defect'] } : result;
  } });
  let run = await service.start({ title: 'test' });
  for (let index = 0; run.status === 'waiting' && index < 15; index++) run = await approve(service, run);
  assert.equal(run.status, 'blocked');
  assert.equal(run.error.code, 'STAGE_RETRY_LIMIT');
  assert.equal(run.cursor, '03-develop');
});
