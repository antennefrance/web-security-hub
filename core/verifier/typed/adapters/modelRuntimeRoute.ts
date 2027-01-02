import express from 'express';
import { HTTP_STATUS, LIMITS } from '../domain/config';
import { LLAMA_RUNTIME, MANAGED_MODEL, MODEL_LICENSES } from '../domain/modelRuntimeConfig';
import { ModelRuntimeError, downloadBytes, requiredBytes, type ModelRuntimeFailure } from '../domain/modelRuntimePolicy';
import { installModelRuntime, isModelInstalled, removeModelRuntime, supportedAsset } from './modelRuntimeInstall';

export interface ModelRuntimeOperations { install: typeof installModelRuntime; installed: (dataRoot: string) => Promise<boolean>; remove: typeof removeModelRuntime }
const OPERATIONS: ModelRuntimeOperations = { install: installModelRuntime, installed: dataRoot => isModelInstalled(dataRoot), remove: removeModelRuntime };
interface Task { readonly controller: AbortController; received: number; completion: Promise<void> }

/** Authenticated by the parent verifier router. The client chooses only to install, cancel or remove; never a URL or path. */
export function createModelRuntimeRoute(dataRoot: string, inUse: () => boolean, operations: ModelRuntimeOperations = OPERATIONS) {
  const router = express.Router(); const asset = supportedAsset();
  let active: Task | undefined; let removing = false; let failure: ModelRuntimeFailure | null = null; let closing = false;
  const emptyBody = (req: express.Request, res: express.Response): boolean => {
    const body: unknown = req.body;
    if (body && typeof body === 'object' && !Array.isArray(body) && !Object.keys(body).length) return true;
    res.status(HTTP_STATUS.badRequest).json({ error: 'invalid_options' }); return false;
  };
  const busy = (res: express.Response) => { res.status(HTTP_STATUS.conflict).json({ error: 'busy' }); };
  const json = express.json({ limit: LIMITS.jsonPayloadBytes });
  router.get('/', async (_req, res) => {
    res.json({ supported: asset !== null, installed: await operations.installed(dataRoot), installing: Boolean(active), failure, model: MANAGED_MODEL.label, runtime: `llama.cpp ${LLAMA_RUNTIME.version}`,
      receivedBytes: active?.received ?? 0, downloadBytes: asset ? downloadBytes(asset) : 0, requiredBytes: asset ? requiredBytes(asset) : 0, licenses: MODEL_LICENSES });
  });
  // The download can take many minutes, so it continues without the page that started it.
  router.post('/install', json, (req, res) => {
    if (!emptyBody(req, res)) return;
    if (!asset) return void res.status(HTTP_STATUS.conflict).json({ error: 'unsupported' });
    if (active || removing || closing || inUse()) return busy(res);
    const task: Task = { controller: new AbortController(), received: 0, completion: Promise.resolve() }; active = task; failure = null;
    task.completion = operations.install(dataRoot, task.controller.signal, received => { task.received = received; })
      .catch((error: unknown) => { failure = error instanceof ModelRuntimeError ? error.code : 'download'; })
      .finally(() => { active = undefined; });
    res.json({ accepted: true });
  });
  router.post('/cancel', json, (req, res) => { if (!emptyBody(req, res)) return; active?.controller.abort(); res.json({ accepted: true }); });
  router.post('/remove', json, async (req, res) => {
    if (!emptyBody(req, res)) return;
    if (active || removing || closing || inUse()) return busy(res);
    removing = true;
    try { await operations.remove(dataRoot); failure = null; res.json({ installed: false }); }
    catch { res.status(HTTP_STATUS.conflict).json({ error: 'removal_incomplete' }); } finally { removing = false; }
  });
  return { router, async close() { closing = true; active?.controller.abort(); await active?.completion; } };
}
