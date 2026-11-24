import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { assertJSON, FrameworkError } from '@agent-workflow/core';

export const hash = value => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/** Content-addressed local reference store. Replace put/get with an object-store implementation. */
export function createArtifactStore(directory) {
  return {
    async put(record) {
      const safe = assertJSON(record);
      const id = hash(safe);
      await mkdir(directory, { recursive: true });
      try { await writeFile(join(directory, `${id}.json`), JSON.stringify(safe), { flag: 'wx', mode: 0o600 }); }
      catch (error) { if (error.code !== 'EEXIST') throw error; }
      return { id, uri: `artifact:${id}`, hash: id };
    },
    async get(id) {
      if (!/^[a-f0-9]{64}$/.test(id)) throw new FrameworkError('INVALID_ARTIFACT_ID', 'Invalid artifact id');
      const record = JSON.parse(await readFile(join(directory, `${id}.json`), 'utf8'));
      if (hash(record) !== id) throw new FrameworkError('ARTIFACT_CORRUPTED', 'Artifact content hash mismatch');
      return record;
    }
  };
}
