import { spawn } from 'node:child_process';

/** Explicit, shell-free binding to a discovered Aone read tool. Never accepts arbitrary commands. */
export function createAoneReadProvider({ id, server, tool, timeout = 60000 }) {
  return { id, version: '1', effect: 'read', async execute(input) {
    const raw = await new Promise((resolve, reject) => {
      const child = spawn('a1', ['mcp', 'call-tool', `${server}::${tool}`, '-', '--json'], { stdio: ['pipe', 'pipe', 'pipe'] });
      let output = ''; let errorText = '';
      const timer = setTimeout(() => { child.kill(); reject(new Error('Aone read timeout')); }, timeout);
      child.stdout.on('data', data => { output += data; });
      child.stderr.on('data', data => { errorText += data; });
      child.on('error', error => { clearTimeout(timer); reject(error); });
      child.on('close', code => { clearTimeout(timer); code === 0 ? resolve(output) : reject(new Error(`Aone read failed (${code}): ${errorText.slice(0,300)}`)); });
      child.stdin.end(JSON.stringify(input));
    });
    const response = JSON.parse(raw);
    if (response.isError) throw new Error('MCP reported a tool error');
    const text = response.content?.filter(item => item.type === 'text').map(item => item.text).join('\n');
    let payload;
    try { payload = JSON.parse(text); } catch { payload = { content: text }; }
    if (payload.success === false) {
      const error = new Error(payload.message ?? 'Aone business request failed');
      error.code = payload.code ?? 'AONE_BUSINESS_ERROR';
      throw error;
    }
    return payload;
  } };
}
