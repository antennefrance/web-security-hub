'use strict';
// Optional real-engine check of the managed model. Nothing is uploaded; the model only sees synthetic fixture values.
const assert = require('node:assert/strict'); const fs = require('node:fs/promises'); const path = require('node:path'); const { spawn } = require('node:child_process');
const { DATA_ROOT } = require('../core/paths');
const { installModelRuntime, isModelInstalled, verifyModelInstallation } = require('../core/verifier/generated/adapters/modelRuntimeInstall');
const { startOwnedModel } = require('../core/verifier/generated/adapters/ownedModelRuntime');
const { createGeneticFixtureService } = require('../core/verifier/generated/adapters/geneticFixtureService');
const { parseGeneticRequest } = require('../core/verifier/generated/adapters/geneticRoute');
const SESSIONS = path.join(DATA_ROOT, 'artifacts/private/model');
const EXIT_WAIT_MS = 20_000; const POLL_MS = 250; const TRIALS = 200; const PROGRESS_STEP = 0.1;

const reachable = async endpoint => { try { const response = await fetch(endpoint + '/health'); await response.body?.cancel(); return true; } catch { return false; } };
async function stopped(endpoint) {
  for (let waited = 0; waited < EXIT_WAIT_MS; waited += POLL_MS) { if (!await reachable(endpoint)) return true; await new Promise(resolve => setTimeout(resolve, POLL_MS)); }
  return false;
}
/** Body of the crash check: start a model, report its address, then die without any cleanup. */
async function crash() { const model = await startOwnedModel(DATA_ROOT, new AbortController().signal); process.stdout.write(model.endpoint, () => process.kill(process.pid, 'SIGKILL')); }
async function main() {
  const controller = new AbortController(); for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, () => controller.abort());
  const checks = [];
  if (process.argv.includes('--install') && !await isModelInstalled(DATA_ROOT)) {
    let reported = 0; const { MANAGED_MODEL } = require('../core/verifier/generated/domain/modelRuntimeConfig');
    await installModelRuntime(DATA_ROOT, controller.signal, bytes => { const share = bytes / MANAGED_MODEL.file.bytes; if (share >= reported + PROGRESS_STEP) { reported = share; console.error(`${Math.round(share * 100)} %`); } });
  }
  assert(await verifyModelInstallation(DATA_ROOT, controller.signal), 'Install the managed model first: --install');
  checks.push('Pinned runtime and model pass the full integrity check');

  const model = await startOwnedModel(DATA_ROOT, controller.signal);
  try {
    const refused = await fetch(model.endpoint + '/v1/chat/completions', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{"messages":[{"role":"user","content":"hi"}]}' });
    await refused.body?.cancel(); assert.equal(refused.status, 401, 'The owned server must require its private key');
    await assert.rejects(startOwnedModel(DATA_ROOT, controller.signal), error => error.code === 'busy');
  } finally { await model.close(); }
  assert(await stopped(model.endpoint)); checks.push('Owned server: loopback, private key required, one at a time, ended after use');

  const service = createGeneticFixtureService({ applicationVersion: 'verify' });
  const request = parseGeneticRequest({ kind: 'run', mode: 'changed', method: 'ga', randomSeed: 42, maxTrials: TRIALS, llm: { mode: 'managed', endpoint: null, model: '', candidateRatio: 0.5 } });
  const { report } = await service.run(request.options, { signal: controller.signal });
  const proposals = report.search?.proposals ?? []; const accepted = proposals.reduce((sum, entry) => sum + entry.accepted, 0);
  assert(accepted > 0, `The model supplied no usable candidate: ${JSON.stringify(proposals)}`);
  checks.push(`Real search used ${accepted} model candidates over ${proposals.length} generations (${report.state}, ${report.reproduction.state})`);

  const cancelling = new AbortController(); const pending = startOwnedModel(DATA_ROOT, cancelling.signal); setTimeout(() => cancelling.abort(), POLL_MS * 4);
  await assert.rejects(pending, error => error.code === 'cancelled'); checks.push('Start can be cancelled');
  const child = spawn(process.execPath, [__filename, '--crash'], { stdio: ['ignore', 'pipe', 'inherit'] }); let endpoint = ''; child.stdout.on('data', bytes => { endpoint += bytes; });
  await new Promise(resolve => child.once('close', resolve)); assert.match(endpoint, /^http:\/\/127\.0\.0\.1:\d+$/);
  assert(await stopped(endpoint), 'The server must end when its parent crashes'); checks.push('Forced parent crash ends the owned server');
  for (let waited = 0; waited < EXIT_WAIT_MS && (await fs.readdir(SESSIONS)).length; waited += POLL_MS) await new Promise(resolve => setTimeout(resolve, POLL_MS));
  assert.deepEqual(await fs.readdir(SESSIONS), []); checks.push('All private session directories removed');
  console.log(JSON.stringify({ checks }, null, 2));
}
(process.argv.includes('--crash') ? crash() : main()).catch(error => { console.error(error); process.exitCode = 1; });
