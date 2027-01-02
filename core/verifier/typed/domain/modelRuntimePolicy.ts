import { LLAMA_RUNTIME, MANAGED_MODEL, MODEL_RUNTIME, type PinnedArtifact } from './modelRuntimeConfig';

/** Why an installation or start was refused or ended. Stable codes; never file paths or server output. */
export type ModelRuntimeFailure = 'unsupported' | 'insufficient_space' | 'insufficient_memory' | 'download' | 'checksum' | 'verification' | 'cancelled' | 'not_installed' | 'start' | 'busy';
export class ModelRuntimeError extends Error { constructor(readonly code: ModelRuntimeFailure) { super(`Managed model: ${code}`); } }

export interface Machine { readonly platform: string; readonly arch: string; readonly totalMemoryBytes: number }

export function runtimeAsset(platform: string, arch: string): PinnedArtifact | null {
  const key = `${platform}-${arch}`;
  return Object.hasOwn(LLAMA_RUNTIME.assets, key) ? LLAMA_RUNTIME.assets[key as keyof typeof LLAMA_RUNTIME.assets] : null;
}
export const downloadBytes = (asset: PinnedArtifact): number => asset.bytes + MANAGED_MODEL.file.bytes;
export const requiredBytes = (asset: PinnedArtifact): number => downloadBytes(asset) + MODEL_RUNTIME.spaceMarginBytes;

/** The machine's asset, or the reason the managed model cannot run here. */
export function assertUsableMachine(machine: Machine): PinnedArtifact {
  const asset = runtimeAsset(machine.platform, machine.arch);
  if (!asset) throw new ModelRuntimeError('unsupported');
  if (machine.totalMemoryBytes < MODEL_RUNTIME.minimumMemoryBytes) throw new ModelRuntimeError('insufficient_memory');
  return asset;
}
export function assertEnoughSpace(asset: PinnedArtifact, availableBytes: number): void {
  if (availableBytes < requiredBytes(asset)) throw new ModelRuntimeError('insufficient_space');
}
/** Arguments of the owned server: loopback only, one request at a time, no web pages, no network access. */
export function serverArguments(options: { model: string; port: number; alias: string; keyFile: string }): readonly string[] {
  return ['--model', options.model, '--alias', options.alias, '--host', MODEL_RUNTIME.host, '--port', String(options.port), '--api-key-file', options.keyFile,
    '--ctx-size', String(MODEL_RUNTIME.contextTokens), '--parallel', '1', '--no-webui', '--no-slots', '--offline', '--log-disable'];
}
