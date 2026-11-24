import { mkdir, readFile, rename, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { assert, assertJSON } from '@agent-workflow/core';
import { checkRevision } from './index.js';

/** Single-process reference adapter. Distributed stores must implement atomic CAS and leases. */
export function createFileStore(directory) {
  let queue = Promise.resolve();
  const path = id => {
    assert(/^[a-zA-Z0-9_-]+$/.test(id), 'Invalid run id');
    return join(directory, `${id}.json`);
  };
  const load = async id => {
    try { return JSON.parse(await readFile(path(id), 'utf8')); }
    catch (error) { if (error.code === 'ENOENT') return null; throw error; }
  };
  return {
    load,
    save(run, expectedRevision) {
      const operation = queue.then(async () => {
        await mkdir(directory, { recursive: true });
        checkRevision(await load(run.id), expectedRevision);
        const next = assertJSON({ ...run, revision: (expectedRevision ?? -1) + 1 });
        const destination = path(run.id);
        const temp = `${destination}.${randomUUID()}.tmp`;
        await writeFile(temp, JSON.stringify(next, null, 2), { flag: 'wx', mode: 0o600 });
        await rename(temp, destination);
        return next;
      });
      queue = operation.catch(() => {});
      return operation;
    },
    async list() {
      await mkdir(directory, { recursive: true });
      const files = await readdir(directory);
      return Promise.all(files.filter(x => x.endsWith('.json')).map(x => load(x.slice(0, -5))));
    }
  };
}
