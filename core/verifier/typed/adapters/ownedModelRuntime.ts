import { randomBytes } from 'node:crypto';
import { chmod, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { MODEL_RUNTIME } from '../domain/modelRuntimeConfig';
import { ModelRuntimeError, assertUsableMachine } from '../domain/modelRuntimePolicy';
import type { LlmProvider } from '../domain/llmTypes';
import { createOwnedProvider } from './llmProviders';
import { thisMachine, verifyModelInstallation } from './modelRuntimeInstall';
import { availablePort, startOwnedProcess, type OwnedProcess } from './ownedProcess';
import { privateDirectory } from './privateDirectory';

export interface OwnedModel { readonly provider: LlmProvider; readonly endpoint: string; close(): Promise<void> }
/** True only for the server this call started: it knows the fresh key and answers with the fresh alias. */
async function isReady(endpoint: string, key: string, alias: string, signal: AbortSignal): Promise<boolean> {
  const bounded = AbortSignal.any([signal, AbortSignal.timeout(MODEL_RUNTIME.probeMs)]);
  const health = await fetch(endpoint + MODEL_RUNTIME.endpoints.health, { signal: bounded, redirect: 'error' }); await health.body?.cancel();
  if (!health.ok) return false;
  const response = await fetch(endpoint + MODEL_RUNTIME.endpoints.models, { signal: bounded, redirect: 'error', headers: { authorization: `Bearer ${key}` } });
  const body: unknown = response.ok ? await response.json() : null;
  const models: unknown = body && typeof body === 'object' && 'data' in body ? body.data : null;
  return Array.isArray(models) && models.some((entry: unknown) => !!entry && typeof entry === 'object' && 'id' in entry && entry.id === alias);
}
let running = false;
/** One managed model at a time: a second copy could exhaust the machine's memory. */
export async function startOwnedModel(dataRoot: string, signal: AbortSignal): Promise<OwnedModel> {
  assertUsableMachine(thisMachine());
  if (running) throw new ModelRuntimeError('busy');
  running = true;
  let owned: OwnedProcess | undefined; let home: string | undefined;
  const release = async () => { try { if (owned) await owned.close(); else if (home) await rm(home, { recursive: true, force: true }); } finally { running = false; } };
  try {
    const installation = await verifyModelInstallation(dataRoot, signal); if (!installation) throw new ModelRuntimeError('not_installed');
    const parent = await privateDirectory(dataRoot, ['artifacts', 'private', 'model']);
    home = await mkdtemp(join(parent, 'session-')); await chmod(home, MODEL_RUNTIME.directoryMode);
    const key = randomBytes(MODEL_RUNTIME.keyBytes).toString('hex'); const alias = `wsh-${randomBytes(MODEL_RUNTIME.aliasBytes).toString('hex')}`;
    const keyFile = join(home, 'api-key'); await writeFile(keyFile, key + '\n', { mode: MODEL_RUNTIME.fileMode, flag: 'wx' });
    const port = await availablePort(MODEL_RUNTIME.host); const endpoint = `http://${MODEL_RUNTIME.host}:${port}`;
    signal.throwIfAborted();
    owned = startOwnedProcess({ guardian: join(__dirname, 'modelGuardian.js'), args: [installation.server, installation.model, home, keyFile, alias, String(port)], home, signal,
      pollMs: MODEL_RUNTIME.pollMs, shutdownMs: MODEL_RUNTIME.shutdownMs, cleanupRetries: MODEL_RUNTIME.cleanupRetries });
    const deadline = Date.now() + MODEL_RUNTIME.startupMs;
    while (Date.now() < deadline) {
      signal.throwIfAborted();
      // Too little memory and a broken model both end the process while it loads.
      if (owned.ended) throw new ModelRuntimeError('start');
      if (await isReady(endpoint, key, alias, signal).catch(() => false)) return { provider: createOwnedProvider(endpoint, alias, key), endpoint, close: release };
      await delay(MODEL_RUNTIME.pollMs, undefined, { signal });
    }
    throw new ModelRuntimeError('start');
  } catch (error: unknown) {
    await release();
    throw error instanceof ModelRuntimeError ? error : new ModelRuntimeError(signal.aborted ? 'cancelled' : 'start');
  }
}
