import { createWorker, FrameworkError } from '@agent-workflow/core';
import { createHash } from 'node:crypto';
import { validateEvidence } from './evidence.js';
import {validateAssessment,assessmentContract} from './assessment.js';

/** Worker is fixed by stage contract; the Agent engine and all tools remain injected. */
export function createStageWorker({ node, stage, role, engine, mode, project, artifactStore, validate, createGateway = context => ({ call: context.call }), inspect }) {
  return createWorker({
    id: node.id,
    version: `${role.version}:${engine?.id ?? 'unconfigured'}@${engine?.version ?? '0'}`,
    requires: stage.tools,
    methods: stage.methods ?? [stage.method],
    async execute({ input, outputs }, context) {
      if (context.visit >= stage.maxVisits) throw new FrameworkError('STAGE_RETRY_LIMIT', 'Stage revisit budget exhausted; manual handoff required');
      if (!engine || typeof engine.execute !== 'function') throw new FrameworkError('MISSING_ENGINE', `No engine for role ${role.id}`);
      const gateway = createGateway(context, { allowedTools: stage.tools, mode });
      await context.emit?.('engine.started', { engineId: engine.id, engineVersion: engine.version,
        methods: context.methods.map(method => ({ id: method.id, version: method.version })) });
      let previousCandidate=null;
      const previousRef=context.feedback?.details?.candidateRef;
      if(previousRef?.id&&artifactStore.get){
        const record=await artifactStore.get(previousRef.id);
        if(record.runId===context.runId&&record.nodeId===node.id)previousCandidate={rejected:true,candidate:record.candidate};
      }
      const request = {
        nodeId: node.id, nextNode: node.next, stage: structuredClone(stage), role: structuredClone(role), operation: node.operation ?? null,
        input, outputs, methods: context.methods, tools: context.tools?.() ?? [], mode, project: structuredClone(project), feedback: context.feedback ?? null,
        approvals: context.approvals ?? [],attempt:context.attempt??1,task:context.task??null,previousCandidate,evidenceCatalog:context.evidence?.()??[],
        ...(stage.assessmentPolicy?.required?{assessmentContract}:{})
      };
      const result = await engine.execute(request, Object.freeze({ call: gateway.call, evidence: context.evidence, runId: context.runId, nodeId: context.nodeId, visit: context.visit, emit: context.emit }));
      await context.emit?.('engine.completed', { claimedStatus: result.status, validated:false });
      const candidateRef=artifactStore.put?await artifactStore.put({type:'stage-candidate',runId:context.runId,nodeId:node.id,visit:context.visit,
        attempt:context.attempt??1,stage:structuredClone(stage),methods:context.methods,candidate:result}):null;
      await context.emit?.('stage.candidate',{status:result.status,candidateRef});
      try {
      const harnessResults = [];
      if (result.status === 'passed') for (const capability of stage.harness ?? []) {
        const revision = createHash('sha256').update(JSON.stringify(result.versionRefs)).digest('hex');
        const proof = await gateway.call(capability, { nodeId: node.id, versionRefs: result.versionRefs }, { key: `harness-gate:${capability}:${revision}` });
        if (proof?.exitCode !== 0 || typeof proof.evidenceRef !== 'string' || !proof.evidenceRef) {
          throw new FrameworkError('HARNESS_FAILED', `Actual verification failed or lacks evidence: ${capability}`, { proof: proof ?? null });
        }
        if (proof.codeVersion && proof.codeVersion !== result.versionRefs?.code) throw new FrameworkError('HARNESS_VERSION_MISMATCH', 'Command evidence belongs to another code version');
        harnessResults.push({ capability, ...proof });
        const receipt = context.evidence?.().findLast(record => record.name === capability && record.key === `harness-gate:${capability}:${revision}`);
        result.evidenceRefs = [...new Set([...(result.evidenceRefs ?? []), receipt ? `call:${receipt.id}#/output` : proof.evidenceRef])];
      }
      validate(stage, result, { mode, outputs, operation: node.operation });
      if (mode !== 'demo' && context.evidence) validateEvidence(result.evidenceRefs, { request, records: context.evidence() });
      if(mode!=='demo'&&stage.assessmentPolicy?.required){
        const refs=validateAssessment(result.assessment,{verdict:result.status});
        validateEvidence(refs,{request,records:context.evidence?.()??[]});
      }
      if (result.status === 'blocked') throw new FrameworkError('STAGE_BLOCKED', result.gaps.join('; '));
      if (result.status === 'failed' && !node.routes?.failed) throw new FrameworkError('STAGE_FAILED', result.gaps.join('; '));
      const inspection = result.status === 'passed' && inspect ? await inspect({ result, harnessResults, stage, node, input, outputs, approvals: context.approvals ?? [] }, context) : null;
      if (inspection && (inspection.status !== 'passed' || !inspection.evidenceRefs?.length)) {
        throw new FrameworkError('INDEPENDENT_INSPECTION_FAILED', inspection.message ?? 'Independent inspection did not pass with evidence',
          { reportRef: inspection.reportRef ?? null, criteria: inspection.criteria ?? [] });
      }
      const artifactRefs = [];
      for (const [type, content] of Object.entries(result.artifacts)) artifactRefs.push(await artifactStore.put({
        type, content, runId: context.runId, nodeId: node.id, visit: context.visit,
        workflow: context.workflow, methods: context.methods.map(method => ({ id: method.id, version: method.version })),
        versionRefs: result.versionRefs, evidenceRefs: result.evidenceRefs, simulated: result.simulated
      }));
      return { ...result, artifactRefs, harnessResults, ...(inspection ? { inspection } : {}) };
      }catch(error){error.details={...error.details,candidateRef};await context.emit?.('stage.rejected',{code:error.code,message:error.message,candidateRef});throw error;}
    }
  });
}
