import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { resolve } from 'node:path';

const base = `http://127.0.0.1:${process.env.REPAIR_PORT ?? 4173}`;
const state = resolve(process.env.REPAIR_STATE_DIR ?? fileURLToPath(new URL('../../.local/repair-monitor', import.meta.url)));
const [command, id, ...args] = process.argv.slice(2);

async function request(path, body) {
  const options = { signal: AbortSignal.timeout(10_000) };
  if (body !== undefined) {
    const token = await readFile(resolve(state, 'operator-token'), 'utf8');
    Object.assign(options, {
      method: 'POST', headers: { authorization: `Bearer ${token.trim()}`, 'content-type': 'application/json' }, body: JSON.stringify(body)
    });
  }
  const response = await fetch(base + path, options);
  if (!response.ok) throw new Error(`${response.status}: ${(await response.json()).error}`);
  return response.headers.get('content-type').startsWith('text/plain') ? response.text() : response.json();
}

try {
  let result;
  switch (command) {
    case 'seed': {
      const cases = await request('/api/cases');
      result = [];
      for (const entry of cases) result.push(await request('/api/jobs', { caseId: entry.id, submission: `lab:${entry.id}` }));
      break;
    }
    case 'submit':
      result = await request('/api/jobs', { caseId: id, submission: args[0] ?? randomUUID() });
      break;
    case 'list':
      result = await request('/api/jobs');
      break;
    case 'inspect':
      result = await request(`/api/jobs/${id}`);
      break;
    case 'patch':
      process.stdout.write(await request(`/api/jobs/${id}/patch`));
      break;
    case 'retry':
      result = await request(`/api/jobs/${id}/retry`, { reason: args.join(' ') });
      break;
    case 'cancel':
      result = await request(`/api/jobs/${id}/cancel`, {});
      break;
    default:
      console.log('Commands: seed, submit CASE [SUBMISSION], list, inspect JOB, patch JOB, retry JOB REASON, cancel JOB');
  }
  if (result !== undefined) console.log(JSON.stringify(result, null, 2));
} catch (error) {
  console.error(error.message, error.cause?.code ?? '');
  process.exitCode = 1;
}
