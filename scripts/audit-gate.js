'use strict';
// Dependency audit gate. Production dependencies must be clean; the full tree
// (including development tools) fails on any advisory except narrowly scoped,
// expiring exceptions listed below. Anything new, at any severity, fails.
const { spawnSync } = require('child_process');

/**
 * Accepted advisories. Each entry names one advisory in one install path and
 * stops being accepted on `expires`, so it cannot be forgotten.
 */
// Add entries as { advisory, path, expires: 'YYYY-MM-DD', reason } only when an
// advisory cannot be removed by an update or override.
const ACCEPTED = [];

/** Returns advisory findings (advisory id + install path) from `npm audit --json` output. */
function findings(report) {
  const out = [];
  for (const vulnerability of Object.values(report.vulnerabilities || {})) {
    for (const via of vulnerability.via || []) {
      if (typeof via === 'string') continue;
      const advisory = String(via.url || '').split('/').pop() || String(via.source);
      for (const nodePath of vulnerability.nodes || []) out.push({ advisory, path: nodePath, name: via.name });
    }
  }
  return out;
}

/** Splits findings into rejected ones and accepted ones, honouring expiry. */
function evaluate(report, accepted, today) {
  const rejected = [];
  const used = [];
  for (const item of findings(report)) {
    const rule = accepted.find(entry => entry.advisory === item.advisory && entry.path === item.path);
    if (rule && today <= rule.expires) used.push({ ...item, expires: rule.expires });
    else rejected.push({ ...item, expired: Boolean(rule) });
  }
  return { rejected, used };
}

/** `--omit=dev` audits production dependencies only, as `npm audit --omit=dev` does. */
function auditArguments(argv) {
  const unknown = argv.filter((argument) => argument !== '--omit=dev');
  if (unknown.length) throw new Error(`Unknown option: ${unknown.join(' ')}`);
  return argv.includes('--omit=dev') ? ['audit', '--omit=dev', '--json'] : ['audit', '--json'];
}

function main(argv = process.argv.slice(2)) {
  let args;
  try { args = auditArguments(argv); } catch (error) { console.error(error.message); return 2; }
  const run = spawnSync('npm', args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, shell: process.platform === 'win32' });
  let report;
  try { report = JSON.parse(run.stdout); } catch { console.error('Could not read the audit report.'); return 2; }
  if (report.error) { console.error(`Audit failed: ${report.error.summary || report.error.code}`); return 2; }
  const { rejected, used } = evaluate(report, ACCEPTED, new Date().toISOString().slice(0, 10));
  for (const item of used) console.log(`Accepted until ${item.expires}: ${item.advisory} at ${item.path}`);
  for (const item of rejected) console.error(`${item.expired ? 'Expired exception' : 'Advisory'}: ${item.advisory} (${item.name}) at ${item.path}`);
  return rejected.length ? 1 : 0;
}

if (require.main === module) process.exit(main());
module.exports = { findings, evaluate, auditArguments, ACCEPTED };
