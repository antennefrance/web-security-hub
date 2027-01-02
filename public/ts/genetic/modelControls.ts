import { ensureSession, object, request } from '../verifier/client.js';
import { get } from '../verifier/view.js';
import { failureText, modelText, type ModelLabel } from './modelLabels.js';

/** Install, cancel and remove the app-managed model. The server owns the download, so it continues if this page closes. */
const API = Object.freeze({ state: '/api/verifier/model-runtime', install: '/api/verifier/model-runtime/install', cancel: '/api/verifier/model-runtime/cancel', remove: '/api/verifier/model-runtime/remove', pollMs: 1_000 });
const BYTES_PER_GB = 1_000_000_000;
let view: Record<string, unknown> | null = null; let phase: 'idle' | 'checking' | 'removing' | 'unavailable' = 'checking'; let timer: ReturnType<typeof setTimeout> | undefined;
const gigabytes = (value: unknown) => `${(Number(value) / BYTES_PER_GB).toFixed(1)} GB`;
export const managedModelReady = (): boolean => view?.installed === true && phase === 'idle';

function statusText(): string {
  if (phase !== 'idle' || !view) return modelText(phase === 'idle' ? 'unavailable' : phase);
  if (view.installing === true) return `${modelText('installing')} ${gigabytes(view.receivedBytes)} / ${gigabytes(view.downloadBytes)}`;
  if (view.supported !== true) return failureText('unsupported') ?? '';
  if (view.installed === true) return modelText('ready');
  return failureText(view.failure) ?? modelText('missing');
}
function licenses(): void {
  const target = get('geneticModelLicenses'); target.replaceChildren(`${modelText('licenses')}: `);
  if (!view || !Array.isArray(view.licenses)) return;
  for (const [index, entry] of (view.licenses as unknown[]).entries()) {
    const license = object(entry); const url = String(license.url); if (!url.startsWith('https://')) continue;
    const link = document.createElement('a'); link.href = url; link.target = '_blank'; link.rel = 'noopener noreferrer'; link.textContent = `${String(license.name)} (${String(license.license)})`;
    target.append(index ? ', ' : '', link);
  }
}
export function renderModel(): void {
  for (const element of document.querySelectorAll<HTMLElement>('[data-mlabel]')) { const key = element.dataset.mlabel; if (key) element.textContent = modelText(key as ModelLabel); }
  get('geneticModelStatus').textContent = statusText();
  get('geneticModelFacts').textContent = view ? `${String(view.model)} · ${String(view.runtime)} · ${modelText('download')} ${gigabytes(view.downloadBytes)} · ${modelText('space')} ${gigabytes(view.requiredBytes)}` : '';
  licenses();
  const installing = view?.installing === true; const installed = view?.installed === true; const idle = phase === 'idle';
  const progress = get('geneticModelProgress'); progress.hidden = !installing;
  if (progress instanceof HTMLProgressElement && installing) { progress.max = Number(view?.downloadBytes) || 1; progress.value = Number(view?.receivedBytes) || 0; }
  get('geneticModelInstall').hidden = installed || installing; get('geneticModelInstall').toggleAttribute('disabled', !idle || view?.supported !== true);
  get('geneticModelCancel').hidden = !installing; get('geneticModelRemove').hidden = !installed; get('geneticModelRemove').toggleAttribute('disabled', !idle);
}
export async function refreshModel(): Promise<void> {
  clearTimeout(timer); timer = undefined;
  try { await ensureSession(); view = await request(API.state); phase = 'idle'; } catch { view = null; phase = 'unavailable'; }
  renderModel();
  if (view?.installing === true) timer = setTimeout(() => { void refreshModel(); }, API.pollMs);
}
async function act(path: string): Promise<void> { try { await ensureSession(); await request(path, {}); } catch { /* The refreshed state explains the result. */ } await refreshModel(); }
get('geneticModelInstall').addEventListener('click', () => { void act(API.install); });
get('geneticModelCancel').addEventListener('click', () => { void act(API.cancel); });
get('geneticModelRemove').addEventListener('click', () => { if (!window.confirm(modelText('confirmRemove'))) return; phase = 'removing'; renderModel(); void act(API.remove); });
window.addEventListener('pagehide', () => { clearTimeout(timer); });
