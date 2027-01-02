import { execFile, spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { rm } from 'node:fs/promises';
import { setTimeout as delay } from 'node:timers/promises';
import { promisify } from 'node:util';

/** A guardian process started by this program, and the only process it will ever stop. */
const execute = promisify(execFile);
export async function availablePort(host: string): Promise<number> {
  const server = createServer();
  try {
    await new Promise<void>((resolve, reject) => { server.once('error', reject); server.listen(0, host, resolve); });
    const address = server.address(); if (!address || typeof address === 'string') throw Error('No loopback port'); return address.port;
  } finally { await new Promise<void>(resolve => server.close(() => resolve())); }
}
export interface OwnedProcess { readonly ended: boolean; close(): Promise<void> }
export interface OwnedProcessOptions {
  readonly guardian: string; readonly args: readonly string[]; readonly home: string; readonly signal: AbortSignal;
  readonly pollMs: number; readonly shutdownMs: number; readonly cleanupRetries: number;
}
/** Closing ends the guardian's stdin, waits, and only then kills its own process tree; the private home is removed. */
export function startOwnedProcess(options: OwnedProcessOptions): OwnedProcess {
  const child = spawn(process.execPath, [options.guardian, ...options.args], { windowsHide: true, detached: true, stdio: ['pipe', 'ignore', 'ignore'] });
  let ended = false;
  const exit = new Promise<void>(resolve => { const finish = () => { ended = true; resolve(); }; child.once('exit', finish); child.once('error', finish); });
  child.stdin.on('error', () => { /* The guardian already ended. */ });
  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= (async () => {
      options.signal.removeEventListener('abort', cancel);
      if (!ended) child.stdin.end();
      await Promise.race([exit, delay(options.shutdownMs + options.pollMs, undefined, { ref: false })]);
      if (!ended && child.pid) {
        if (process.platform === 'win32') await execute('taskkill.exe', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }).catch(() => {});
        else { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* It already exited. */ } }
        await exit;
      }
      await rm(options.home, { recursive: true, force: true, maxRetries: options.cleanupRetries, retryDelay: options.pollMs });
    })(); return closing;
  };
  const cancel = () => { void close().catch(() => {}); };
  options.signal.addEventListener('abort', cancel, { once: true });
  return { get ended() { return ended; }, close };
}
