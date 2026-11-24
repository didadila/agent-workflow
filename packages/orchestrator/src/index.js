import { randomUUID } from 'node:crypto';
import { join, resolve } from 'node:path';
import { createWorkflow, createMethod, FrameworkError, assert } from '@agent-workflow/core';
import { createRuntime } from '@agent-workflow/runtime';
import { createCapabilityRegistry, readiness } from '@agent-workflow/runtime/capabilities';
import { createStageWorker } from '@agent-workflow/worker-runtime';
import { createArtifactStore, hash } from '@agent-workflow/artifact-store';
import { withAudit } from './audit.js';
import { validateInspection } from './inspection.js';
import { validateInspectionEvidence } from '@agent-workflow/worker-runtime/evidence';
import {assessmentContract,validateAssessment} from '@agent-workflow/worker-runtime/assessment';

export async function createProject({ root, store, providers = [], bindings = {}, engines = {}, authorize,
  artifactStore, mode = 'production', onEvent, maxSteps = 100, methods: customMethods, external,
  inspector, requireInspection = false, approvalRoles = {}, inspectionRubrics = {}, stageOverrides = {},
  flow, stages, roles, project = {}, environment = { artifactDirectory: '.local/artifacts' },
  gatePolicy = {}, permissionPolicy = {}, validate, prepareStage, collaboration } = {}) {
  assert(root && store, 'root and store are required');
  assert(['production', 'demo'].includes(mode), 'mode must be production or demo');
  root = resolve(root);
  assert(flow && Array.isArray(stages) && Array.isArray(roles) && typeof validate === 'function', 'Flow pack definitions and validator required');
  const methodAssets = (customMethods ?? []).map(createMethod);
  assert(Number.isInteger(flow.limits?.maxStageVisits) && flow.limits.maxStageVisits > 0, 'Invalid stage visit budget');
  const registry = createCapabilityRegistry({ providers, bindings });
  const artifacts = artifactStore ?? createArtifactStore(join(root, environment.artifactDirectory));
  const stageMap = new Map(stages.map(stage => [stage.id, stage]));
  const roleMap = new Map(roles.map(role => [role.id, role]));
  const nodes = flow.nodes.map(node => {
    if (node.type !== 'task') return node;
    return { ...node, worker: node.id };
  });
  const workers = nodes.filter(node => node.type === 'task').map(node => {
    const base = stageMap.get(node.stage);
    assert(base, `Unknown stage ${node.stage}`);
    const stage = structuredClone(base);
    Object.assign(stage, structuredClone(stageOverrides[stage.id] ?? {}));
    if (node.operation) {
      const operation = stage.operations?.[node.operation];
      assert(operation, `Unknown operation ${node.operation}`);
      Object.assign(stage, operation);
      delete stage.artifactSchema;
    }
    stage.methods = stage.methods ?? [stage.method];
    for (const id of stage.methods) {
      const method = methodAssets.find(asset => asset.id === id);
      assert(method, `Method not registered: ${id}`);
      assert(!method.appliesTo.length || method.appliesTo.includes(stage.id), `Method ${id} is not applicable to ${stage.id}`);
      stage.tools = [...new Set([...stage.tools, ...method.requires])];
    }
    const inspectionTools = (inspector || requireInspection) ? (inspectionRubrics[stage.id]?.criteria ?? []).flatMap(item => item.requiredTools ?? []) : [];
    stage.tools = [...new Set([...stage.tools, ...(stage.harness ?? []), ...inspectionTools])];
    stage.maxVisits = stage.maxVisits ?? flow.limits.maxStageVisits;
    const role = roleMap.get(stage.worker);
    assert(role, `Unknown role ${stage.worker}`);
    const engine = engines[role.engine];
    const inspect = inspector || requireInspection ? async (candidate, context) => {
      if (!inspector || typeof inspector.execute !== 'function') throw new FrameworkError('MISSING_INSPECTOR', 'Independent inspector required');
      const rubric = inspectionRubrics[stage.id];
      const inspectionAttempt = randomUUID();
      if (!rubric) throw new FrameworkError('MISSING_INSPECTION_RUBRIC', `Independent prompt and rubric missing for ${stage.id}`);
      await context.emit?.('inspection.started', { inspectorId: inspector.id, rubricId: rubric.id, rubricVersion: rubric.version });
      const inspectionRequest = { ...candidate, rubric, tools: context.tools(), evidenceCatalog: context.evidence(), nodeId: `${node.id}-inspection`,
        purpose: 'Independent read-only inspection. Apply the supplied stage prompt and every criterion.',
        responseContract: { status: 'passed|failed|blocked', criteria: [{ id: 'criterion id', verdict: 'pass|fail|blocked|not_applicable', evidenceRefs: ['request#/input/... or call:RECEIPT_ID#/output/...'], reason: 'judgment with reasoning', finding: 'concrete problem or empty', severity: 'blocker|major|minor|none',...(stage.inspectionPolicy?.requireDetails?{assessment:assessmentContract}:{}) }] } };
      const result = await inspector.execute(inspectionRequest, {
        ...context,
        async call(name, input, options) {
          return context.call(name, input, { key: `inspection:${inspectionAttempt}:${options?.key ?? name}`, readOnly: true });
        }
      });
      const reportRef = await artifacts.put({ type: 'independent-inspection', runId: context.runId, nodeId: node.id, rubric, report: result });
      await context.emit?.('inspection.reported', { claimedStatus: result.status, reportRef });
      try {
        const checked = validateInspection(result, rubric,{requireDetails:mode!=='demo'&&stage.inspectionPolicy?.requireDetails});
        if(mode!=='demo'&&stage.inspectionPolicy?.requireDetails)for(const item of checked.criteria){
          const refs=validateAssessment(item.assessment);
          // Nested fact/counterexample references are checked against the same actual evidence context.
          validateInspectionEvidence({status:'blocked',criteria:[{...item,verdict:'blocked',evidenceRefs:refs}]},rubric,{request:inspectionRequest,records:context.evidence()},`inspection:${inspectionAttempt}:`);
        }
        validateInspectionEvidence(checked, rubric, {request:inspectionRequest,records:context.evidence(),requiresObservation:stage.inspectionPolicy?.requiresObservation}, `inspection:${inspectionAttempt}:`);
        await context.emit?.('inspection.completed',{status:checked.status,reportRef});
        return { ...checked, reportRef };
      }
      catch (error) { error.details = { ...error.details, reportRef };await context.emit?.('inspection.rejected',{code:error.code,message:error.message,reportRef});throw error; }
    } : undefined;
    const worker = createStageWorker({ node, stage, role, engine, mode, project, artifactStore: artifacts, validate, inspect });
    // Changing method, stage, policy or engine configuration invalidates recovery under old worker versions.
    return { ...worker,
      prepare() {
        if (!engine || typeof engine.execute !== 'function') throw new FrameworkError('MISSING_ENGINE', `No engine for role ${role.id}`);
        prepareStage?.(stage, mode, project);
      },
      version: `${worker.version}:${hash({ stage, gatePolicy, role, mode, project, methods: methodAssets.filter(method => stage.methods.includes(method.id)),
        validator: String(validate), preparation: String(prepareStage),
        inspection: inspector ? { id: inspector.id, version: inspector.version } : null, requireInspection,
        rubric: inspectionRubrics[stage.id] ?? null }).slice(0, 16)}` };
  });
  const workflow = createWorkflow(flowToDefinition(flow, nodes));
  const effectiveAuthorize = async request => {
    if (typeof authorize !== 'function') return false;
    if (request.action === 'approval.decide') {
      const configured = approvalRoles[request.approval.role];
      if (mode !== 'demo' && (!configured?.length || !configured.includes(request.actor))) return false;
    }
    if(request.action==='handoff.resolve'){
      const owner=request.handoff.owner;
      const members=approvalRoles[owner]??[];
      if(mode!=='demo'&&owner!==request.actor&&!members.includes(request.actor))return false;
    }
    return authorize({ ...request, project, mode, permissionPolicy });
  };
  const audit = withAudit(store, external?.auditDirectory ?? join(root, '.local/audit'), stages, nodes);
  const runtime = createRuntime({ workflows: [workflow], workers, methods: methodAssets, registry, store: audit,
    authorize: effectiveAuthorize, onEvent, maxSteps, capabilityResolution: 'stage',collaboration });
  return {
    runtime, registry, artifacts, stages, roles, workflow,
    rebuildLogs: async id => audit.project(await runtime.get(id)),
    start: (input, {task}={}) => runtime.start({ workflowId: flow.id, version: flow.version, input,task }),
    readiness: () => workers.map(worker => ({ nodeId: worker.id,
      engineReady: Boolean(engines[roleMap.get(stageMap.get(nodes.find(node => node.id === worker.id).stage).worker).engine]),
      capabilities: readiness(registry, worker.requires) })),
    async snapshot(id) {
      const run = await runtime.get(id);
      return { ...run, project, mode, stage: stageMap.get(nodes.find(node => node.id === run.cursor)?.stage) ?? null };
    }
  };
}

function flowToDefinition(flow, nodes) {
  return { id: flow.id, version: flow.version, start: flow.start, nodes };
}

export function requireAuthenticatedActor(actor) {
  if (typeof actor !== 'string' || !actor) throw new FrameworkError('NOT_AUTHENTICATED', 'Authenticated actor required');
  return actor;
}
