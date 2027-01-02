import { spawn } from 'node:child_process';
import { rm } from 'node:fs/promises';

/** Supervisor body for a helper process: the parent's stdin pipe closes even if the parent crashes. */
export interface Supervised {
  readonly command: string; readonly args: readonly string[]; readonly cwd: string;
  /** Private session directory, removed once the child has ended. */
  readonly home: string; readonly environment?: NodeJS.ProcessEnv;
  readonly pollMs: number; readonly shutdownMs: number; readonly cleanupRetries: number;
}
export function supervise(options: Supervised): void {
  const child = spawn(options.command, options.args, { cwd: options.cwd, windowsHide: true, stdio: 'ignore', ...(options.environment ? { env: options.environment } : {}) });
  const parentPid = process.ppid;
  let timer: ReturnType<typeof setTimeout> | undefined; let exited = false;
  // A killed Windows parent's anonymous pipe does not always emit EOF promptly.
  // Check only our recorded parent; this probe never signals another process.
  const parentWatch = setInterval(() => { try { process.kill(parentPid, 0); } catch { stop(); } }, options.pollMs);
  parentWatch.unref();
  const stop = () => {
    if (exited || timer) return;
    child.kill('SIGTERM'); timer = setTimeout(() => { if (!exited) child.kill('SIGKILL'); }, options.shutdownMs); timer.unref();
  };
  const done = () => {
    if (exited) return;
    exited = true; clearInterval(parentWatch); if (timer) clearTimeout(timer); process.stdin.destroy();
    void rm(options.home, { recursive: true, force: true, maxRetries: options.cleanupRetries, retryDelay: options.pollMs })
      .then(() => { process.exitCode = 0; }, () => { process.exitCode = 1; });
  };
  child.once('exit', done); child.once('error', done);
  process.stdin.on('close', stop); process.stdin.on('end', stop); process.stdin.on('error', stop); process.stdin.resume();
  process.once('SIGTERM', stop); process.once('SIGINT', stop);
}
