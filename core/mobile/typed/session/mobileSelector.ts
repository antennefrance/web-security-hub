/**
 * Selector strings of the mobile step language, translated to W3C/Appium locators.
 * The notation is the one WebdriverIO documents for native apps, so existing
 * scenarios keep working. Web-only notations (CSS, ARIA, `button=Text`) cannot
 * match a native element and are rejected with an explanation.
 */

export interface Locator { using: string; value: string }

const DIRECT_LOCATOR = /^(id|css selector|xpath|link text|partial link text|name|tag name|class name|-android uiautomator|-android datamatcher|-android viewmatcher|-android viewtag|-ios uiautomation|-ios predicate string|-ios class chain|accessibility id):([\s\S]+)$/;
const NAME_ATTRIBUTE = /^\[name=(?:"([^"]+)"|'([^']+)')\]$/;
const XPATH_PREFIXES = ['/', '(', '../', './', '*/'];
const NATIVE_CLASS_PREFIXES = ['uia', 'xcuielementtype', 'android.widget', 'android.view', 'cyi'];
const PREFIXED_LOCATORS: readonly { prefix: string; using: string }[] = [
  { prefix: '~', using: 'accessibility id' },
  { prefix: 'id=', using: 'id' },
  { prefix: 'android=', using: '-android uiautomator' },
  { prefix: 'ios=', using: '-ios uiautomation' },
  { prefix: '*=', using: 'partial link text' },
  { prefix: '=', using: 'link text' },
];

export function parseMobileSelector(selector: string): Locator {
  const direct = DIRECT_LOCATOR.exec(selector);
  if (direct?.[1] && direct[2]) return { using: direct[1], value: direct[2] };
  if (selector === '.' || selector === '..' || XPATH_PREFIXES.some((prefix) => selector.startsWith(prefix))) return { using: 'xpath', value: selector };
  for (const { prefix, using } of PREFIXED_LOCATORS) {
    if (selector.startsWith(prefix) && selector.length > prefix.length) return { using, value: selector.slice(prefix.length) };
  }
  if (NATIVE_CLASS_PREFIXES.some((prefix) => selector.toLowerCase().startsWith(prefix))) return { using: 'class name', value: selector };
  const name = NAME_ATTRIBUTE.exec(selector);
  const nameValue = name?.[1] ?? name?.[2];
  if (nameValue) return { using: 'name', value: nameValue };
  throw new Error(`unsupported mobile selector "${selector}": use ~accessibilityId, an XPath, a native class name, -ios predicate string:…, -ios class chain:…, or android=…`);
}
