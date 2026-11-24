import { FrameworkError, assertJSON } from '@agent-workflow/core';

export function checkRevision(current, expectedRevision) {
  const actual = current?.revision ?? null;
  if (actual !== expectedRevision) throw new FrameworkError('REVISION_CONFLICT',
    `Expected revision ${expectedRevision}, received ${actual}`);
}

/** Store protocol: load(id), save(run, expectedRevision), list(). */
export function createMemoryStore() {
  const records = new Map();
  return {
    async load(id) { return structuredClone(records.get(id) ?? null); },
    async save(run, expectedRevision) {
      checkRevision(records.get(run.id), expectedRevision);
      const next = assertJSON({ ...run, revision: (expectedRevision ?? -1) + 1 });
      records.set(run.id, next);
      return structuredClone(next);
    },
    async list() { return structuredClone([...records.values()]); }
  };
}
