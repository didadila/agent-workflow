import { spawn } from 'node:child_process';

export function command(file, args, { cwd, signal, timeout = 60_000 } = {}) {
  return new Promise((resolve, reject) => {
    signal?.throwIfAborted();
    const child = spawn(file, args, { cwd, stdio: ['ignore', 'pipe', 'pipe'] });
    let stdout = '';
    let stderr = '';
    let stopped;
    let force;
    function stop(error) {
      if (stopped) return;
      stopped = error;
      child.kill('SIGTERM');
      force = setTimeout(() => child.kill('SIGKILL'), 2000);
    }
    const cancel = () => stop(signal.reason);
    const timer = setTimeout(() => stop(Object.assign(new Error(`${file} timed out after ${timeout} ms`), { code: 'COMMAND_TIMEOUT' })), timeout);
    signal?.addEventListener('abort', cancel, { once: true });
    if (signal?.aborted) cancel();
    child.stdout.on('data', chunk => {
      stdout += chunk;
      if (stdout.length > 512_000) stop(Object.assign(new Error('Command output limit exceeded'), { code: 'OUTPUT_LIMIT' }));
    });
    child.stderr.on('data', chunk => {
      stderr += chunk;
      if (stderr.length > 512_000) stop(Object.assign(new Error('Command output limit exceeded'), { code: 'OUTPUT_LIMIT' }));
    });
    child.once('error', error => { stopped ??= error; });
    child.once('close', (exitCode, exitSignal) => {
      clearTimeout(timer);
      clearTimeout(force);
      signal?.removeEventListener('abort', cancel);
      if (stopped) reject(stopped);
      else resolve({ exitCode, exitSignal, stdout, stderr });
    });
  });
}
