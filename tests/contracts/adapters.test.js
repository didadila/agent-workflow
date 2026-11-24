import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createArtifactStore } from '@agent-workflow/artifact-store';
import { createCapabilityRegistry, readiness } from '@agent-workflow/runtime/capabilities';
import { createToolExecutor } from '@agent-workflow/runtime/tools';

test('transport implementations can be replaced without changing logical dependencies', async () => {
  const registry = createCapabilityRegistry({ providers: [
    { id: 'one', version: '1', effect: 'read', execute: async () => 'one' },
    { id: 'two', version: '1', effect: 'read', execute: async () => 'two' }
  ], bindings: { 'document.read': { id: 'one', version: '1' } } });
  const old = registry.snapshot(['document.read']);
  registry.bind('document.read', { id: 'two', version: '1' });
  assert.equal(await registry.resolve(old['document.read']).execute(), 'one');
  assert.equal(readiness(registry, ['document.read', 'missing'])[1].ready, false);
});

test('artifact content is immutable by address and corruption is detected', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'delivery-artifacts-'));
  try {
    const store = createArtifactStore(directory);
    const record = { stage: 'test', version: 'a', content: { result: true } };
    const ref = await store.put(record);
    assert.deepEqual(await store.get(ref.id), record);
    assert.equal((await store.put(record)).id, ref.id);
    await writeFile(join(directory, `${ref.id}.json`), '{}');
    await assert.rejects(() => store.get(ref.id), { code: 'ARTIFACT_CORRUPTED' });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

test('stage gateway prevents access to tools outside the stage scope', async () => {
  const registry = createCapabilityRegistry({providers:[{id:'test',version:'1',effect:'read',execute:async()=>'ok'}],bindings:{allowed:{id:'test',version:'1'}}});
  const gateway = createToolExecutor({run:{id:'run',calls:[],capabilities:registry.snapshot(['allowed'])},node:{id:'work'},worker:{requires:['allowed']},registry,visit:0,persist:async()=>{},allowed:async()=>{}});
  assert.equal(await gateway.call('allowed', null, { key: 'a' }), 'ok');
  await assert.rejects(() => gateway.call('other', null, { key: 'b' }), { code: 'TOOL_SCOPE_DENIED' });
});
