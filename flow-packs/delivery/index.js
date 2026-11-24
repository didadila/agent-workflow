import { readFile, readdir } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parse } from 'yaml';
import { createProject } from '@agent-workflow/orchestrator';
import { createStageValidator } from '@agent-workflow/worker-runtime/validation';
import { FrameworkError } from '@agent-workflow/core';
import resultSchema from '@agent-workflow/worker-runtime/result-schema' with { type: 'json' };

const packRoot = fileURLToPath(new URL('./', import.meta.url));
const yaml = async path => parse(await readFile(path, 'utf8'));
const directory = async name => Promise.all((await readdir(join(packRoot, name))).filter(n => n.endsWith('.yaml')).sort().map(n => yaml(join(packRoot, name, n))));

/** Seven-stage development is a flow pack, not a runtime primitive. */
export async function createDelivery({ root, flowDefinition, methods, approvalRoles, humanGates, collaboration={enabled:true,
  recovery:{maxAutomaticRetries:1,maxAttemptsPerVisit:3,retryCodes:['INVALID_STAGE_RESULT','INVALID_ARTIFACT','INVALID_INSPECTION','INVALID_ASSESSMENT']},
  owners:{framework:'framework-maintainer',environment:'environment-owner',engineering:'engineering-owner',product:'product-owner',operator:'engineering-owner'}}, ...options }) {
  const [flow, stages, roles, manifest, gatePolicy, approvals, permissions, project, environment, bindings, schema] = await Promise.all([
    yaml(join(packRoot, 'workflows/delivery.yaml')), directory('workflows/stages'), directory('workers'),
    yaml(join(packRoot, 'methods/manifest.yaml')), yaml(join(packRoot, 'policies/gates.yaml')),
    yaml(join(packRoot, 'policies/approvals.yaml')), yaml(join(packRoot, 'policies/permissions.yaml')),
    yaml(join(packRoot, 'config/projects/default.yaml')), yaml(join(packRoot, 'config/environments/local.yaml')),
    yaml(join(packRoot, 'config/bindings/local.yaml')), resultSchema
  ]);
  for (const stage of stages) stage.artifactSchema = JSON.parse(await readFile(join(packRoot, `contracts/artifacts/${stage.id}.schema.json`), 'utf8'));
  const selectedFlow = structuredClone(flowDefinition ?? flow);
  if(humanGates!==undefined){
    if(!Array.isArray(humanGates)||humanGates.some(id=>!selectedFlow.nodes.some(n=>n.id===id&&n.type==='approval')))throw new FrameworkError('INVALID_GATE_POLICY','humanGates must list existing approval nodes');
    for(const id of ['H6','H7','incident'])if(selectedFlow.nodes.some(n=>n.id===id)&&!humanGates.includes(id))
      throw new FrameworkError('INVALID_GATE_POLICY',`Protected release/incident gate cannot be removed: ${id}`);
    const skipped=new Map(selectedFlow.nodes.filter(n=>n.type==='approval'&&!humanGates.includes(n.id)).map(n=>[n.id,n.next]));
    const target=id=>{const seen=new Set();while(skipped.has(id)){if(seen.has(id))throw new FrameworkError('INVALID_GATE_POLICY','Cyclic skipped approvals');seen.add(id);id=skipped.get(id);}return id;};
    selectedFlow.start=target(selectedFlow.start);
    selectedFlow.nodes=selectedFlow.nodes.filter(n=>!skipped.has(n.id)).map(n=>({...n,
      ...(n.next?{next:target(n.next)}:{}),...(n.reject?{reject:target(n.reject)}:{}),...(n.routes?{routes:Object.fromEntries(Object.entries(n.routes).map(([k,v])=>[k,target(v)]))}:{})}));
  }
  for(const stage of stages){stage.assessmentPolicy={required:true};stage.inspectionPolicy={...stage.inspectionPolicy,requireDetails:true};}
  // Pack-specific invalidation and conditional rollback audit semantics.
  selectedFlow.nodes = selectedFlow.nodes.map((node, index) => node.type !== 'task' ? node : ({ ...node,
    auditOptional: node.operation === 'rollback-and-verify',
    invalidates: selectedFlow.nodes.slice(index + 1).filter(item => item.type === 'task' &&
      !(node.stage === '07-observe' && item.operation === 'rollback-and-verify')).map(item => item.id) }));
  const validate = createStageValidator(schema, gatePolicy);
  return createProject({ root, flow: selectedFlow, stages, roles, methods: methods ?? manifest.methods,
    project, environment, bindings: bindings.bindings, approvalRoles: approvalRoles ?? approvals.roles,
    permissionPolicy: permissions, gatePolicy,collaboration,
    validate(stage, result, context) {
      validate(stage, result, context);
      if (result.status !== 'passed') return;
      if (['03-develop','04-review','05-test','06-release','07-observe'].includes(stage.id) && !result.versionRefs.code)
        throw new FrameworkError('MISSING_CODE_VERSION', 'Code and downstream evidence need a code version');
      const { outputs, operation } = context;
      const source = ['04-review','05-test'].includes(stage.id) ? outputs['03-develop']
        : stage.id === '06-release' && !operation ? outputs['05-test']
        : operation === 'publish-and-readback' ? outputs['release-build']
        : stage.id === '07-observe' ? (outputs['release-rollback'] ?? outputs['release-publish']) : null;
      if (source?.versionRefs?.code && source.versionRefs.code !== result.versionRefs.code)
        throw new FrameworkError('VERSION_MISMATCH', 'Stage evidence belongs to a different code version');
    },
    prepareStage(stage, mode, configuredProject) {
      if (mode !== 'demo' && stage.id === '07-observe' && (!configuredProject.observation?.window || !Object.keys(configuredProject.observation?.thresholds ?? {}).length))
        throw new FrameworkError('MISSING_OBSERVATION_POLICY', 'Configure observation window and thresholds');
    }, ...options });
}
