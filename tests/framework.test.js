import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createWorkflow, createWorker, createRegistry, createCapability, createMethod, assertJSON } from '@agent-workflow/core';
import { createRuntime } from '@agent-workflow/runtime';
import { createMemoryStore } from '@agent-workflow/storage';
import { createFileStore } from '@agent-workflow/storage/file';

const spec = () => createWorkflow({ id: 'sample', version: '1', start: 'work', nodes: [
  { id: 'work', type: 'task', worker: 'worker', next: 'gate' },
  { id: 'gate', type: 'approval', role: 'owner', next: 'end', reject: 'work' },
  { id: 'end', type: 'end' }
] });
function setup({ effect = 'read', execute = async input => ({ value: input }), authorize = async () => true,
  workerExecute, store = createMemoryStore(), workflow = spec(), onEvent } = {}) {
  const registry = createRegistry().register(createCapability({ id: 'provider', version: '1', effect, execute }))
    .bind('operation', { id: 'provider', version: '1' });
  const worker = createWorker({ id: 'worker', version: '1', requires: ['operation'],
    execute: workerExecute ?? (async ({ input }, context) => context.call('operation', input, { key: 'once' })) });
  const make = () => createRuntime({ workflows: [workflow], workers: [worker], registry, store, authorize, onEvent });
  return { registry, store, make, runtime: make() };
}
const start = runtime => runtime.start({ workflowId: 'sample', version: '1', input: 'hello' });
const decision = run => ({ approvalId: run.approval.id, decision: 'approve', actor: 'alice' });

test('executes injected capability, checkpoints and waits for explicit approval', async () => {
  const { runtime } = setup();
  const run = await start(runtime);
  assert.equal(run.status, 'waiting');
  assert.deepEqual(run.outputs.work, { value: 'hello' });
  assert.equal((await runtime.resume(run.id)).status, 'waiting');
  const complete = await runtime.decide(run.id, decision(run));
  assert.equal(complete.status, 'completed');
  assert.ok(complete.events.some(event => event.type === 'approval.decided' && event.actor === 'alice'));
  await assert.rejects(() => runtime.decide(run.id, decision(run)), { code: 'STALE_APPROVAL' });
});

test('reject route creates new visit and fresh approval, invalidating old request', async () => {
  let count = 0;
  const { runtime } = setup({ execute: async () => ++count });
  const first = await start(runtime);
  const second = await runtime.decide(first.id, { ...decision(first), decision: 'reject' });
  assert.equal(count, 2);
  assert.notEqual(first.approval.id, second.approval.id);
  await assert.rejects(() => runtime.decide(first.id, decision(first)), { code: 'STALE_APPROVAL' });
});

test('missing capability fails preflight without calling a worker', async () => {
  const runtime = createRuntime({ workflows: [spec()], workers: [createWorker({ id: 'worker', version: '1',
    requires: ['missing'], execute: async () => null })], registry: createRegistry(), store: createMemoryStore() });
  await assert.rejects(() => start(runtime), { code: 'MISSING_CAPABILITY' });
  assert.deepEqual(await runtime.list(), []);
});

test('binding updates apply to new runs; existing run uses pinned implementation', async () => {
  const { runtime, registry } = setup({ execute: async () => 'old' });
  const old = await start(runtime);
  registry.register({ id: 'replacement', version: '2', effect: 'read', execute: async () => 'new' })
    .bind('operation', { id: 'replacement', version: '2' });
  const retried = await runtime.decide(old.id, { ...decision(old), decision: 'reject' });
  assert.equal(retried.outputs.work, 'old');
  assert.equal((await start(runtime)).outputs.work, 'new');
});

test('writes and human decisions are denied without authorization', async () => {
  let calls = 0;
  // Example test policies must not become a permissive framework default.
  const base = setup({ effect: 'write', execute: async () => ++calls });
  const worker = createWorker({ id: 'worker', version: '1', requires: ['operation'],
    execute: async ({ input }, ctx) => ctx.call('operation', input, { key: 'once' }) });
  const secure = createRuntime({ workflows: [spec()], workers: [worker], registry: base.registry, store: base.store });
  const blocked = await start(secure);
  assert.equal(blocked.error.code, 'NOT_AUTHORIZED');
  assert.equal(calls, 0);
  const read = setup({ authorize: async () => false });
  const waiting = await start(read.runtime);
  await assert.rejects(() => read.runtime.decide(waiting.id, decision(waiting)), { code: 'NOT_AUTHORIZED' });
  assert.equal((await read.runtime.get(waiting.id)).status, 'waiting');
});

test('uncertain write is never automatically repeated; explicit reconciliation resumes it', async () => {
  let calls = 0;
  const { runtime } = setup({ effect: 'write', execute: async () => { calls++; throw new Error('Connection lost after submit'); } });
  const run = await start(runtime);
  assert.equal(run.status, 'blocked');
  const pending = run.calls[0];
  assert.equal(pending.status, 'pending');
  assert.equal((await runtime.resume(run.id)).error.code, 'UNCERTAIN_EFFECT');
  assert.equal(calls, 1);
  await runtime.reconcile(run.id, { callId: pending.id, actor: 'operator', output: { externalId: 'confirmed' } });
  const continued = await runtime.resume(run.id);
  assert.equal(calls, 1);
  assert.equal(continued.status, 'waiting');
  assert.deepEqual(continued.outputs.work, { externalId: 'confirmed' });
});

test('worker retry reuses resolved call rather than performing its side effect twice', async () => {
  let externalCalls = 0;
  let attempts = 0;
  const { runtime } = setup({ effect: 'write', execute: async () => ++externalCalls,
    workerExecute: async ({ input }, ctx) => {
      const result = await ctx.call('operation', input, { key: 'stable' });
      if (++attempts === 1) throw new Error('Worker interrupted after completed tool call');
      return result;
    } });
  const blocked = await start(runtime);
  assert.equal(blocked.status, 'blocked');
  assert.equal((await runtime.resume(blocked.id)).status, 'waiting');
  assert.equal(externalCalls, 1);
});

test('changed input with the same call key cannot reuse stale evidence', async () => {
  let attempt = 0;
  const { runtime } = setup({ workerExecute: async (_, ctx) => {
    await ctx.call('operation', ++attempt, { key: 'same' });
    throw new Error('Retry');
  } });
  const run = await start(runtime);
  assert.equal((await runtime.resume(run.id)).error.code, 'CALL_MISMATCH');
});

test('file store resumes approval after runtime recreation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'agent-workflow-'));
  try {
    const first = setup({ store: createFileStore(directory) });
    const waiting = await start(first.runtime);
    const second = setup({ store: createFileStore(directory) });
    assert.equal((await second.runtime.get(waiting.id)).status, 'waiting');
    assert.equal((await second.runtime.decide(waiting.id, decision(waiting))).status, 'completed');
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('storage uses compare-and-swap to reject stale updates', async () => {
  const store = createMemoryStore();
  const saved = await store.save({ id: 'a' }, null);
  await store.save(saved, saved.revision);
  await assert.rejects(() => store.save(saved, saved.revision), { code: 'REVISION_CONFLICT' });
});

test('workflow topology and JSON checkpoint values are validated', () => {
  assert.throws(() => createWorkflow({ id: 'bad', version: '1', start: 'a', nodes: [
    { id: 'a', type: 'task', worker: 'x', next: 'missing' }, { id: 'end', type: 'end' }
  ] }), /Unknown next node/);
  for (const value of [undefined, NaN, new Date(), { callback() {} }]) assert.throws(() => assertJSON(value));
});

test('observer failures do not turn a completed operation into a failed task', async () => {
  const { runtime } = setup({ onEvent: async () => { throw new Error('Observer offline'); } });
  assert.equal((await start(runtime)).status, 'waiting');
});

test('workflow definition changes invalidate recovery even with the same version', async () => {
  const { runtime, registry, store } = setup();
  const waiting = await start(runtime);
  const modified = createWorkflow({ id: 'sample', version: '1', start: 'end', nodes: [{ id: 'end', type: 'end' }] });
  const changed = createRuntime({ workflows: [modified], workers: [], registry, store, authorize: async () => true });
  await assert.rejects(() => changed.decide(waiting.id, decision(waiting)), { code: 'WORKFLOW_MISMATCH' });
});

test('cancelled runs cannot be resumed or approved', async () => {
  const { runtime } = setup();
  const run = await start(runtime);
  assert.equal((await runtime.cancel(run.id, { actor: 'alice' })).status, 'cancelled');
  assert.equal((await runtime.resume(run.id)).status, 'cancelled');
  await assert.rejects(() => runtime.decide(run.id, decision(run)), { code: 'STALE_APPROVAL' });
});

test('a swallowed tool error cannot turn an uncertain external action into node success', async () => {
  const { runtime } = setup({ effect: 'write', execute: async () => { throw new Error('Unknown result'); },
    workerExecute: async (_, ctx) => {
      try { await ctx.call('operation', null, { key: 'external' }); } catch {}
      return { claimed: 'done' };
    } });
  const run = await start(runtime);
  assert.equal(run.status, 'blocked');
  assert.equal(run.error.code, 'UNCERTAIN_EFFECT');
  assert.equal(run.approval, null);
});

test('methods are injected as versioned data without loading a model or granting tools', async () => {
  const method = createMethod({ id: 'method.generic', version: '1', instructions: 'Return the supplied input.' });
  const worker = createWorker({ id: 'worker', version: '1', methods: ['method.generic'],
    execute: async ({ input }, ctx) => ({ input, methodVersion: ctx.methods[0].version }) });
  const runtime = createRuntime({ workflows: [spec()], workers: [worker], methods: [method],
    registry: createRegistry(), store: createMemoryStore() });
  const run = await start(runtime);
  assert.equal(run.status, 'waiting');
  assert.equal(run.outputs.work.methodVersion, '1');
  assert.deepEqual(run.capabilities, {});
  assert.equal(run.methods['method.generic'].instructions, method.instructions);
});

test('parallel execution of the same run is rejected', async () => {
  let unblock;
  let executing;
  const started = new Promise(resolve => { executing = resolve; });
  let again = false;
  const { runtime, store } = setup({ workerExecute: async () => {
    if (!again) { again = true; throw new Error('Initial block'); }
    executing();
    await new Promise(resolve => { unblock = resolve; });
    return null;
  } });
  const run = await start(runtime);
  const pending = runtime.resume(run.id);
  await started;
  await assert.rejects(() => runtime.resume(run.id), { code: 'RUN_BUSY' });
  unblock();
  assert.equal((await pending).status, 'waiting');
  assert.equal((await store.load(run.id)).status, 'waiting');
});

test('stage resolution pins available future bindings while deferring missing ones', async () => {
  const registry = createRegistry().register({ id: 'old', version: '1', effect: 'read', execute: async () => 'old' })
    .register({ id: 'new', version: '1', effect: 'read', execute: async () => 'new' })
    .bind('future', { id: 'old', version: '1' });
  const workflow = createWorkflow({ id: 'lazy', version: '1', start: 'gate', nodes: [
    { id: 'gate', type: 'approval', role: 'owner', next: 'work' },
    { id: 'work', type: 'task', worker: 'w', next: 'end' }, { id: 'end', type: 'end' }
  ] });
  const runtime = createRuntime({ workflows: [workflow], workers: [createWorker({ id: 'w', version: '1', requires: ['future'],
    execute: async (_, ctx) => ctx.call('future', null, { key: 'lookup' }) })], registry, store: createMemoryStore(),
    authorize: async () => true, capabilityResolution: 'stage' });
  const run = await runtime.start({ workflowId: 'lazy', version: '1' });
  registry.bind('future', { id: 'new', version: '1' });
  assert.equal((await runtime.decide(run.id, decision(run))).outputs.work, 'old');
});
