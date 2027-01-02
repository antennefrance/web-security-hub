import { randomUUID } from 'node:crypto';
import { DATA_ROOT } from '../../../paths';
import { runGeneticCampaign } from '../application/geneticCampaign';
import { validateGeneticFixtureOptions } from './geneticFixtureOptions';
import { startGeneticHttpSession } from './geneticHttpSession';
import { createGeneticReportStore } from './geneticReportStore';
import { createLlmProposer } from '../application/llmProposer';
import { compoundSpace } from '../domain/geneticFixtureConfig';
import { createLocalProvider, createMockProvider, createRemoteProvider } from './llmProviders';
import { runGeneticComparison } from '../application/geneticComparison';
import { validateComparisonOptions } from './geneticComparisonOptions';
import type { GeneticCampaignProgress, GeneticFixtureOptions } from '../domain/geneticCampaignTypes';
import type { Mode } from '../domain/campaignTypes';
import type { FixtureFactory } from './fixtureRuntime';
import { startOwnedModel, type OwnedModel } from './ownedModelRuntime';
import type { LlmProvider, LlmSettings } from '../domain/llmTypes';

function pauseFor(milliseconds: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const done = () => { clearTimeout(timer); signal.removeEventListener('abort', abort); };
    const abort = () => { done(); reject(Error('Comparison cancelled')); };
    const timer = setTimeout(() => { done(); resolve(); }, milliseconds);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}
function providerFor(settings: LlmSettings, env: NodeJS.ProcessEnv): LlmProvider | undefined {
  if (settings.mode === 'mock') return createMockProvider();
  if (settings.mode === 'remote' && settings.endpoint && settings.apiKeyEnv) return createRemoteProvider(settings.endpoint, settings.model, env[settings.apiKeyEnv] ?? '');
  return settings.mode === 'local' && settings.endpoint ? createLocalProvider(settings.endpoint, settings.model) : undefined;
}

export function createGeneticFixtureService({ applicationVersion, dataRoot = DATA_ROOT, factory, timeoutMs, llmProvider, env = process.env, startModel = startOwnedModel }: {
  applicationVersion: string; dataRoot?: string; factory?: FixtureFactory; timeoutMs?: number; llmProvider?: LlmProvider; env?: NodeJS.ProcessEnv;
  startModel?: (dataRoot: string, signal: AbortSignal) => Promise<OwnedModel>;
}) {
  const store = createGeneticReportStore(dataRoot);
  /** The managed model runs only for the duration of one run or comparison. */
  const withModel = async <T>(llm: LlmSettings, needed: boolean, signal: AbortSignal, onModel: (() => void) | undefined, work: (managed: LlmProvider | undefined) => Promise<T>): Promise<T> => {
    if (llm.mode !== 'managed' || !needed || llmProvider) return work(undefined);
    onModel?.();
    const model = await startModel(dataRoot, signal);
    try { return await work(model.provider); } finally { await model.close(); }
  };
  const campaignPorts = (options: GeneticFixtureOptions, managed?: LlmProvider) => {
    // The model is consulted only when this campaign enables it, even if a provider was injected.
    const provider = options.llm.mode === 'disabled' ? undefined : llmProvider ?? managed ?? providerFor(options.llm, env);
    return { applicationVersion, now: Date.now, reportId: randomUUID, ...(provider && options.method === 'ga' ? { proposer: createLlmProposer(provider, options.llm, compoundSpace) } : {}),
      start: (mode: Mode, nextSignal: AbortSignal, deadline: number, maxTrials: number) => startGeneticHttpSession(mode, nextSignal, deadline, maxTrials,
        { ...(factory ? { factory } : {}), ...(timeoutMs === undefined ? {} : { timeoutMs }) }) };
  };
  return {
    /** Fixed rules, GA and GA+model under one budget and a pre-fixed seed set; only the aggregate is saved. */
    async compare(input: unknown, { signal = new AbortController().signal, progress, onModel }: { signal?: AbortSignal; progress?: (done: number, planned: number) => void; onModel?: () => void } = {}) {
      const options = validateComparisonOptions(input);
      const report = await withModel(options.llm, true, signal, onModel, managed => runGeneticComparison({ now: Date.now, comparisonId: randomUUID, pause: pauseFor, ...(progress ? { progress } : {}),
        run: (campaign, nextSignal) => runGeneticCampaign(campaignPorts(campaign, managed), campaign, nextSignal) }, options, signal));
      return Object.freeze({ report, saved: await store.saveComparison(report) });
    },
    async run(input: unknown, { signal = new AbortController().signal, progress, onModel }: { signal?: AbortSignal; progress?: (progress: GeneticCampaignProgress) => void; onModel?: () => void } = {}) {
      const options = validateGeneticFixtureOptions(input);
      const report = await withModel(options.llm, options.method === 'ga', signal, onModel, managed => runGeneticCampaign({ ...campaignPorts(options, managed), ...(progress ? { progress } : {}) }, options, signal));
      return Object.freeze({ report, saved: await store.save(report) });
    },
  };
}
