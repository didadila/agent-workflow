import { createDelivery } from '../flow-packs/delivery/index.js';
import { createMemoryStore } from '@agent-workflow/storage';
import { root } from '../apps/cli/bootstrap.js';
import { demoAdapter } from '../examples/delivery/demo-adapter.js';

export async function setupDelivery({ transform, authorize = async () => true, mode = 'demo', exclude = [] } = {}) {
  const definitions = await createDelivery({ root, store: createMemoryStore() });
  const adapter = demoAdapter(definitions.stages);
  const original = adapter.engines.default;
  adapter.engines.default = { ...original, async execute(request, context) {
    const result = await original.execute(request, context);
    return transform ? transform(result, request) : result;
  } };
  for (const name of exclude) delete adapter.bindings[name];
  // In-memory artifact adapter keeps tests hermetic.
  const records = new Map();
  const artifactStore = { async put(record) {
    const id = String(records.size + 1); records.set(id, structuredClone(record)); return { id, uri: `test:${id}`, hash: id };
  }, async get(id) { return structuredClone(records.get(id)); } };
  return createDelivery({ root, mode, ...adapter, authorize, store: createMemoryStore(), artifactStore });
}

export async function approve(service, run) {
  return service.runtime.decide(run.id, { approvalId: run.approval.id, actor: 'test-actor', decision: 'approve' });
}
export async function untilGate(service, target) {
  let run = await service.start({ title: 'test-only' });
  for (let index = 0; index < 12 && run.status === 'waiting' && run.approval.nodeId !== target; index++) run = await approve(service, run);
  return run;
}
