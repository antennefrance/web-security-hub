'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');

const { runMobileSteps } = require('../core/mobile/mobileStepExecutor');
const { buildCapabilities } = require('../core/mobile/mobileSession');

function fakeDriver() {
  const calls = [];
  return {
    calls,
    $(selector) {
      return {
        click: async () => calls.push(`click:${selector}`),
        setValue: async (value) => calls.push(`setValue:${selector}=${value}`),
        waitForDisplayed: async () => calls.push(`waitForDisplayed:${selector}`),
      };
    },
    pause: async (ms) => calls.push(`pause:${ms}`),
    performActions: async () => calls.push('performActions'),
    releaseActions: async () => calls.push('releaseActions'),
  };
}

test('runMobileSteps dispatches tap/fill/wait/waitForSelector to the mobile driver', async () => {
  const driver = fakeDriver();
  await runMobileSteps(driver, [
    { action: 'tap', selector: '~loginButton' },
    { action: 'fill', selector: '~username', value: 'alice' },
    { action: 'wait', value: 100 },
    { action: 'waitForSelector', selector: '~dashboard' },
  ]);
  assert.deepEqual(driver.calls, ['click:~loginButton', 'setValue:~username=alice', 'pause:100', 'waitForDisplayed:~dashboard']);
});

test('runMobileSteps repeats loop.steps loop.times times', async () => {
  const driver = fakeDriver();
  await runMobileSteps(driver, [{ action: 'loop', times: 3, steps: [{ action: 'tap', selector: '~next' }] }]);
  assert.deepEqual(driver.calls, ['click:~next', 'click:~next', 'click:~next']);
});

test('runMobileSteps performs a swipe as a pointer action sequence', async () => {
  const driver = fakeDriver();
  await runMobileSteps(driver, [{ action: 'swipe', fromX: 100, fromY: 500, toX: 100, toY: 100 }]);
  assert.deepEqual(driver.calls, ['performActions', 'releaseActions']);
});

test('runMobileSteps rejects an unsupported action rather than silently skipping it', async () => {
  const driver = fakeDriver();
  await assert.rejects(() => runMobileSteps(driver, [{ action: 'setFile', selector: '~x' }]), /unsupported mobile step action/);
});

test('buildCapabilities builds XCUITest capabilities for iOS with a bundleId', () => {
  const caps = buildCapabilities({ platform: 'ios', deviceName: 'iPhone 17', platformVersion: '27.0', bundleId: 'com.apple.mobilesafari' });
  assert.equal(caps.platformName, 'iOS');
  assert.equal(caps['appium:automationName'], 'XCUITest');
  assert.equal(caps['appium:bundleId'], 'com.apple.mobilesafari');
  assert.equal(caps['appium:app'], undefined);
});

test('buildCapabilities builds UiAutomator2 capabilities for Android with an app path', () => {
  const caps = buildCapabilities({ platform: 'android', deviceName: 'Pixel_7_API_34', app: '/path/to/app.apk' });
  assert.equal(caps.platformName, 'Android');
  assert.equal(caps['appium:automationName'], 'UiAutomator2');
  assert.equal(caps['appium:app'], '/path/to/app.apk');
});

test('buildCapabilities rejects an unsupported platform', () => {
  assert.throws(() => buildCapabilities({ platform: 'windows' }), /unsupported mobile platform/);
});


// ---- selectors and element handling (core/mobile/typed/session) ----

const { parseMobileSelector } = require('../core/generated/mobile/typed/session/mobileSelector');
const { createMobileDriver } = require('../core/generated/mobile/typed/session/mobileDriver');
const { openMobileDriver, elementIds } = require('../core/generated/mobile/typed/session/adapters/webdriverSession');
const ELEMENT_KEY = 'element-6066-11e4-a52e-4f735466cecf';

test('mobile selectors keep the WebdriverIO notation for native apps', () => {
  const cases = {
    '~login': ['accessibility id', 'login'],
    '//XCUIElementTypeButton[@name="OK"]': ['xpath', '//XCUIElementTypeButton[@name="OK"]'],
    '(//XCUIElementTypeCell)[2]': ['xpath', '(//XCUIElementTypeCell)[2]'],
    '-ios predicate string:name == "a:b"': ['-ios predicate string', 'name == "a:b"'],
    '-ios class chain:**/XCUIElementTypeCell': ['-ios class chain', '**/XCUIElementTypeCell'],
    'android=new UiSelector().text("Go")': ['-android uiautomator', 'new UiSelector().text("Go")'],
    'id=com.example:id/go': ['id', 'com.example:id/go'],
    'XCUIElementTypeTextField': ['class name', 'XCUIElementTypeTextField'],
    'android.widget.Button': ['class name', 'android.widget.Button'],
    '[name="user"]': ['name', 'user'],
    '=Help': ['link text', 'Help'],
    '*=Hel': ['partial link text', 'Hel'],
  };
  for (const [selector, [using, value]] of Object.entries(cases)) assert.deepEqual(parseMobileSelector(selector), { using, value }, selector);
  for (const selector of ['#login', 'button=Login', 'aria/Login', '~', '']) assert.throws(() => parseMobileSelector(selector), /unsupported mobile selector/, selector);
});

function fakeCommands(overrides = {}) {
  const calls = [];
  const record = (name) => async (...args) => { calls.push([name, ...args]); };
  return { calls, findElements: async () => ['e1'], click: record('click'), clear: record('clear'), sendKeys: record('sendKeys'), isDisplayed: async () => true,
    performActions: record('performActions'), releaseActions: record('releaseActions'), takeScreenshot: async () => '', deleteSession: record('deleteSession'), ...overrides };
}
function fakeClock() {
  let time = 0;
  return { now: () => time, sleep: async (ms) => { time += ms; } };
}
const POLICY = { timeoutMs: 1000, intervalMs: 100 };

test('an action waits for its element, and gives up after the limit', async () => {
  let looks = 0;
  const late = fakeCommands({ findElements: async () => (++looks < 4 ? [] : ['late']) });
  await createMobileDriver(late, POLICY, fakeClock()).$('~name').setValue('alice');
  assert.deepEqual(late.calls, [['clear', 'late'], ['sendKeys', 'late', 'alice']]);

  const clock = fakeClock();
  const missing = fakeCommands({ findElements: async () => [] });
  await assert.rejects(createMobileDriver(missing, POLICY, clock).$('~x').click(), /"~x" was not found within 1000ms/);
  assert.equal(clock.now(), 1000);
  assert.deepEqual(missing.calls, []);
});

test('an ambiguous selector is refused instead of using an arbitrary match', async () => {
  const commands = fakeCommands({ findElements: async () => ['a', 'b'] });
  const driver = createMobileDriver(commands, POLICY, fakeClock());
  await assert.rejects(driver.$('~x').click(), /matches 2 elements/);
  await assert.rejects(driver.$('~x').waitForDisplayed(), /matches 2 elements/);
  assert.deepEqual(commands.calls, []);
});

test('a stale element is located again once; other errors are reported', async () => {
  const ids = ['old', 'new'];
  const clicked = [];
  const stale = fakeCommands({ findElements: async () => [ids.shift()], click: async (id) => { clicked.push(id); if (id === 'old') throw Object.assign(new Error('gone'), { name: 'stale element reference' }); } });
  await createMobileDriver(stale, POLICY, fakeClock()).$('~x').click();
  assert.deepEqual(clicked, ['old', 'new']);
  const broken = fakeCommands({ click: async () => { throw new Error('not hittable'); } });
  await assert.rejects(createMobileDriver(broken, POLICY, fakeClock()).$('~x').click(), /not hittable/);
});

test('waitForDisplayed waits until the element is visible', async () => {
  let looks = 0;
  const driver = createMobileDriver(fakeCommands({ isDisplayed: async () => ++looks >= 3 }), POLICY, fakeClock());
  await driver.$('~x').waitForDisplayed({ timeout: 500 });
  assert.equal(looks, 3);
  const hidden = createMobileDriver(fakeCommands({ isDisplayed: async () => false }), POLICY, fakeClock());
  await assert.rejects(hidden.$('~x').waitForDisplayed({ timeout: 300 }), /not displayed within 300ms/);
});

test('unreadable element lists from the server are rejected', () => {
  assert.deepEqual(elementIds([{ [ELEMENT_KEY]: 'a' }]), ['a']);
  for (const response of [null, {}, [null], [{}], [{ [ELEMENT_KEY]: 5 }]]) assert.throws(() => elementIds(response), /Appium server returned/);
});

test('the mobile driver runs a scenario over a loopback W3C session', async t => {
  const http = require('node:http');
  const requests = [];
  const capabilities = buildCapabilities({ platform: 'ios', deviceName: 'Fixture simulator', platformVersion: '18.0', bundleId: 'org.example.fixture' });
  const session = '/session/fixture-session';
  const replies = {
    'POST /session': { sessionId: 'fixture-session', capabilities },
    [`POST ${session}/timeouts`]: null,
    [`POST ${session}/elements`]: [{ [ELEMENT_KEY]: 'field' }],
    [`GET ${session}/element/field/displayed`]: true,
    [`POST ${session}/element/field/click`]: null,
    [`POST ${session}/element/field/clear`]: null,
    [`POST ${session}/element/field/value`]: null,
    [`POST ${session}/actions`]: null,
    [`DELETE ${session}/actions`]: null,
    [`DELETE ${session}`]: null,
  };
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const key = `${req.method} ${req.url}`;
    requests.push({ key, body: chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : undefined });
    res.setHeader('content-type', 'application/json');
    if (!(key in replies)) res.statusCode = 404;
    res.end(JSON.stringify({ value: key in replies ? replies[key] : { error: 'unknown command', message: `Unexpected ${key}` } }));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise(resolve => server.close(resolve)));
  const driver = await openMobileDriver({ port: server.address().port, capabilities });
  try {
    await runMobileSteps(driver, [
      { action: 'waitForSelector', selector: '~field' },
      { action: 'tap', selector: '~field' },
      { action: 'fill', selector: '~field', value: 'alice' },
      { action: 'swipe', fromX: 1, fromY: 2, toX: 3, toY: 4 },
    ]);
  } finally {
    await driver.deleteSession();
  }
  const sent = (key) => requests.find((request) => request.key === key)?.body;
  assert.equal(sent('POST /session').capabilities.alwaysMatch['appium:bundleId'], 'org.example.fixture');
  assert.equal(sent('POST /session').capabilities.alwaysMatch['appium:automationName'], 'XCUITest');
  assert.deepEqual(sent(`POST ${session}/elements`), { using: 'accessibility id', value: 'field' });
  assert.equal(sent(`POST ${session}/element/field/value`).text, 'alice');
  for (const key of [`POST ${session}/element/field/click`, `POST ${session}/actions`, `DELETE ${session}/actions`, `DELETE ${session}`]) assert.ok(requests.some((request) => request.key === key), key);
});
