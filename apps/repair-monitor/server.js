import { createHash, randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { dirname, join, resolve } from 'node:path';
import { createRepairProject } from '../../flow-packs/bug-repair/index.js';
import { command } from '../../flow-packs/bug-repair/commands.js';
import { removeInterruptedContainers } from '../../flow-packs/bug-repair/harness.js';
import { cases } from '../../flow-packs/bug-repair/cases.js';
import { lockMonitor, openQueue } from './queue.js';
import { supervise } from './supervisor.js';
import { findCase, jobView } from './view.js';

const root = fileURLToPath(new URL('../../', import.meta.url));
const state = resolve(process.env.REPAIR_STATE_DIR ?? join(root, '.local/repair-monitor'));
const port = Number(process.env.REPAIR_PORT ?? 4173);
const budget = Number(process.env.REPAIR_BUDGET_MS ?? 420_000);
if (!Number.isInteger(port) || port < 1 || port > 65535 || !Number.isInteger(budget) || budget < 1000 || budget > 3_600_000) {
  throw new Error('Invalid monitor port or task budget');
}

const config = process.env.REPAIR_CONFIG ? resolve(process.env.REPAIR_CONFIG) : null;
const settings = config ? JSON.parse(await readFile(config, 'utf8')) : {};
const draftDirectory = process.env.REPAIR_CODER_DRAFTS ? resolve(process.env.REPAIR_CODER_DRAFTS) : undefined;
const roles = ['coder', 'qa'].map(id => ({ id, engine: id, version: settings.roles?.[id]?.version ?? '1' }));
const skillPaths = Object.fromEntries(roles.flatMap(({ id }) => {
  const skill = settings.roles?.[id]?.skill;
  return skill ? [[id, resolve(dirname(config), skill)]] : [];
}));
const owners = {
  environment: '环境维护', triage: 'QA 分诊', engineering: 'Coder', product: '工单提交人',
  framework: '框架维护', reviewer: '人工评审', ...settings.owners
};
if (!Object.values(owners).every(owner => typeof owner === 'string' && owner.trim())) throw new Error('Invalid owner mapping');

await mkdir(state, { recursive: true, mode: 0o700 });
const unlock = lockMonitor(state);
const queue = openQueue(state);
const tag = process.env.REPAIR_RUNNER_IMAGE ?? 'agent-workflow-inventory-qa:local';
const image = await command('docker', ['image', 'inspect', tag, '--format', '{{.Id}}'], { timeout: 15_000 });
if (image.exitCode !== 0) throw new Error('QA runner image is unavailable. Run npm run repair:prepare first.');
const label = createHash('sha256').update(state).digest('hex').slice(0, 24);
await removeInterruptedContainers(label);

const tokenPath = join(state, 'operator-token');
try { await writeFile(tokenPath, randomBytes(32).toString('hex'), { flag: 'wx', mode: 0o600 }); }
catch (error) { if (error.code !== 'EEXIST') throw error; }
const token = (await readFile(tokenPath, 'utf8')).trim();
const tokenDigest = createHash('sha256').update(token).digest();
function authenticated(request) {
  const supplied = request.headers.authorization ?? '';
  return supplied.startsWith('Bearer ') && timingSafeEqual(tokenDigest, createHash('sha256').update(supplied.slice(7)).digest());
}

let signal;
const project = await createRepairProject({
  root, state, image: image.stdout.trim(), label, roles, skillPaths, draftDirectory, recoveryOwners: owners,
  executable: process.env.REPAIR_CODER_EXECUTABLE ?? settings.coderExecutable ?? 'codex',
  getSignal: () => signal
});
const supervisor = supervise({ queue, project, budget, signalForActive: value => { signal = value; } });
queue.recover();

const publicAssets = new Map(await Promise.all([
  ['/', 'index.html', 'text/html; charset=utf-8'],
  ['/style.css', 'style.css', 'text/css; charset=utf-8'],
  ['/monitor.js', 'monitor.js', 'text/javascript; charset=utf-8']
].map(async ([url, filename, type]) => [url, { content: await readFile(new URL(`public/${filename}`, import.meta.url)), type }])));

function reply(response, status, body, type = 'application/json; charset=utf-8', headers = {}) {
  response.writeHead(status, {
    'Content-Type': type, 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'; frame-ancestors 'none'",
    ...headers
  });
  response.end(type.startsWith('application/json') ? JSON.stringify(body) : body);
}

async function readBody(request) {
  const chunks = [];
  let size = 0;
  for await (const chunk of request.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > 4096) throw Object.assign(new Error('Request exceeds 4096 bytes'), { status: 413 });
    chunks.push(chunk);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')); }
  catch { throw Object.assign(new Error('Expected a JSON object'), { status: 400 }); }
}

const jobPath = /^\/api\/jobs\/([0-9a-f-]{36})(?:\/(patch|retry|cancel))?$/;
const server = createServer({ requestTimeout: 10_000, headersTimeout: 5000 }, async (request, response) => {
  try {
    if (!new Set([`127.0.0.1:${port}`, `localhost:${port}`]).has(request.headers.host)) {
      return reply(response, 403, { error: 'Only the local monitor origin is supported' });
    }
    const url = new URL(request.url, 'http://127.0.0.1');
    const asset = publicAssets.get(url.pathname);
    if (request.method === 'GET' && asset) return reply(response, 200, asset.content, asset.type);
    if (request.method === 'GET' && url.pathname === '/health') return reply(response, 200, { status: 'ok' });
    if (request.method === 'GET' && url.pathname === '/api/cases') return reply(response, 200, cases.map(({ id, title }) => ({ id, title })));
    async function runsByTask() {
      return new Map((await project.runtime.list()).filter(Boolean).map(run => [run.task.id, run]));
    }
    if (request.method === 'GET' && url.pathname === '/api/jobs') {
      const runs = await runsByTask();
      return reply(response, 200, queue.list().map(job => jobView(job, runs.get(job.id), { owners })));
    }
    if (request.method === 'POST' && !authenticated(request)) return reply(response, 401, { error: 'Operator token required' });
    if (request.method === 'POST' && url.pathname === '/api/jobs') {
      const { caseId, submission } = await readBody(request) ?? {};
      const entry = findCase(caseId);
      if (!entry || typeof submission !== 'string' || !/^[\w:.-]{1,100}$/.test(submission)) {
        return reply(response, 400, { error: 'Known caseId and stable submission ID required' });
      }
      const result = queue.submit(caseId, submission, await project.workspace.pin(entry));
      if (result.conflict) return reply(response, 409, { error: 'Submission conflicts with an existing job', id: result.job.id });
      supervisor.tick();
      return reply(response, result.created ? 202 : 200, { id: result.job.id, status: result.job.status });
    }
    const match = jobPath.exec(url.pathname);
    if (!match) return reply(response, 404, { error: 'Not found' });
    const [, id, action] = match;
    const job = queue.get(id);
    if (!job) return reply(response, 404, { error: 'Job not found' });
    if (request.method === 'GET' && !action) {
      return reply(response, 200, jobView(job, (await runsByTask()).get(id), { detail: true, owners }));
    }
    if (request.method === 'GET' && action === 'patch') {
      if (job.status !== 'review_ready') return reply(response, 409, { error: 'Patch is not ready for review' });
      const run = await project.runtime.get(job.run_id);
      const candidate = await project.workspace.candidate(run.id, run.outputs.repair.versionRefs.code);
      if (candidate.digest !== run.outputs.verify.versionRefs.code) throw new Error('Patch does not match verified candidate');
      return reply(response, 200, candidate.patch, 'text/plain; charset=utf-8', {
        'Content-Disposition': `attachment; filename="${job.case_id}.patch"`
      });
    }
    if (request.method === 'POST' && action === 'retry') {
      const { reason } = await readBody(request) ?? {};
      if (typeof reason !== 'string' || !reason.trim() || reason.length > 500) return reply(response, 400, { error: 'Retry reason required' });
      if (!queue.retry(id, reason.trim())) return reply(response, 409, { error: 'Job cannot be retried' });
      supervisor.tick();
      return reply(response, 202, { id, status: 'queued' });
    }
    if (request.method === 'POST' && action === 'cancel') {
      return supervisor.cancel(id) ? reply(response, 202, { id, status: 'cancelling' })
        : reply(response, 409, { error: 'Job cannot be cancelled' });
    }
    return reply(response, 404, { error: 'Not found' });
  } catch (error) {
    if (!error.status) console.error('Monitor request failed', error);
    if (!response.headersSent) reply(response, error.status ?? 500, { error: error.status ? error.message : 'Monitor request failed' });
    else response.destroy();
  }
});

const timer = setInterval(() => supervisor.tick(), 1000);
server.listen(port, '127.0.0.1', () => {
  console.log(`Repair monitor http://127.0.0.1:${port}  |  state ${state}`);
  supervisor.tick();
});
async function shutdown() {
  clearInterval(timer);
  const closed = new Promise(resolve => server.close(resolve));
  await Promise.all([closed, supervisor.stop()]);
  queue.close();
  unlock();
}
process.once('SIGINT', shutdown);
process.once('SIGTERM', shutdown);
