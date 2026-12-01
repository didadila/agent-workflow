import { cases } from '../../flow-packs/bug-repair/cases.js';

export function findCase(id) {
  return cases.find(entry => entry.id === id);
}

const stages = [
  { id: 'reproduce', label: '修前复现', role: 'QA' },
  { id: 'repair', label: '候选修复', role: 'Coder' },
  { id: 'verify', label: '独立验证', role: 'QA' },
  { id: 'review', label: '人工评审', role: 'Reviewer' }
];

const observations = new Set(['qa.baseline', 'qa.candidate']);
const milestones = new Set(['attempt.started', 'engine.started', 'node.completed', 'run.blocked',
  'handoff.opened', 'handoff.resolved', 'approval.requested', 'run.cancelled', 'capability.reconciled', 'coder.draft.received']);

export function jobView(job, run, { detail = false, owners } = {}) {
  const result = {
    id: job.id, caseId: job.case_id, title: findCase(job.case_id)?.title ?? job.case_id,
    status: job.status, phase: run?.cursor ?? null, created: job.created, updated: job.updated,
    deadline: job.status === 'running' ? job.deadline : null, cancelRequested: Boolean(job.cancel_requested),
    runId: run?.id ?? job.run_id, error: job.error,
    owner: job.status === 'review_ready' ? owners.reviewer : run?.handoff?.status === 'open' ? run.handoff.owner : job.status === 'blocked' ? owners.engineering : null,
    stages: stages.map(stage => ({ ...stage, status: run?.outputs[stage.id] ? 'done'
      : run?.cursor === stage.id ? (job.status === 'blocked' ? 'blocked' : 'current') : 'pending' }))
  };
  if (!detail) return result;
  return {
    ...result, expected: findCase(job.case_id)?.expected,
    steps: run?.events.filter(event => milestones.has(event.type)).map(event => ({
      type: event.type, time: event.time, node: event.nodeId ?? null, code: event.code ?? null
    })).slice(-60) ?? [],
    handoff: run?.handoff?.status === 'open' ? { question: run.handoff.question, options: run.handoff.options } : null,
    checks: run?.calls.filter(call => observations.has(call.name)).map(call => ({
      name: call.name, status: call.status, completedAt: call.completedAt ?? null, proof: call.output ?? null
    })).slice(-12) ?? [],
    candidate: job.status === 'review_ready' ? run?.outputs.repair.artifacts.candidate : null
  };
}
