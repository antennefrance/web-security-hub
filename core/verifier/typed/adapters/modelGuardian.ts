import { dirname, isAbsolute } from 'node:path';
import { MODEL_RUNTIME } from '../domain/modelRuntimeConfig';
import { serverArguments } from '../domain/modelRuntimePolicy';
import { supervise } from './childGuardian';

/** The model server reads LLAMA_* variables; the person's own settings must not change the managed one. */
function environment(): NodeJS.ProcessEnv {
  return Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(LLAMA|GGML|HF)_/i.test(name)));
}
/** Internal entry: server, model, private home, key file, alias, port. */
export function superviseModel(argv: readonly string[]): void {
  const [server, model, home, keyFile, alias, port] = argv;
  if (argv.length !== 6 || !server || !model || !home || !keyFile || !alias || !port ||
      ![server, model, home, keyFile].every(isAbsolute) || !/^[a-z0-9-]+$/.test(alias) || !/^\d+$/.test(port)) throw Error('Invalid internal model invocation');
  supervise({ command: server, args: serverArguments({ model, alias, keyFile, port: Number(port) }), cwd: dirname(server), home, environment: environment(),
    pollMs: MODEL_RUNTIME.pollMs, shutdownMs: MODEL_RUNTIME.shutdownMs, cleanupRetries: MODEL_RUNTIME.cleanupRetries });
}
if (require.main === module) {
  try { superviseModel(process.argv.slice(2)); } catch { process.exitCode = 1; }
}
