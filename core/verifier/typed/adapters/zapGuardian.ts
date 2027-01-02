import { dirname, isAbsolute } from 'node:path';
import { ZAP } from '../domain/zap';
import { supervise } from './childGuardian';

/** Internal entry: java, jar, private home, config file, port. */
export function superviseZap(argv: readonly string[]): void {
  const [java, jar, home, config, port] = argv;
  if (argv.length !== 5 || !java || !jar || !home || !config || !port ||
      ![java, jar, home, config].every(isAbsolute) || !/^\d+$/.test(port)) throw Error('Invalid internal ZAP invocation');
  supervise({ command: java, args: [`-Xmx${ZAP.heapMb}m`, '-Djava.awt.headless=true', '-jar', jar, '-daemon', '-silent',
    '-host', ZAP.host, '-port', port, '-dir', home, '-newsession', home + '/owned-session', '-configfile', config,
    '-config', 'database.recoverylog=false'], cwd: dirname(jar), home, pollMs: ZAP.pollMs, shutdownMs: ZAP.shutdownMs, cleanupRetries: ZAP.cleanupRetries });
}
if (require.main === module) {
  try { superviseZap(process.argv.slice(2)); } catch { process.exitCode = 1; }
}
