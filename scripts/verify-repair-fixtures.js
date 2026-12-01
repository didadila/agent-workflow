import assert from 'node:assert/strict';
import { mkdir, mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cases } from '../flow-packs/bug-repair/cases.js';
import { command } from '../flow-packs/bug-repair/commands.js';
import { runHarness } from '../flow-packs/bug-repair/harness.js';
import { createWorkspaces } from '../flow-packs/bug-repair/workspaces.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const example = join(root, 'examples/go-inventory');
const local = join(root, '.local');
await mkdir(local, { recursive: true });
const directory = await mkdtemp(join(local, 'fixture-check-'));
try {
  const result = await command('docker', ['image', 'inspect', 'agent-workflow-inventory-qa:local', '--format', '{{.Id}}']);
  assert.equal(result.exitCode, 0, result.stderr);
  const image = result.stdout.trim();
  const workspace = createWorkspaces({ directory, example, image });
  const healthy = await runHarness({ directory: example, image, label: 'fixture-check' });
  assert.equal(healthy.status, 'passed', healthy.output);
  console.log('Healthy application: four regression tests passed');
  for (const entry of cases) {
    const faulty = await workspace.baseline(entry.id, entry);
    const proof = await runHarness({ directory: faulty, image, label: 'fixture-check', test: entry.test, marker: entry.marker });
    assert.equal(proof.status, 'reproduced', proof.output);
    console.log(`${entry.id}: ${entry.test} reached ${entry.marker}`);
  }
} finally {
  await rm(directory, { recursive: true, force: true });
}
