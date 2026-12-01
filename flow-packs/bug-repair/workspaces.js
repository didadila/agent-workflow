import { createHash } from 'node:crypto';
import { chmod, copyFile, mkdir, mkdtemp, readFile, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { command } from './commands.js';

const editable = ['main.go', 'inventory.go'];
const files = [...editable, 'inventory_test.go', 'go.mod', 'go.sum'];
const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');
const exists = async path => { try { await readFile(path); return true; } catch (error) { if (error.code !== 'ENOENT') throw error; return false; } };
const digest = async directory => hash(await Promise.all(files.map(async file => [file, await readFile(join(directory, file), 'utf8')])));

async function makeReadable(directory) {
  for (const file of files) await chmod(join(directory, file), 0o644);
  await chmod(directory, 0o755);
}

export function createWorkspaces({ directory, example, image }) {
  const pin = async entry => hash([image, await digest(example), await readFile(join(example, 'defects', `${entry.id}.patch`), 'utf8')]);
  const runPath = runId => join(directory, runId);
  const baseline = async (runId, entry) => {
    const root = runPath(runId);
    const destination = join(root, 'baseline');
    if (await exists(join(destination, 'go.mod'))) return destination;
    await mkdir(root, { recursive: true, mode: 0o700 });
    const temporary = await mkdtemp(join(root, 'baseline-'));
    try {
      for (const file of files) await copyFile(join(example, file), join(temporary, file));
      const result = await command('patch', ['-p1', '-t', '-F', '0', '-i', join(example, 'defects', `${entry.id}.patch`)], { cwd: temporary, timeout: 10_000 });
      if (result.exitCode !== 0) throw new Error(`Cannot prepare case ${entry.id}: ${result.stderr.trim()}`);
      await makeReadable(temporary);
      await rename(temporary, destination);
      return destination;
    } finally {
      await rm(temporary, { recursive: true, force: true });
    }
  };

  function candidatePath(runId, id) {
    if (!/^[a-f0-9]{64}$/.test(id ?? '')) throw new Error('Invalid candidate identity');
    return join(runPath(runId), id);
  }

  async function candidate(runId, id) {
    const path = candidatePath(runId, id);
    const manifest = JSON.parse(await readFile(join(path, 'manifest.json'), 'utf8'));
    const patch = await readFile(join(path, 'repair.patch'), 'utf8');
    if (manifest.id !== id || await digest(path) !== manifest.digest || hash(patch) !== manifest.patchDigest) {
      throw new Error('Candidate integrity check failed');
    }
    return { path, patch, ...manifest };
  }

  return {
    pin, baseline, digest, candidate,
    async read(runId, entry) {
      const path = await baseline(runId, entry);
      return Object.fromEntries(await Promise.all(editable.map(async file => [file, await readFile(join(path, file), 'utf8')])));
    },
    async propose(runId, entry, id, edits) {
      const previous = candidatePath(runId, id);
      if (await exists(join(previous, 'manifest.json'))) {
        const { path, patch, ...stored } = await candidate(runId, id);
        return stored;
      }
      const base = await baseline(runId, entry);
      const temporary = await mkdtemp(join(runPath(runId), 'candidate-'));
      try {
        for (const file of files) await copyFile(join(base, file), join(temporary, file));
        for (const { file, before, after } of edits) {
          if (!editable.includes(file)) return { accepted: false, reason: 'Only application source is editable' };
          const filename = join(temporary, file);
          const old = await readFile(filename, 'utf8');
          const index = old.indexOf(before);
          if (index < 0 || old.lastIndexOf(before) !== index) return { accepted: false, reason: `The old text must match exactly once in ${file}` };
          const next = old.slice(0, index) + after + old.slice(index + before.length);
          if (next.length > 32_000) return { accepted: false, reason: 'Source size limit exceeded' };
          await writeFile(filename, next);
        }
        const parts = [];
        for (const file of editable) {
          const result = await command('diff', ['-u', '-L', `a/${file}`, '-L', `b/${file}`, join(base, file), join(temporary, file)], { timeout: 10_000 });
          if (![0, 1].includes(result.exitCode)) throw new Error(result.stderr.trim());
          if (result.stdout) parts.push(result.stdout);
        }
        if (!parts.length) return { accepted: false, reason: 'Candidate has no changes' };
        const patch = parts.join('');
        const manifest = { accepted: true, id, digest: await digest(temporary), baselineDigest: await digest(base), patchDigest: hash(patch) };
        await writeFile(join(temporary, 'manifest.json'), JSON.stringify(manifest));
        await writeFile(join(temporary, 'repair.patch'), patch);
        await makeReadable(temporary);
        await rename(temporary, previous);
        return manifest;
      } finally {
        await rm(temporary, { recursive: true, force: true });
      }
    },
    async recoverCandidate(runId, id) {
      if (!await exists(join(candidatePath(runId, id), 'manifest.json'))) return { accepted: false, reason: 'Interrupted before candidate was published. Use a new proposal key.' };
      const { path, patch, ...stored } = await candidate(runId, id);
      return stored;
    }
  };
}
