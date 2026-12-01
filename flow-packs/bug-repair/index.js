import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { FrameworkError } from '@agent-workflow/core';
import { createProject } from '@agent-workflow/orchestrator';
import { createArtifactStore } from '@agent-workflow/artifact-store';
import { createFileStore } from '@agent-workflow/storage/file';
import { createStageValidator } from '@agent-workflow/worker-runtime/validation';
import resultSchema from '@agent-workflow/worker-runtime/result-schema' with { type: 'json' };
import { createCodexEngine } from '../../packages/adapters/agent-engines/codex.js';
import { cases } from './cases.js';
import { runHarness } from './harness.js';
import { createWorkspaces } from './workspaces.js';

const flow = {
  id: 'bug-repair', version: '2', start: 'reproduce', limits: { maxStageVisits: 2 },
  nodes: [
    { id: 'reproduce', type: 'task', stage: 'reproduce', next: 'repair' },
    { id: 'repair', type: 'task', stage: 'repair', next: 'verify', invalidates: ['verify'] },
    { id: 'verify', type: 'task', stage: 'verify', next: 'review', routes: { failed: 'repair' } },
    { id: 'review', type: 'approval', role: 'reviewer', next: 'done' },
    { id: 'done', type: 'end' }
  ]
};

const stages = [
  { id: 'reproduce', worker: 'qa', tools: ['qa.baseline'], methods: ['qa', 'bug-repair'], artifacts: ['baseline'], checks: ['reproduced'] },
  { id: 'repair', worker: 'coder', tools: ['source.read', 'candidate.propose'], methods: ['coder', 'bug-repair'], artifacts: ['candidate'], checks: ['proposed'] },
  { id: 'verify', worker: 'qa', tools: ['qa.candidate'], methods: ['qa', 'bug-repair'], artifacts: ['verification'], checks: ['verified'] }
];

const empty = { type: 'object', additionalProperties: false };
const candidateID = { type: 'string', pattern: '^[a-f0-9]{64}$' };
const candidateInput = { type: 'object', required: ['id'], additionalProperties: false, properties: { id: candidateID } };
const edits = {
  type: 'object', additionalProperties: false, required: ['edits'],
  properties: { edits: { type: 'array', minItems: 1, maxItems: 8, items: {
    type: 'object', additionalProperties: false, required: ['file', 'before', 'after'],
    properties: {
      file: { enum: ['main.go', 'inventory.go'] },
      before: { type: 'string', minLength: 1, maxLength: 8000 },
      after: { type: 'string', maxLength: 8000 }
    }
  } } }
};

const route = (category, owner, question) => ({ category, owner, question, options: ['retry', 'cancel'] });

function qaEngine() {
  return {
    id: 'inventory-qa', version: '1',
    async execute(request, context) {
      const baseline = request.nodeId === 'reproduce';
      const tool = baseline ? 'qa.baseline' : 'qa.candidate';
      const proof = await context.call(tool, baseline ? {} : { id: request.outputs.repair.versionRefs.code }, { key: tool });
      const status = baseline ? 'reproduced' : 'passed';
      const rework = !baseline && proof.status === 'failed' && context.visit + 1 < request.stage.maxVisits;
      if (proof.status !== status && !rework) {
        const code = proof.status === 'environment_blocked' ? 'ENVIRONMENT_BLOCKED'
          : baseline ? (proof.status === 'passed' ? 'NOT_REPRODUCED' : 'BASELINE_INCONCLUSIVE') : 'REGRESSION_FAILED';
        throw new FrameworkError(code, `QA ${request.nodeId}: ${proof.status}`, { proof });
      }
      const receipt = context.evidence().findLast(record => record.name === tool);
      return {
        status: rework ? 'failed' : 'passed', simulated: false,
        gaps: rework ? ['QA rejected the candidate. Review the target and regression observations before revising.'] : [],
        versionRefs: { code: proof.version },
        artifacts: { [baseline ? 'baseline' : 'verification']: proof },
        checks: { [baseline ? 'reproduced' : 'verified']: true },
        evidenceRefs: [`call:${receipt.id}#/output`]
      };
    }
  };
}

export async function createRepairProject({ root, state, image, label, getSignal, roles, recoveryOwners, executable, draftDirectory, skillPaths = {}, coderEngine, harness = runHarness }) {
  const example = join(root, 'examples/go-inventory');
  const workspace = createWorkspaces({ directory: join(state, 'workspaces'), example, image });
  const store = createFileStore(join(state, 'runs'));
  async function currentEntry(runId) {
    getSignal()?.throwIfAborted();
    const run = await store.load(runId);
    const entry = cases.find(item => item.id === run.input.caseId);
    if (!entry || run.input.baselinePin !== await workspace.pin(entry)) {
      throw new FrameworkError('BASELINE_CHANGED', 'Pinned case inputs or runner image changed');
    }
    return { entry, run };
  }
  const read = async (_, { runId }) => {
    const { entry } = await currentEntry(runId);
    return workspace.read(runId, entry);
  };
  const propose = async ({ edits }, { runId, idempotencyKey }) => {
    const { entry, run } = await currentEntry(runId);
    const directory = await workspace.baseline(runId, entry);
    const proof = run.outputs.reproduce?.artifacts.baseline;
    if (proof?.status !== 'reproduced' || proof.version !== await workspace.digest(directory)) {
      return { accepted: false, reason: 'The current baseline has no matching reproduction receipt' };
    }
    return workspace.propose(runId, entry, idempotencyKey, edits);
  };
  const verifyBaseline = async (_, { runId }) => {
    const { entry } = await currentEntry(runId);
    const directory = await workspace.baseline(runId, entry);
    const version = await workspace.digest(directory);
    const result = await harness({ directory, image, label, test: entry.test, marker: entry.marker, signal: getSignal() });
    if (await workspace.digest(directory) !== version) throw new FrameworkError('BASELINE_CHANGED', 'Baseline changed during verification');
    return { ...result, version };
  };
  const verifyCandidate = async ({ id }, { runId }) => {
    const { entry, run } = await currentEntry(runId);
    const candidate = await workspace.candidate(runId, id);
    if (candidate.baselineDigest !== run.outputs.reproduce.versionRefs.code) {
      throw new FrameworkError('BASELINE_CHANGED', 'Candidate was prepared against different source');
    }
    const target = await harness({ directory: candidate.path, image, label, test: entry.test, signal: getSignal() });
    const regression = target.status === 'passed'
      ? await harness({ directory: candidate.path, image, label, signal: getSignal() }) : null;
    await workspace.candidate(runId, id);
    return {
      id, version: candidate.digest, baseline: candidate.baselineDigest,
      status: regression?.status ?? target.status, target, regression
    };
  };
  const specs = [
    ['source.read', 'read', 'Read the assigned immutable Go source', empty, read],
    ['candidate.propose', 'write', 'Publish exact source replacements as an isolated candidate', edits, propose],
    ['qa.baseline', 'read', 'Run the named target assertion against the baseline', empty, verifyBaseline],
    ['qa.candidate', 'read', 'Run the target assertion and regression suite on a candidate', candidateInput, verifyCandidate]
  ];
  const providers = specs.map(([id, effect, description, inputSchema, execute]) => ({ id, version: '1', revision: 'inventory-repair-1', effect, description, inputSchema, execute }));
  const agentWorkspace = join(state, 'coder-workspace');
  await mkdir(agentWorkspace, { recursive: true, mode: 0o700 });
  const coder = coderEngine ?? {
    id: 'inventory-codex', version: '1',
    async execute(request, context) {
      const signal = getSignal();
      signal?.throwIfAborted();
      await context.call('source.read', {}, { key: `source:${request.attempt}` });
      let result;
      const draft = draftDirectory && await readFile(join(draftDirectory, `${context.runId}.json`), 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
      });
      if (draft) {
        const { baseline, edits: replacements, summary } = JSON.parse(draft);
        if (baseline !== request.outputs.reproduce.versionRefs.code || typeof summary !== 'string' || !summary.trim() || summary.length > 1000) {
          throw new FrameworkError('INVALID_CODER_DRAFT', 'Draft must match the reproduced baseline and include a diagnosis');
        }
        await context.emit('coder.draft.received', { attempt: request.attempt });
        const proposal = await context.call('candidate.propose', { edits: replacements }, { key: `draft:${request.attempt}` });
        if (!proposal.accepted) throw new FrameworkError('INVALID_CODER_DRAFT', proposal.reason);
        result = { status: 'passed', simulated: false, artifacts: { candidate: { id: proposal.id, summary } },
          checks: { proposed: true }, evidenceRefs: [], versionRefs: { code: proposal.id }, gaps: [] };
      } else {
        const engine = createCodexEngine({ workspace: agentWorkspace, logDirectory: join(state, 'agent'), executable, timeout: 90_000, maxTurns: 5, ephemeral: true });
        result = await engine.execute({ ...request, evidenceCatalog: context.evidence() }, { ...context, signal });
      }
      if (result.status !== 'passed') return result;
      const receipt = context.evidence().find(record => record.name === 'candidate.propose'
        && record.output.accepted && record.output.id === result.versionRefs?.code);
      if (!receipt) throw new FrameworkError('INVALID_CANDIDATE', 'Coder selected a candidate without an accepted proposal receipt');
      return {
        ...result,
        evidenceRefs: ['request#/outputs/reproduce/artifacts/baseline', `call:${receipt.id}#/output`]
      };
    }
  };
  const method = async (id, file) => ({
    id, version: roles.find(role => role.id === id)?.version ?? '1',
    instructions: await readFile(skillPaths[id] ?? new URL(`skills/${file}`, import.meta.url), 'utf8')
  });
  const validate = createStageValidator(resultSchema, { requireEvidence: true, rejectSimulatedInProduction: true });
  const service = await createProject({
    root, flow, stages, roles, store,
    artifactStore: createArtifactStore(join(state, 'artifacts')),
    external: { auditDirectory: join(state, 'audit') },
    methods: await Promise.all([method('qa', 'qa/SKILL.md'), method('coder', 'coder/SKILL.md'), method('bug-repair', 'bug-repair.md')]),
    engines: { qa: qaEngine(), coder }, providers,
    bindings: Object.fromEntries(providers.map(provider => [provider.id, { id: provider.id, version: provider.version }])),
    project: { id: 'go-inventory', image },
    validate(stage, result, context) {
      validate(stage, result, context);
      if (stage.worker === 'coder' && result.status === 'passed' &&
          (!/^[a-f0-9]{64}$/.test(result.versionRefs.code) || result.artifacts.candidate.id !== result.versionRefs.code)) {
        throw new FrameworkError('INVALID_CANDIDATE', 'Coder must supply the exact candidate ID');
      }
    },
    authorize: ({ action, actor, nodeId, capability }) =>
      (action === 'capability.write' && nodeId === 'repair' && capability === 'candidate.propose') ||
      (['run.cancel', 'capability.reconcile', 'handoff.resolve'].includes(action) && actor === 'operator'),
    approvalRoles: Object.fromEntries(Object.values(recoveryOwners).map(owner => [owner, ['operator']])),
    collaboration: {
      enabled: true, recovery: { maxAutomaticRetries: 0, maxAttemptsPerVisit: 3 }, owners: recoveryOwners,
      routes: {
        ENVIRONMENT_BLOCKED: route('environment_support', recoveryOwners.environment, '检查 PostgreSQL、Redis 和隔离运行环境。'),
        NOT_REPRODUCED: route('triage', recoveryOwners.triage, '补充复现条件并核对目标断言。'),
        BASELINE_INCONCLUSIVE: route('triage', recoveryOwners.triage, '核对基线和 QA 启动或编译日志。'),
        REGRESSION_FAILED: route('execution_rescue', recoveryOwners.engineering, '检查候选及真实的回归日志。'),
        AGENT_TIMEOUT: route('execution_rescue', recoveryOwners.engineering, '检查 Agent 最后回执并调整修复方案。'),
        AGENT_RATE_LIMITED: route('execution_rescue', recoveryOwners.engineering, '等待模型额度恢复，或由受信任的 Coder 提供候选草稿。'),
        INVALID_CODER_DRAFT: route('execution_rescue', recoveryOwners.engineering, '核对草稿的基线身份、诊断和替换内容。'),
        TASK_DEADLINE: route('execution_rescue', recoveryOwners.engineering, '整任务预算已耗尽，检查最后检查点。')
      }
    }
  });
  return {
    ...service, workspace,
    async reconcileInterrupted(run) {
      for (const receipt of run.calls.filter(entry => entry.status === 'pending')) {
        let output;
        if (receipt.name === 'candidate.propose') output = await workspace.recoverCandidate(run.id, receipt.id);
        else if (receipt.effect === 'read') output = { interrupted: true };
        else throw new FrameworkError('UNCERTAIN_EFFECT', `Operator must reconcile ${receipt.id}`);
        await service.runtime.reconcile(run.id, { callId: receipt.id, output, actor: 'operator' });
      }
    }
  };
}
