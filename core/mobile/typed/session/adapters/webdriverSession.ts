import type { Client } from 'webdriver' with { 'resolution-mode': 'import' };
import { createMobileDriver, type MobileCommands, type MobileDriver } from '../mobileDriver';

/** Opens a W3C session on a loopback Appium server. */

/** Key that identifies an element reference in W3C WebDriver responses. */
const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';
const APPIUM_HOST = '127.0.0.1';
const APPIUM_PATH = '/';
/** Read by the WebDriver package when it loads. Its progress lines would mix with this program's standard output. */
const LOG_LEVEL_ENV = 'WDIO_LOG_LEVEL';

export interface SessionRequest { port: number; capabilities: Record<string, unknown> }

/** Element ids from an untrusted find-elements response. */
export function elementIds(response: unknown): string[] {
  if (!Array.isArray(response)) throw new Error('the Appium server returned an unreadable element list');
  return response.map((item: unknown) => {
    const id: unknown = typeof item === 'object' && item !== null ? Reflect.get(item, ELEMENT_KEY) : undefined;
    if (typeof id !== 'string' || !id) throw new Error('the Appium server returned an element without an id');
    return id;
  });
}

function commandsFor(client: Client): MobileCommands {
  return {
    findElements: async (using, value) => elementIds(await client.findElements(using, value)),
    click: async (id) => { await client.elementClick(id); },
    clear: async (id) => { await client.elementClear(id); },
    sendKeys: async (id, text) => { await client.elementSendKeys(id, text); },
    isDisplayed: async (id) => await client.isElementDisplayed(id) === true,
    performActions: async (actions) => { await client.performActions(actions); },
    releaseActions: async () => { await client.releaseActions(); },
    takeScreenshot: async () => String(await client.takeScreenshot()),
    deleteSession: async () => { await client.deleteSession(); },
  };
}

export async function openMobileDriver({ port, capabilities }: SessionRequest): Promise<MobileDriver> {
  process.env[LOG_LEVEL_ENV] ??= 'error';
  const { WebDriver } = await import('webdriver');
  const client = await WebDriver.newSession({ hostname: APPIUM_HOST, port, path: APPIUM_PATH, capabilities, logLevel: 'silent' });
  return createMobileDriver(commandsFor(client));
}
