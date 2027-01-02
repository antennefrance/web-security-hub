/**
 * The optional managed model: one pinned llama.cpp build and one pinned model file.
 * Official release assets. Update URL, byte length and SHA-256 together after verification.
 */
export interface PinnedArtifact { readonly url: string; readonly name: string; readonly sha256: string; readonly bytes: number }
const MEBIBYTE = 1024 * 1024;

export const MANAGED_MODEL = Object.freeze({
  /** Name shown to people and written to reports. */
  id: 'qwen2.5-1.5b-instruct-q4_k_m', label: 'Qwen2.5 1.5B Instruct (Q4_K_M)',
  file: Object.freeze({
    url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/resolve/91cad51170dc346986eccefdc2dd33a9da36ead9/qwen2.5-1.5b-instruct-q4_k_m.gguf',
    name: 'qwen2.5-1.5b-instruct-q4_k_m.gguf', sha256: '6a1a2eb6d15622bf3c96857206351ba97e1af16c30d7a74ee38970e434e9407e', bytes: 1_117_320_736,
  }) satisfies PinnedArtifact,
});
export const LLAMA_RUNTIME = Object.freeze({
  /** Release build of llama.cpp v1.3.0. */
  version: 'b13865',
  assets: Object.freeze({
    'darwin-arm64': { url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13865/llama-b13865-bin-macos-arm64.tar.gz', name: 'llama-b13865-bin-macos-arm64.tar.gz', sha256: '3c66f81d553a1727965b95798ad859924db0d38866ffb41ff2f146b4b2aee408', bytes: 17_997_488 },
    'win32-x64': { url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13865/llama-b13865-bin-win-cpu-x64.zip', name: 'llama-b13865-bin-win-cpu-x64.zip', sha256: '0cb0d604dac80efab250e732999db5bae76eb84c82a18565495156c93eb76949', bytes: 27_842_406 },
    'linux-x64': { url: 'https://github.com/ggml-org/llama.cpp/releases/download/b13865/llama-b13865-bin-ubuntu-x64.tar.gz', name: 'llama-b13865-bin-ubuntu-x64.tar.gz', sha256: 'ddd9c07014aaf3c89a2875bd7c1bf7049552616146c5fcf6900aa45b988e8ba3', bytes: 24_927_653 },
  }) satisfies Readonly<Record<string, PinnedArtifact>>,
});
export const MODEL_LICENSES = Object.freeze([
  { name: 'llama.cpp', license: 'MIT', url: 'https://github.com/ggml-org/llama.cpp/blob/master/LICENSE' },
  { name: 'Qwen2.5-1.5B-Instruct', license: 'Apache-2.0', url: 'https://huggingface.co/Qwen/Qwen2.5-1.5B-Instruct-GGUF/blob/main/LICENSE' },
]);
export const MODEL_RUNTIME = Object.freeze({
  installationVersion: `llama-${LLAMA_RUNTIME.version}-${MANAGED_MODEL.id}`, host: '127.0.0.1',
  /** Space kept free beyond the files themselves: the unpacked runtime and headroom for the system. */
  spaceMarginBytes: 1024 * MEBIBYTE, minimumMemoryBytes: 4096 * MEBIBYTE,
  installMs: 7_200_000, idleMs: 60_000, versionCheckMs: 60_000, receiptBytes: MEBIBYTE,
  /** Loading the model and, on first use, compiling GPU code. */
  startupMs: 180_000, probeMs: 5_000, pollMs: 250, shutdownMs: 10_000, cleanupRetries: 5,
  contextTokens: 8_192, keyBytes: 32, aliasBytes: 8, directoryMode: 0o700, fileMode: 0o600,
  endpoints: Object.freeze({ health: '/health', models: '/v1/models' }),
});
