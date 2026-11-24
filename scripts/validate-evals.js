import { readFile } from 'node:fs/promises';
import assert from 'node:assert/strict';
const evals = JSON.parse(await readFile('evals/evals.json', 'utf8'));
const ids = new Set();
for (const item of evals.cases) {
  assert.ok(item.id && item.stage && item.prompt && item.expectations.length);
  assert.ok(!ids.has(item.id)); ids.add(item.id);
}
console.log(`Valid project eval definitions: ${ids.size} cases; model evaluation has not been executed.`);
