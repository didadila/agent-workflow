import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { test } from 'node:test';
import { lockMonitor, openQueue } from '../../apps/repair-monitor/queue.js';
import { supervise } from '../../apps/repair-monitor/supervisor.js';
import { judgeTestRun } from '../../flow-packs/bug-repair/harness.js';

test('repair queue deduplicates, claims once and recovers with the original deadline', async () => {
  const path = await mkdtemp(join(tmpdir(), 'repair-queue-'));
  const unlock = lockMonitor(path);
  const queue = openQueue(path);
  try {
    assert.throws(() => lockMonitor(path), /already owns/);
    const { job } = queue.submit('missing-item', 'source:123', 'pin');
    assert.equal(queue.submit('missing-item', 'source:123', 'pin').job.id, job.id);
    assert.equal(queue.submit('stale-cache', 'source:123', 'pin').conflict, true);
    assert.equal(queue.submit('missing-item', 'source:124', 'pin').conflict, true);
    const claimed = queue.claim(60_000);
    queue.bind(claimed.id, 'run-1');
    assert.equal(queue.claim(60_000), undefined);
    queue.recover();
    const recovered = queue.claim(60_000);
    assert.equal(recovered.deadline, claimed.deadline);
    assert.equal(recovered.run_id, 'run-1');
    queue.finish(job.id, 'review_ready');
    assert.equal(queue.submit('missing-item', 'source:124', 'pin').created, true);
  } finally {
    queue.close();
    unlock();
    await rm(path, { recursive: true, force: true });
  }
});

test('a durable cancel interrupts an active repair and frees the execution slot', async () => {
  const path = await mkdtemp(join(tmpdir(), 'repair-cancel-'));
  const queue = openQueue(path);
  let signal;
  let activeRun;
  let started;
  const inProgress = new Promise(resolve => { started = resolve; });
  const project = {
    runtime: {
      async list() { return activeRun ? [activeRun] : []; },
      async cancel(id) { assert.equal(id, activeRun.id); activeRun.status = 'cancelled'; }
    },
    async start(input, { task }) {
      activeRun = { id: 'run-1', task, status: 'running', input };
      started();
      await new Promise(resolve => signal.addEventListener('abort', resolve, { once: true }));
      assert.equal(signal.reason.code, 'TASK_CANCELLED');
      return activeRun;
    }
  };
  const runner = supervise({ queue, project, signalForActive(value) { signal = value; } });
  try {
    const { job } = queue.submit('missing-item', 'cancel-1', 'pin');
    runner.tick();
    await inProgress;
    assert.equal(runner.cancel(job.id), true);
    for (let index = 0; index < 100 && queue.get(job.id).status !== 'cancelled'; index++) await delay(10);
    assert.equal(queue.get(job.id).status, 'cancelled');
    assert.equal(activeRun.status, 'cancelled');
  } finally {
    await runner.stop();
    queue.close();
    await rm(path, { recursive: true, force: true });
  }
});

test('QA separates the exact reproduced failure from compile errors, skips and dependency failure', () => {
  const selected = 'TestMissingItem';
  const marker = 'ASSERT_MISSING_ITEM';
  const result = (exitCode, rows) => ({
    exitCode, stderr: '', stdout: rows.map(([Action, Output]) => JSON.stringify({ Test: selected, Action, Output })).join('\n')
  });
  assert.equal(judgeTestRun(result(1, [['run'], ['output', `${marker}: expected 404`], ['fail']]), selected, marker).status, 'reproduced');
  assert.equal(judgeTestRun(result(1, []), selected, marker).status, 'failed');
  assert.equal(judgeTestRun(result(0, [['run'], ['skip']]), selected, marker).status, 'failed');
  assert.equal(judgeTestRun(result(1, [['run'], ['output', 'ENVIRONMENT: redis'], ['fail']]), selected, marker).status, 'environment_blocked');
});

test('QA returns a failing candidate to Coder for one bounded rework before review', async () => {
  const { readFile } = await import('node:fs/promises');
  const { fileURLToPath } = await import('node:url');
  const { createRepairProject } = await import('../../flow-packs/bug-repair/index.js');
  const root = fileURLToPath(new URL('../../', import.meta.url));
  const state = await mkdtemp(join(tmpdir(), 'repair-rework-'));
  try {
    const proposals = [];
    const project = await createRepairProject({
      root, state, image: 'test-image', label: 'unit-test', getSignal: () => undefined,
      roles: [{ id: 'coder', engine: 'coder', version: '1' }, { id: 'qa', engine: 'qa', version: '1' }],
      recoveryOwners: { environment: 'ops', triage: 'qa', engineering: 'coder' },
      coderEngine: {
        id: 'unit-test-coder', version: '1',
        async execute(request, context) {
          const rework = Boolean(request.outputs.verify);
          if (rework) assert.equal(request.outputs.verify.artifacts.verification.target.status, 'failed');
          const candidate = await context.call('candidate.propose', { edits: [{
            file: 'main.go', before: 'http.Error(w, "item not found", http.StatusInternalServerError)',
            after: rework ? 'http.Error(w, "item not found", http.StatusNotFound)' : 'http.Error(w, "missing", http.StatusInternalServerError)'
          }] }, { key: 'proposal' });
          assert.equal(candidate.accepted, true);
          proposals.push(candidate.id);
          return { status: 'passed', simulated: false, gaps: [], checks: { proposed: true },
            artifacts: { candidate: { id: candidate.id, summary: 'unit-test candidate' } },
            versionRefs: { code: candidate.id }, evidenceRefs: [`call:${candidate.id}#/output`] };
        }
      },
      async harness({ directory, marker }) {
        if (marker) return { status: 'reproduced' };
        const source = await readFile(join(directory, 'main.go'), 'utf8');
        return { status: source.includes('http.Error(w, "item not found", http.StatusNotFound)') ? 'passed' : 'failed' };
      }
    });
    const { findCase } = await import('../../apps/repair-monitor/view.js');
    const entry = findCase('missing-item');
    const run = await project.start({ caseId: entry.id, baselinePin: await project.workspace.pin(entry) });
    assert.equal(run.status, 'waiting', JSON.stringify(run.error));
    assert.equal(run.cursor, 'review');
    assert.equal(run.visits.repair, 2);
    assert.notEqual(proposals[0], proposals[1]);
    assert.equal(run.outputs.verify.artifacts.verification.id, proposals[1]);
  } finally {
    await rm(state, { recursive: true, force: true });
  }
});

test('Codex returns a rate-limit blocker instead of waiting through a long provider backoff', async () => {
  const { writeFile } = await import('node:fs/promises');
  const { createCodexEngine } = await import('../../packages/adapters/agent-engines/codex.js');
  const path = await mkdtemp(join(tmpdir(), 'repair-rate-limit-'));
  try {
    const executable = join(path, 'fake-codex');
    await writeFile(executable, `#!/bin/sh
printf '%s\\n' 'stream disconnected - retrying sampling request (1/5 in 379.99s)... last status: 429 Too Many Requests' >&2
read -r line
exit 1
`, { mode: 0o700 });
    const engine = createCodexEngine({ workspace: path, logDirectory: path, executable, maxTurns: 1, timeout: 5000 });
    await assert.rejects(() => engine.execute({ nodeId: 'repair' }, { runId: 'unit-test' }), { code: 'AGENT_RATE_LIMITED' });
  } finally {
    await rm(path, { recursive: true, force: true });
  }
});
