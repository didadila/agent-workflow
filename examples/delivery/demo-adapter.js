import { createInjectedEngine } from '@agent-workflow/adapters';

/** Test fixture only: never use these providers to claim real builds, tests or releases. */
export function demoAdapter(stages) {
  const names = new Set(stages.flatMap(stage => [...stage.tools, ...Object.values(stage.operations ?? {}).flatMap(operation => operation.tools)]));
  const providers = [...names].map(name => ({ id: `demo.${name}`, version: '1', effect: 'read',
    execute: async () => ({ simulated: true, evidenceRef: `demo:${name}` }) }));
  const bindings = Object.fromEntries([...names].map(name => [name, { id: `demo.${name}`, version: '1' }]));
  const engine = createInjectedEngine({ id: 'demo.engine', version: '1', async execute(request, context) {
    const evidenceRefs = [];
    for (const name of request.stage.tools) {
      const output = await context.call(name, { simulated: true }, { key: name });
      evidenceRefs.push(output.evidenceRef);
    }
    return { status: 'passed', simulated: true,
      artifacts: Object.fromEntries(request.stage.artifacts.map(type => [type, { simulated: true, node: request.nodeId }])),
      checks: Object.fromEntries(request.stage.checks.map(name => [name, true])), evidenceRefs,
      gaps: [], versionRefs: { code: 'demo-sha', requirement: 'demo-requirement' } };
  } });
  return { providers, bindings, engines: { default: engine }, authorize: async () => true };
}
