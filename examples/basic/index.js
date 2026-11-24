import { createCapability, createRegistry, createWorker, createWorkflow } from '@agent-workflow/core';
import { createRuntime } from '@agent-workflow/runtime';
import { createFileStore } from '@agent-workflow/storage/file';

// Consumer-defined implementation. No model, platform or external service is bundled.
const registry = createRegistry().register(createCapability({
  id: 'example.echo', version: '1', effect: 'read',
  execute: async ({ text }) => ({ text: text.toUpperCase() }),
  validateInput: value => typeof value?.text === 'string'
})).bind('text.transform', { id: 'example.echo', version: '1' });

const worker = createWorker({
  id: 'transformer', version: '1', requires: ['text.transform'],
  execute: async ({ input }, context) => context.call('text.transform', input, { key: 'transform' })
});

const workflow = createWorkflow({ id: 'hello', version: '1', start: 'transform', nodes: [
  { id: 'transform', type: 'task', worker: 'transformer', next: 'review' },
  { id: 'review', type: 'approval', role: 'example-owner', next: 'done' },
  { id: 'done', type: 'end' }
] });

const runtime = createRuntime({
  workflows: [workflow], workers: [worker], registry,
  store: createFileStore(new URL('../../.local/runs', import.meta.url).pathname),
  // Example-only policy. Real applications must authenticate the actor outside the runtime.
  authorize: async ({ action, actor }) => action === 'approval.decide' && actor === 'example-owner'
});

const [command = 'start', id, approvalId] = process.argv.slice(2);
let result;
if (command === 'start') result = await runtime.start({ workflowId: 'hello', version: '1', input: { text: 'hello framework' } });
else if (command === 'inspect') result = await runtime.get(id);
else if (command === 'resume') result = await runtime.resume(id);
else if (command === 'approve') result = await runtime.decide(id, { approvalId, decision: 'approve', actor: 'example-owner' });
else throw new Error('Usage: npm run example -- [start | inspect RUN_ID | resume RUN_ID | approve RUN_ID APPROVAL_ID]');
console.log(JSON.stringify({ id: result.id, status: result.status, output: result.outputs,
  approval: result.approval, error: result.error }, null, 2));
