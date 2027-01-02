import { execFile } from 'node:child_process';
import { constants } from 'node:fs';
import { chmod, lstat, mkdir, mkdtemp, open, readdir, readlink, rename, rm, statfs, writeFile } from 'node:fs/promises';
import { totalmem } from 'node:os';
import { join, relative, sep } from 'node:path';
import { promisify } from 'node:util';
import { MANAGED_MODEL, MODEL_RUNTIME, type PinnedArtifact } from '../domain/modelRuntimeConfig';
import { ModelRuntimeError, assertEnoughSpace, assertUsableMachine, runtimeAsset, type Machine } from '../domain/modelRuntimePolicy';
import { assertNotLinked } from './linkGuard';
import { privateDirectory } from './privateDirectory';
import { ChecksumError, digest, download, extract } from './runtimeArtifacts';

const execute = promisify(execFile);
const RECEIPT = 'installed.json'; const RUNTIME_FOLDER = 'runtime'; const STAGE_PREFIX = '.model-install-';
export interface ModelInstallation { readonly server: string; readonly model: string }
/** Every unpacked runtime file with its digest, so a changed or added library is noticed before it is run. */
interface Receipt { readonly version: string; readonly platform: string; readonly arch: string; readonly files: Readonly<Record<string, string>> }
export interface InstallPorts { readonly machine: Machine; readonly fetcher?: typeof fetch; readonly availableBytes: (directory: string) => Promise<number>; readonly probe: (server: string, signal: AbortSignal) => Promise<void> }

export const thisMachine = (): Machine => ({ platform: process.platform, arch: process.arch, totalMemoryBytes: totalmem() });
const defaultPorts = (): InstallPorts => ({
  machine: thisMachine(),
  availableBytes: async directory => { const info = await statfs(directory); return info.bavail * info.bsize; },
  probe: async (server, signal) => { await execute(server, ['--version'], { signal, timeout: MODEL_RUNTIME.versionCheckMs, windowsHide: true }); },
});
export const modelRuntimeRoot = (dataRoot: string): string => join(dataRoot, '.runtime', MODEL_RUNTIME.installationVersion);
const serverName = (platform: string): string => platform === 'win32' ? 'llama-server.exe' : 'llama-server';

async function manifest(root: string, signal?: AbortSignal): Promise<Record<string, string>> {
  const files: Record<string, string> = {};
  async function visit(directory: string): Promise<void> {
    for (const entry of (await readdir(directory, { withFileTypes: true })).sort((left, right) => left.name < right.name ? -1 : 1)) {
      const path = join(directory, entry.name); const key = relative(root, path).split(sep).join('/');
      if (entry.isDirectory()) await visit(path);
      else if (entry.isSymbolicLink()) {
        // Release archives link library versions to a neighbour; anything else could leave the folder.
        const target = await readlink(path); if (/[\\/]/.test(target) || target === '..') throw Error('Unexpected link in runtime');
        files[key] = `link:${target}`;
      } else if (entry.isFile()) files[key] = await digest(path, signal);
      else throw Error('Unexpected file in runtime');
    }
  }
  await visit(root); return files;
}
/** Checks and reads through one handle, so the file cannot be exchanged in between. */
async function readReceiptFile(file: string): Promise<unknown> {
  const handle = await open(file, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    await assertNotLinked(file, 'Unsafe model receipt'); const info = await handle.stat();
    return info.isFile() && info.size <= MODEL_RUNTIME.receiptBytes ? JSON.parse(await handle.readFile('utf8')) as unknown : null;
  } finally { await handle.close(); }
}
async function readReceipt(home: string, machine: Machine): Promise<Receipt | null> {
  for (const directory of [home, join(home, RUNTIME_FOLDER)]) if (!(await lstat(directory)).isDirectory()) return null;
  const raw = await readReceiptFile(join(home, RECEIPT));
  if (!raw || typeof raw !== 'object' || !('version' in raw) || !('platform' in raw) || !('arch' in raw) || !('files' in raw) ||
      raw.version !== MODEL_RUNTIME.installationVersion || raw.platform !== machine.platform || raw.arch !== machine.arch || !raw.files || typeof raw.files !== 'object') return null;
  const files: Record<string, string> = {};
  for (const [name, value] of Object.entries(raw.files)) { if (typeof value !== 'string') return null; files[name] = value; }
  return { version: MODEL_RUNTIME.installationVersion, platform: machine.platform, arch: machine.arch, files };
}
/** Quick look for the screen: the receipt and the model's size. Starting always runs the full check. */
export async function isModelInstalled(dataRoot: string, machine: Machine = thisMachine()): Promise<boolean> {
  const home = modelRuntimeRoot(dataRoot);
  try {
    const model = await lstat(join(home, MANAGED_MODEL.file.name));
    return model.isFile() && model.size === MANAGED_MODEL.file.bytes && await readReceipt(home, machine) !== null;
  } catch { return false; }
}
/** Full integrity check of the model and every runtime file against the installation receipt. */
export async function verifyModelInstallation(dataRoot: string, signal?: AbortSignal, machine: Machine = thisMachine(), model: PinnedArtifact = MANAGED_MODEL.file): Promise<ModelInstallation | null> {
  const home = modelRuntimeRoot(dataRoot); const runtime = join(home, RUNTIME_FOLDER); const modelFile = join(home, model.name);
  try {
    const receipt = await readReceipt(home, machine); if (!receipt) return null;
    const actual = await manifest(runtime, signal); const names = Object.keys(actual);
    if (names.length !== Object.keys(receipt.files).length || names.some(name => actual[name] !== receipt.files[name])) return null;
    const server = names.find(name => name.split('/').pop() === serverName(machine.platform)); if (!server || actual[server]?.startsWith('link:')) return null;
    if (!(await lstat(modelFile)).isFile() || await digest(modelFile, signal) !== model.sha256) return null;
    return { server: join(runtime, ...server.split('/')), model: modelFile };
  } catch { signal?.throwIfAborted(); return null; }
}
function classify(error: unknown, signal: AbortSignal): ModelRuntimeError {
  if (error instanceof ModelRuntimeError) return error;
  if (signal.aborted) return new ModelRuntimeError('cancelled');
  return new ModelRuntimeError(error instanceof ChecksumError ? 'checksum' : 'download');
}
/** Downloads into a private staging folder and moves it into place only after every check has passed. */
export async function installModelRuntime(dataRoot: string, parent: AbortSignal, onProgress: (receivedBytes: number) => void = () => {}, overrides: Partial<InstallPorts> = {}, model: PinnedArtifact = MANAGED_MODEL.file, pinned?: PinnedArtifact): Promise<void> {
  const ports = { ...defaultPorts(), ...overrides };
  const usable = assertUsableMachine(ports.machine); const asset = pinned ?? usable;
  const directory = await privateDirectory(dataRoot, ['.runtime']);
  // A crash can leave a large partial download behind; only this program's staging folders are removed.
  for (const name of await readdir(directory)) if (name.startsWith(STAGE_PREFIX)) await rm(join(directory, name), { recursive: true, force: true });
  assertEnoughSpace(asset, await ports.availableBytes(directory));
  const signal = AbortSignal.any([parent, AbortSignal.timeout(MODEL_RUNTIME.installMs)]);
  const stage = await mkdtemp(join(directory, STAGE_PREFIX)); await chmod(stage, MODEL_RUNTIME.directoryMode);
  try {
    let received = 0;
    const options = { fileMode: MODEL_RUNTIME.fileMode, idleMs: MODEL_RUNTIME.idleMs, onBytes: (bytes: number) => { received += bytes; onProgress(received); }, ...(ports.fetcher ? { fetcher: ports.fetcher } : {}) };
    const archive = join(stage, asset.name); const runtime = join(stage, RUNTIME_FOLDER);
    await download(asset, archive, signal, { ...options, maximumBytes: asset.bytes });
    await mkdir(runtime, { mode: MODEL_RUNTIME.directoryMode });
    await extract(archive, runtime, signal, MODEL_RUNTIME.versionCheckMs); await rm(archive);
    const files = await manifest(runtime, signal);
    const server = Object.keys(files).find(name => name.split('/').pop() === serverName(ports.machine.platform));
    if (!server) throw new ModelRuntimeError('verification');
    // Run the small program before fetching the large model, so a machine that cannot run it finds out early.
    try { await ports.probe(join(runtime, ...server.split('/')), signal); } catch { signal.throwIfAborted(); throw new ModelRuntimeError('verification'); }
    await download(model, join(stage, model.name), signal, { ...options, maximumBytes: model.bytes });
    const receipt: Receipt = { version: MODEL_RUNTIME.installationVersion, platform: ports.machine.platform, arch: ports.machine.arch, files };
    await writeFile(join(stage, RECEIPT), JSON.stringify(receipt), { mode: MODEL_RUNTIME.fileMode, flag: 'wx' });
    signal.throwIfAborted();
    const home = modelRuntimeRoot(dataRoot); await rm(home, { recursive: true, force: true }); await rename(stage, home);
  } catch (error: unknown) { throw classify(error, parent); }
  finally { await rm(stage, { recursive: true, force: true }); }
}
export async function removeModelRuntime(dataRoot: string): Promise<void> {
  const directory = await privateDirectory(dataRoot, ['.runtime']);
  await rm(join(directory, MODEL_RUNTIME.installationVersion), { recursive: true, force: true, maxRetries: MODEL_RUNTIME.cleanupRetries, retryDelay: MODEL_RUNTIME.pollMs });
}
export const supportedAsset = (machine: Machine = thisMachine()): PinnedArtifact | null => runtimeAsset(machine.platform, machine.arch);
