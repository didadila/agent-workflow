import { spawn } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { createWriteStream } from 'node:fs';

/** Real, separate Agent invocations. Mutations must be requested through injected tools. */
export function createCodexEngine({ workspace, logDirectory, executable = 'codex', timeout = 180000, maxTurns = 8, ephemeral = false }) {
  return { id: 'codex-cli', version: '3', async execute(request, context) {
    const { signal } = context;
    signal?.throwIfAborted();
    const directory = join(logDirectory, context.runId, request.nodeId, `${context.visit ?? 0}-${randomUUID()}`);
    await mkdir(directory, { recursive: true, mode: 0o700 });
    const history = [];
    for (let turn = 0; turn < maxTurns; turn++) {
      signal?.throwIfAborted();
      const prefix = join(directory, `turn-${turn}`);
      const prompt = `You are a workflow worker, not the orchestrator. Never approve human gates.\n` +
        `A passed task result means its artifacts are ready for the configured next node. Only an actual configured approval node is a human gate. Never invent approvers or extra manual review; when no further action is required, nextActions is empty. Do NOT block a stage merely because a following approval is pending. Block only for genuinely missing facts or evidence and list them precisely.\n` +
        `Sandbox is read-only. Request ALL project mutations and verification commands using toolCalls.\n` +
        `Return ONLY JSON, either {"toolCalls":[{"name":"logical.name","input":{},"key":"stable-key"}]} or ` +
        `{"result":{"status":"passed|failed|blocked","simulated":false,"artifacts":{},"checks":{},"evidenceRefs":[],"gaps":[],"versionRefs":{}}}.\n` +
        `Do not invent command results or evidence. Every passed check must cite observed evidence.\n` +
        `If request.assessmentContract exists, include result.assessment with every field shown. For inspection criteria include assessment if its responseContract requires it. Record checked scope, concrete observed facts, evidence, rationale, counterexamples actually run or explicitly not_run, limitations and owned next actions. A pass must not be just "no issues". Do not expose private chain-of-thought; provide concise evidence-based judgment.\n` +
        `request.attempt identifies a recovery execution. Use attempt-specific keys for fresh reads/verification; keep stable write keys for unchanged writes. Never repeat a write with uncertain result.\n` +
        `request.previousCandidate is rejected diagnostic context, not approved evidence. Correct the specific feedback and re-run required verification; never treat a previous passed claim as acceptance.\n` +
        `history contains YOUR already completed tool calls and real results for this execution. These satisfy instructions to read or verify; do not repeat a satisfied call merely because the Skill says to call it. Once the required facts are observed, return the final result.\n` +
        `Evidence MUST use JSON pointers: request#/input/title or call:RECEIPT_ID#/output/path (escape ~ as ~0 and / as ~1 in keys). Tool history includes evidenceRef with the receipt ID. Never use history[n] references, file paths, or invented receipts. Tool receipts can also be found in request.evidenceCatalog. Each rubric requiredTools entry must be called by YOU in this inspection and cited, not inherited from its author.\n` +
        `For producer results, checks is an object mapping EVERY stage.checks name to a JSON boolean, never a nested object or string. Put explanations inside artifacts. artifacts must match stage.artifactSchema. evidenceRefs and gaps are string arrays; versionRefs is an object. Use versionRefs.code for the exact codeVersion returned by the workspace snapshot, not versionRefs.codeVersion. Preserve required upstream version references. Tool keys deduplicate calls: use a new key for a changed file or fresh observation; never reuse a key with changed input.\n` +
        (request.responseContract ? `For the FINAL result use request.responseContract instead of the generic result shape. Apply request.rubric.prompt exactly.\n` : '') +
        JSON.stringify({ request, history });
      await writeFile(`${prefix}.prompt.txt`, prompt, { mode: 0o600 });
      await context.emit?.('agent.turn.started', { turn, tracePrefix: prefix });
      await new Promise((resolve, reject) => {
        const child = spawn(executable, ['exec', ...(ephemeral ? ['--ephemeral'] : []), '--ignore-user-config', '--skip-git-repo-check', '--sandbox', 'read-only',
          '--json', '--cd', workspace, '--output-last-message', `${prefix}.response.txt`, '-'], { stdio: ['pipe', 'pipe', 'pipe'] });
        let stdout = '', stderr = '', timedOut = false, rateLimited = false, force;
        const trace = createWriteStream(`${prefix}.events.jsonl`, { mode: 0o600 });
        const stop = () => {
          if (force) return;
          child.kill('SIGTERM');
          force = setTimeout(() => child.kill('SIGKILL'), 2000);
        };
        trace.on('error', error => { stop(); reject(error); });
        const timer = setTimeout(() => { timedOut = true; stop(); }, timeout);
        signal?.addEventListener('abort', stop, { once: true });
        if (signal?.aborted) stop();
        child.stdout.on('data', chunk => { stdout += chunk; trace.write(chunk); });
        child.stderr.on('data', chunk => {
          stderr += chunk;
          if (/retrying sampling request .* in (?:[1-9]\d{1,}|\d{3,})(?:\.\d+)?s\).*last status: 429/.test(stderr)) {
            rateLimited = true;
            stop();
          }
        });
        child.on('error', error => { clearTimeout(timer); reject(error); });
        child.on('close', async code => {
          clearTimeout(timer);
          clearTimeout(force);
          signal?.removeEventListener('abort', stop);
          try {
            await new Promise(resolve => trace.end(resolve));
            await writeFile(`${prefix}.events.jsonl`, stdout, { mode: 0o600 });
            await writeFile(`${prefix}.stderr.txt`, stderr, { mode: 0o600 });
            if (signal?.aborted) reject(signal.reason);
            else if (rateLimited) reject(Object.assign(new Error('Codex provider returned HTTP 429 and requested a long retry delay'), { code: 'AGENT_RATE_LIMITED' }));
            else if (timedOut) { const error = new Error(`Agent exceeded ${timeout}ms. Inspect ${prefix}.events.jsonl`); error.code = 'AGENT_TIMEOUT'; reject(error); }
            else code === 0 ? resolve() : reject(new Error(`Agent process failed: ${code}. Inspect ${prefix}.stderr.txt`));
          } catch (error) { reject(error); }
        });
        child.stdin.on('error', () => {}); // The exit handler reports early child termination.
        child.stdin.end(prompt);
      });
      const text = (await readFile(`${prefix}.response.txt`, 'utf8')).trim().replace(/^```(?:json)?\s*/, '').replace(/\s*```$/, '');
      await context.emit?.('agent.turn.completed', { turn, tracePrefix: prefix });
      const response = JSON.parse(text);
      if (request.responseContract && response.status && Array.isArray(response.criteria) && !response.toolCalls) return response;
      if (response.result && !response.toolCalls) {
        if (!request.responseContract && (!response.result.checks || Object.values(response.result.checks).some(value => typeof value !== 'boolean'))) {
          history.push({ invalidResponse: response.result, validationError: 'checks values MUST be JSON boolean true or false. Re-evaluate each check; do not coerce strings or objects. Return the corrected result without repeating completed calls.' });
          continue;
        }
        return response.result;
      }
      if (!Array.isArray(response.toolCalls) || !response.toolCalls.length) throw new Error('Agent returned no result or tool calls');
      for (const call of response.toolCalls) {
        const output = await context.call(call.name, call.input, { key: call.key });
        const receipt = context.evidence?.().findLast(record => record.key === call.key || record.key.endsWith(`:${call.key}`));
        history.push({ call, output, ...(receipt ? { evidenceRef: `call:${receipt.id}#/output` } : {}) });
      }
    }
    throw new Error('Agent tool-turn budget exhausted');
  } };
}
