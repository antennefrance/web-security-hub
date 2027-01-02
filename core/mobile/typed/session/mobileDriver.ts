import { parseMobileSelector } from './mobileSelector';

/** The WebDriver commands the mobile steps need. Implemented by adapters/webdriverSession.ts. */
export interface MobileCommands {
  findElements(using: string, value: string): Promise<string[]>;
  click(elementId: string): Promise<void>;
  clear(elementId: string): Promise<void>;
  sendKeys(elementId: string, text: string): Promise<void>;
  isDisplayed(elementId: string): Promise<boolean>;
  performActions(actions: object[]): Promise<void>;
  releaseActions(): Promise<void>;
  takeScreenshot(): Promise<string>;
  deleteSession(): Promise<void>;
}

export interface MobileElement {
  click(): Promise<void>;
  setValue(value: string): Promise<void>;
  waitForDisplayed(options?: { timeout?: number }): Promise<void>;
}

export interface MobileDriver {
  $(selector: string): MobileElement;
  pause(milliseconds: number): Promise<void>;
  performActions(actions: object[]): Promise<void>;
  releaseActions(): Promise<void>;
  takeScreenshot(): Promise<string>;
  deleteSession(): Promise<void>;
}

export interface WaitPolicy { timeoutMs: number; intervalMs: number }
export interface Clock { now(): number; sleep(milliseconds: number): Promise<void> }

/** How long an action waits for its element to appear, and how often it looks. */
export const DEFAULT_WAIT_POLICY: WaitPolicy = { timeoutMs: 5_000, intervalMs: 100 };

const systemClock: Clock = {
  now: () => Date.now(),
  sleep: (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
};

/** The app redrew between finding the element and using it. */
function isStale(error: unknown): boolean {
  return error instanceof Error && `${error.name} ${error.message}`.toLowerCase().includes('stale element');
}

/** Step-level driver: waits for elements, then sends single commands. */
export function createMobileDriver(commands: MobileCommands, policy: WaitPolicy = DEFAULT_WAIT_POLICY, clock: Clock = systemClock): MobileDriver {
  /** An ambiguous selector is an error: acting on an arbitrary match would hide a broken scenario. */
  async function findOne(selector: string): Promise<string | undefined> {
    const { using, value } = parseMobileSelector(selector);
    const ids = await commands.findElements(using, value);
    if (ids.length > 1) throw new Error(`selector "${selector}" matches ${ids.length} elements; make it match exactly one`);
    return ids[0];
  }

  async function waitFor<T>(probe: () => Promise<T | undefined>, timeoutMs: number, failure: string): Promise<T> {
    const deadline = clock.now() + timeoutMs;
    for (;;) {
      const result = await probe();
      if (result !== undefined) return result;
      if (clock.now() >= deadline) throw new Error(failure);
      await clock.sleep(policy.intervalMs);
    }
  }

  async function withElement(selector: string, action: (elementId: string) => Promise<void>): Promise<void> {
    const locate = () => waitFor(() => findOne(selector), policy.timeoutMs, `element "${selector}" was not found within ${policy.timeoutMs}ms`);
    const elementId = await locate();
    try {
      await action(elementId);
    } catch (error) {
      if (!isStale(error)) throw error;
      await action(await locate());
    }
  }

  async function displayed(selector: string): Promise<true | undefined> {
    const elementId = await findOne(selector);
    if (elementId === undefined) return undefined;
    try {
      return await commands.isDisplayed(elementId) ? true : undefined;
    } catch (error) {
      if (isStale(error)) return undefined;
      throw error;
    }
  }

  return {
    $: (selector) => ({
      click: () => withElement(selector, (id) => commands.click(id)),
      setValue: (value) => withElement(selector, async (id) => { await commands.clear(id); await commands.sendKeys(id, value); }),
      waitForDisplayed: async ({ timeout = policy.timeoutMs } = {}) => {
        await waitFor(() => displayed(selector), timeout, `element "${selector}" was not displayed within ${timeout}ms`);
      },
    }),
    pause: (milliseconds) => clock.sleep(milliseconds),
    performActions: (actions) => commands.performActions(actions),
    releaseActions: () => commands.releaseActions(),
    takeScreenshot: () => commands.takeScreenshot(),
    deleteSession: () => commands.deleteSession(),
  };
}
