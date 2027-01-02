'use strict';
const test = require('node:test'); const assert = require('node:assert/strict'); const express = require('express');
const fs = require('node:fs/promises'); const os = require('node:os'); const path = require('node:path'); const { createHash } = require('node:crypto'); const { execFileSync } = require('node:child_process');
const { installModelRuntime, verifyModelInstallation, isModelInstalled, removeModelRuntime, modelRuntimeRoot, thisMachine } = require('../core/verifier/generated/adapters/modelRuntimeInstall');
const { createModelRuntimeRoute } = require('../core/verifier/generated/adapters/modelRuntimeRoute');
const { createGeneticFixtureService } = require('../core/verifier/generated/adapters/geneticFixtureService');
const { parseGeneticRequest } = require('../core/verifier/generated/adapters/geneticRoute');
const { createOwnedProvider, createMockProvider } = require('../core/verifier/generated/adapters/llmProviders');
const { ModelRuntimeError, assertUsableMachine, assertEnoughSpace, requiredBytes, runtimeAsset, serverArguments } = require('../core/verifier/generated/domain/modelRuntimePolicy');
const { LLAMA_RUNTIME, MANAGED_MODEL, MODEL_RUNTIME } = require('../core/verifier/generated/domain/modelRuntimeConfig');
const { validateLlmSettings } = require('../core/verifier/generated/domain/llmSettings');
const { defaultLlmSettings } = require('../core/verifier/generated/domain/llmConfig');

const GB = 1024 ** 3; const LARGE = { totalMemoryBytes: 16 * GB };
const code = expected => error => error instanceof ModelRuntimeError && error.code === expected;
const pin = (name, bytes) => ({ url: `https://downloads.example/${name}`, name, bytes: bytes.length, sha256: createHash('sha256').update(bytes).digest('hex') });

/** A tiny stand-in release: an archive with a "server", and a "model". No network, nothing is executed. */
async function setup(t) {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), 'wsh-model-')); t.after(() => fs.rm(root, { recursive: true, force: true }));
  const source = path.join(root, 'source', 'llama'); await fs.mkdir(source, { recursive: true });
  const server = process.platform === 'win32' ? 'llama-server.exe' : 'llama-server';
  await fs.writeFile(path.join(source, server), 'server'); await fs.writeFile(path.join(source, 'libllama.1'), 'library');
  if (process.platform !== 'win32') await fs.symlink('libllama.1', path.join(source, 'libllama'));
  execFileSync('tar', ['-czf', 'release.tar.gz', '-C', 'source', 'llama'], { cwd: root });
  const archive = await fs.readFile(path.join(root, 'release.tar.gz')); const model = Buffer.from('model weights');
  const files = { 'release.tar.gz': archive, 'model.gguf': model }; const requested = [];
  const fetcher = async url => { const name = String(url).split('/').pop(); requested.push(name); return new Response(files[name]); };
  const machine = { ...thisMachine(), ...LARGE }; if (!runtimeAsset(machine.platform, machine.arch)) { machine.platform = 'linux'; machine.arch = 'x64'; }
  const ports = { machine, fetcher, availableBytes: async () => 100 * GB, probe: async () => {} };
  const dataRoot = path.join(root, 'data'); const pins = { asset: pin('release.tar.gz', archive), model: pin('model.gguf', model) };
  const install = (changes = {}, { signal = new AbortController().signal, progress, model: pinnedModel = pins.model, asset = pins.asset } = {}) => installModelRuntime(dataRoot, signal, progress, { ...ports, ...changes }, pinnedModel, asset);
  const verify = () => verifyModelInstallation(dataRoot, undefined, machine, pins.model);
  const leftovers = async () => (await fs.readdir(path.join(dataRoot, '.runtime')).catch(() => [])).filter(name => name.startsWith('.model-install-'));
  return { dataRoot, install, verify, leftovers, requested, files, pins, home: modelRuntimeRoot(dataRoot), server };
}

test('pinned files use official https releases with exact sizes and digests', () => {
  for (const asset of [MANAGED_MODEL.file, ...Object.values(LLAMA_RUNTIME.assets)]) {
    assert.match(asset.url, /^https:\/\/(github\.com\/ggml-org\/llama\.cpp\/releases\/download\/b\d+|huggingface\.co\/Qwen\/[^/]+\/resolve\/[0-9a-f]{40})\//);
    assert.ok(asset.url.endsWith('/' + asset.name)); assert.match(asset.sha256, /^[0-9a-f]{64}$/); assert.ok(asset.bytes > 1_000_000);
  }
});
test('machines without a build, memory or disk space are refused before any download', async t => {
  assert.throws(() => assertUsableMachine({ platform: 'darwin', arch: 'x64', ...LARGE }), code('unsupported'));
  assert.throws(() => assertUsableMachine({ platform: 'win32', arch: 'x64', totalMemoryBytes: 2 * GB }), code('insufficient_memory'));
  const asset = assertUsableMachine({ platform: 'win32', arch: 'x64', ...LARGE });
  assertEnoughSpace(asset, requiredBytes(asset)); assert.throws(() => assertEnoughSpace(asset, requiredBytes(asset) - 1), code('insufficient_space'));
  const { install, requested, leftovers } = await setup(t);
  await assert.rejects(install({ availableBytes: async () => 1000 }), code('insufficient_space'));
  assert.deepEqual(requested, []); assert.deepEqual(await leftovers(), []);
});
test('the owned server is limited to loopback, one request and no network', () => {
  const args = serverArguments({ model: '/m', port: 5, alias: 'a', keyFile: '/k' });
  assert.equal(args[args.indexOf('--host') + 1], '127.0.0.1'); assert.equal(args[args.indexOf('--parallel') + 1], '1'); assert.equal(args[args.indexOf('--api-key-file') + 1], '/k');
  for (const flag of ['--offline', '--no-webui', '--no-slots']) assert.ok(args.includes(flag), flag);
});
test('installation reports progress, verifies and can be removed', async t => {
  const { dataRoot, install, verify, leftovers, pins, home, server } = await setup(t); const seen = [];
  await install({}, { progress: bytes => seen.push(bytes) });
  assert.equal(seen.at(-1), pins.asset.bytes + pins.model.bytes);
  const installed = await verify(); assert.equal(path.basename(installed.server), server); assert.equal(installed.model, path.join(home, 'model.gguf'));
  assert.deepEqual(await leftovers(), []);
  assert.equal(await isModelInstalled(dataRoot), false, 'the quick check wants the real model size');
  await removeModelRuntime(dataRoot); assert.equal(await verify(), null); await assert.rejects(fs.lstat(home));
});
test('a changed model, a changed library or an added file stops the model from being used', async t => {
  const { install, verify, home, server } = await setup(t); const folder = path.join(home, 'runtime', 'llama');
  const changes = [() => fs.writeFile(path.join(home, 'model.gguf'), 'other weights'), () => fs.writeFile(path.join(folder, 'libllama.1'), 'other'),
    () => fs.writeFile(path.join(folder, server), 'other'), () => fs.writeFile(path.join(folder, 'extra.dylib'), 'x'), () => fs.writeFile(path.join(home, 'installed.json'), '{}')];
  for (const change of changes) { await install(); assert.ok(await verify()); await change(); assert.equal(await verify(), null, String(change)); }
});
test('a wrong download, a failed start check and a cancelled download leave nothing behind', async t => {
  const { install, verify, leftovers, files, pins, requested } = await setup(t);
  await assert.rejects(install({}, { model: { ...pins.model, sha256: '0'.repeat(64) } }), code('checksum'));
  await assert.rejects(install({}, { model: { ...pins.model, bytes: 5 } }), code('checksum'));
  requested.length = 0;
  await assert.rejects(install({ probe: async () => { throw Error('cannot run'); } }), code('verification'));
  assert.deepEqual(requested, ['release.tar.gz'], 'the large model is not fetched for a machine that cannot run it');
  await assert.rejects(install({ fetcher: async () => new Response('', { status: 503 }) }), code('download'));
  const controller = new AbortController();
  const slow = async (url, { signal }) => String(url).endsWith('model.gguf')
    ? new Response(new ReadableStream({ start(stream) { stream.enqueue(files['model.gguf'].subarray(0, 3)); signal.addEventListener('abort', () => stream.error(signal.reason)); setTimeout(() => controller.abort(), 20); } })) : new Response(files['release.tar.gz']);
  await assert.rejects(install({ fetcher: slow }, { signal: controller.signal }), code('cancelled'));
  assert.equal(await verify(), null); assert.deepEqual(await leftovers(), []);
});
test('partial downloads left by a crash are cleared by the next installation', async t => {
  const { dataRoot, install, leftovers } = await setup(t); const stale = path.join(dataRoot, '.runtime', '.model-install-stale');
  await fs.mkdir(stale, { recursive: true }); await fs.writeFile(path.join(stale, 'model.gguf'), 'partial');
  await install(); assert.deepEqual(await leftovers(), []);
});

async function api(t, { inUse = () => false, operations = {} } = {}) {
  const calls = []; let finish; let fail; let signal; let installed = false;
  const route = createModelRuntimeRoute('/data', inUse, { installed: async () => installed, remove: async () => { calls.push('remove'); installed = false; },
    install: (_root, given, progress) => { calls.push('install'); signal = given; progress(7); return new Promise((resolve, reject) => { finish = () => { installed = true; resolve(); }; fail = error => reject(error); given.addEventListener('abort', () => reject(new ModelRuntimeError('cancelled'))); }); }, ...operations });
  const app = express(); app.use(route.router); const listener = app.listen(0, '127.0.0.1'); await new Promise(resolve => listener.once('listening', resolve));
  t.after(async () => { await route.close(); listener.closeAllConnections(); await new Promise(resolve => listener.close(resolve)); });
  const call = async (url, body) => { const response = await fetch(`http://127.0.0.1:${listener.address().port}${url}`, body === undefined ? {} : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }); return { status: response.status, body: await response.json() }; };
  return { call, calls, route, finish: () => finish(), fail: error => fail(error), signal: () => signal };
}
const supported = runtimeAsset(process.platform, process.arch) !== null;
test('the API installs in the background, reports progress and refuses overlapping work', { skip: !supported }, async t => {
  const { call, calls, finish } = await api(t);
  assert.equal((await call('/install', { url: 'https://evil.example' })).status, 400); assert.deepEqual(calls, []);
  assert.equal((await call('/install', {})).status, 200);
  const state = (await call('/')).body; assert.equal(state.installing, true); assert.equal(state.receivedBytes, 7); assert.ok(state.downloadBytes > MANAGED_MODEL.file.bytes); assert.equal(state.licenses.length, 2);
  assert.equal((await call('/install', {})).status, 409); assert.equal((await call('/remove', {})).status, 409);
  finish(); await new Promise(resolve => setImmediate(resolve));
  assert.equal((await call('/')).body.installed, true);
  assert.equal((await call('/remove', {})).status, 200); assert.deepEqual(calls, ['install', 'remove']);
});
test('the API explains a failure by code, can cancel, and stops the download on shutdown', { skip: !supported }, async t => {
  const { call, fail, route, signal } = await api(t);
  await call('/install', {}); fail(new ModelRuntimeError('insufficient_space')); await new Promise(resolve => setImmediate(resolve));
  assert.equal((await call('/')).body.failure, 'insufficient_space');
  await call('/install', {}); assert.equal((await call('/')).body.failure, null); await call('/cancel', {});
  assert.equal((await call('/')).body.failure, 'cancelled');
  await call('/install', {}); await route.close(); assert.equal(signal().aborted, true); assert.equal((await call('/install', {})).status, 409);
});
test('the model cannot be replaced or removed while a search uses it', { skip: !supported }, async t => {
  const { call, calls } = await api(t, { inUse: () => true });
  assert.equal((await call('/remove', {})).status, 409); assert.equal((await call('/install', {})).status, 409); assert.deepEqual(calls, []);
});

const managed = (changes = {}) => parseGeneticRequest({ kind: 'run', mode: 'changed', method: 'ga', randomSeed: 42, maxTrials: 40, llm: { mode: 'managed', endpoint: null, model: '', candidateRatio: 0.5 }, ...changes });
test('managed mode accepts only the pinned model and no address', () => {
  assert.equal(managed().options.llm.model, MANAGED_MODEL.id);
  const base = { ...defaultLlmSettings(), mode: 'managed', model: MANAGED_MODEL.id }; assert.equal(validateLlmSettings(base).mode, 'managed');
  for (const bad of [{ model: 'other' }, { endpoint: 'http://127.0.0.1:8080' }, { sendPermission: true }, { apiKeyEnv: 'KEY' }]) assert.throws(() => validateLlmSettings({ ...base, ...bad }));
});
test('one search starts the managed model once and always stops it', async t => {
  const dataRoot = await fs.mkdtemp(path.join(os.tmpdir(), 'wsh-model-run-')); t.after(() => fs.rm(dataRoot, { recursive: true, force: true }));
  const events = []; const startModel = async () => { events.push('start'); return { endpoint: 'http://127.0.0.1:1', provider: createMockProvider(), close: async () => { events.push('close'); } }; };
  const service = createGeneticFixtureService({ applicationVersion: 'test', dataRoot, startModel });
  const { report } = await service.run(managed().options, { onModel: () => events.push('announced') });
  assert.deepEqual(events, ['announced', 'start', 'close']); assert.equal(report.options.llm.mode, 'managed');
  assert.ok(report.search.proposals.some(entry => entry.accepted > 0));
  events.length = 0; const aborted = new AbortController(); aborted.abort();
  await service.run(managed().options, { signal: aborted.signal }).catch(() => {}); assert.equal(events.at(-1), 'close');
  const unavailable = createGeneticFixtureService({ applicationVersion: 'test', dataRoot, startModel: async () => { throw new ModelRuntimeError('not_installed'); } });
  await assert.rejects(unavailable.run(managed().options), code('not_installed'));
});
test('the private key is sent only as an authorization header to the loopback server', async () => {
  let sent; const fetcher = async (url, init) => { sent = { url: String(url), init }; return Response.json({ choices: [{ finish_reason: 'stop', message: { content: '{}' } }] }); };
  await createOwnedProvider('http://127.0.0.1:9', 'alias', 'secret', fetcher).complete({ system: '', prompt: '', schema: {}, context: {}, maxTokens: 1, maxBytes: 100, signal: new AbortController().signal });
  assert.equal(sent.url, 'http://127.0.0.1:9/v1/chat/completions'); assert.equal(sent.init.headers.authorization, 'Bearer secret'); assert.ok(!sent.init.body.includes('secret'));
  assert.throws(() => createOwnedProvider('http://192.0.2.1:9', 'alias', 'secret')); assert.equal(MODEL_RUNTIME.host, '127.0.0.1');
});
