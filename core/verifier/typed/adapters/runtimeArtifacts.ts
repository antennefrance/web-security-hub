import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { createReadStream } from 'node:fs';
import { open } from 'node:fs/promises';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { PinnedArtifact } from '../domain/modelRuntimeConfig';

/** Downloading, checking and unpacking pinned release files; shared by the optional ZAP and model environments. */
const execute = promisify(execFile);
export class ChecksumError extends Error {}
export interface DownloadOptions {
  readonly maximumBytes: number; readonly fileMode: number;
  /** Ends a transfer that stops sending data for this long. */
  readonly idleMs?: number;
  readonly onBytes?: (bytes: number) => void; readonly fetcher?: typeof fetch;
}
export async function digest(file: string, signal?: AbortSignal): Promise<string> {
  const hash = createHash('sha256');
  for await (const bytes of createReadStream(file, signal ? { signal } : {})) hash.update(bytes as Buffer);
  return hash.digest('hex');
}
/** Writes the file while hashing it; any other length or digest than the pinned one is an error. */
export async function download(asset: PinnedArtifact, file: string, parent: AbortSignal, options: DownloadOptions): Promise<void> {
  const idle = new AbortController();
  const signal = AbortSignal.any([parent, idle.signal]);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const alive = () => { clearTimeout(timer); if (options.idleMs !== undefined) timer = setTimeout(() => { idle.abort(Error('Runtime download stalled')); }, options.idleMs); };
  try {
    alive();
    const response = await (options.fetcher ?? fetch)(asset.url, { signal });
    if (!response.ok || !response.body || asset.bytes > options.maximumBytes) throw Error('Runtime download failed');
    const reader = response.body.getReader(); const hash = createHash('sha256'); let total = 0;
    const handle = await open(file, 'wx', options.fileMode);
    try {
      for (;;) {
        const part = await reader.read(); if (part.done) break; signal.throwIfAborted(); alive();
        total += part.value.byteLength; if (total > asset.bytes) throw new ChecksumError('Runtime download exceeds size');
        hash.update(part.value); await handle.writeFile(part.value); options.onBytes?.(part.value.byteLength);
      }
      if (total !== asset.bytes || hash.digest('hex') !== asset.sha256) throw new ChecksumError('Runtime checksum mismatch');
    } finally { await reader.cancel().catch(() => {}); await handle.close(); }
  } finally { clearTimeout(timer); }
}
/** Windows ships bsdtar, which reads zip archives and exits non-zero on any extraction error. */
const WINDOWS_TAR = ['System32', 'tar.exe'] as const;
const windowsTar = (): string => join(process.env.SystemRoot ?? 'C:\\Windows', ...WINDOWS_TAR);
export async function extract(archive: string, destination: string, signal: AbortSignal, timeout: number): Promise<void> {
  if (archive.endsWith('.tar.gz')) await execute('tar', ['-xzf', archive, '-C', destination], { signal, timeout });
  else if (process.platform === 'win32') await execute(windowsTar(), ['-xf', archive, '-C', destination], { signal, timeout, windowsHide: true });
  else await execute('unzip', ['-q', archive, '-d', destination], { signal, timeout });
}
