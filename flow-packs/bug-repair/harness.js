import { randomUUID } from 'node:crypto';
import { command } from './commands.js';
import { cases } from './cases.js';

const regressionTests = [...cases.map(entry => entry.test), 'TestRejectNegativeQuantity'];

export function judgeTestRun(result, selectedTest, marker) {
  const events = result.stdout.split('\n').flatMap(line => {
    try { return [JSON.parse(line)]; } catch { return []; }
  });
  const expected = selectedTest ? [selectedTest] : regressionTests;
  const observed = Object.fromEntries(expected.map(test => {
    const rows = events.filter(event => event.Test === test);
    return [test, {
      started: rows.some(event => event.Action === 'run'),
      outcome: rows.findLast(event => ['pass', 'fail', 'skip'].includes(event.Action))?.Action ?? null,
      assertion: Boolean(marker && rows.some(event => event.Action === 'output' && event.Output?.includes(`${marker}:`)))
    }];
  }));
  let status = 'failed';
  if (result.exitCode === 0 && Object.values(observed).every(test => test.started && test.outcome === 'pass')) status = 'passed';
  if (result.exitCode === 1 && selectedTest && observed[selectedTest].started && observed[selectedTest].outcome === 'fail' && observed[selectedTest].assertion) status = 'reproduced';
  const environment = result.exitCode === 125 || events.some(event => event.Output?.includes('ENVIRONMENT:'));
  if (environment) status = 'environment_blocked';
  return { status, observed, output: (result.stdout + result.stderr).slice(-12_000) };
}

export async function runHarness({ directory, image, label, test, marker, signal }) {
  const name = `repair-qa-${randomUUID()}`;
  const args = ['run', '--rm', '--name', name, '--label', `agent-workflow.repair=${label}`,
    '--network', 'agent-workflow-inventory-lab', '--read-only', '--cap-drop', 'ALL', '--security-opt', 'no-new-privileges',
    '--user', '65532:65532', '--pids-limit', '256', '--memory', '1g', '--cpus', '2',
    '--tmpfs', '/tmp:rw,exec,size=512m,mode=1777',
    '--mount', `type=bind,source=${directory},target=/workspace,readonly`,
    '-e', 'DATABASE_URL=postgres://inventory:lab-only@db:5432/inventory?sslmode=disable',
    '-e', 'REDIS_ADDR=redis:6379', '-e', 'HOME=/tmp', image, 'sh', '-ec',
    'cp -R /opt/go-build /tmp/go-cache; exec go test -mod=readonly -json -count=1 -timeout=30s "$@"', 'qa'];
  if (test) args.push('-run', `^${test}$`);
  try {
    const result = await command('docker', args, { signal, timeout: 120_000 });
    return { ...judgeTestRun(result, test, marker), exitCode: result.exitCode, command: `go test -json -count=1${test ? ` -run ^${test}$` : ''}` };
  } finally {
    await command('docker', ['rm', '-f', name], { timeout: 10_000 }).catch(() => {});
  }
}

export async function removeInterruptedContainers(label) {
  const result = await command('docker', ['ps', '-aq', '--filter', `label=agent-workflow.repair=${label}`], { timeout: 10_000 });
  if (result.exitCode !== 0) throw new Error(result.stderr.trim() || 'Docker is unavailable');
  const ids = result.stdout.trim().split(/\s+/).filter(Boolean);
  if (ids.length) {
    const removed = await command('docker', ['rm', '-f', ...ids], { timeout: 20_000 });
    if (removed.exitCode !== 0) throw new Error(removed.stderr.trim());
  }
}
