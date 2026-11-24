import { createDelivery } from '../../flow-packs/delivery/index.js';
import { createMemoryStore } from '@agent-workflow/storage';
import { root } from '../../apps/cli/bootstrap.js';
import { demoAdapter } from './demo-adapter.js';

const definitions = await createDelivery({ root, store: createMemoryStore() });
const service = await createDelivery({ root, store: createMemoryStore(), mode: 'demo', ...demoAdapter(definitions.stages) });
let run = await service.start({ title: '模拟流程验证，不代表真实交付' });
while (run.status === 'waiting') {
  console.log(`[DEMO ONLY] ${run.approval.nodeId} ${run.approval.role}`);
  run = await service.runtime.decide(run.id, { approvalId: run.approval.id, decision: 'approve', actor: 'demo-only' });
}
console.log(JSON.stringify({ simulated: true, status: run.status, nodes: Object.keys(run.outputs), error: run.error }, null, 2));
if (run.status !== 'completed') process.exitCode = 1;
