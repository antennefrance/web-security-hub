'use strict';
// Drives the managed-model controls in a real browser. Uses the installed model of WEB_SECURITY_HUB_DATA_DIR when present.
const assert = require('node:assert/strict'); const fs = require('node:fs'); const os = require('node:os'); const path = require('node:path');
const root = path.resolve(__dirname, '..'); const provided = process.env.WEB_SECURITY_HUB_DATA_DIR;
const data = provided || fs.mkdtempSync(path.join(os.tmpdir(), 'wsh-model-gui-')); process.env.WEB_SECURITY_HUB_DATA_DIR = data;
const { chromium } = require('playwright'); const { createHost } = require('../desktop/host');
const RUN_MS = 90_000; const VIEWPORTS = [{ width: 1440, height: 968 }, { width: 960, height: 648 }, { width: 1280, height: 768 }]; const TRIALS = '120';
(async () => {
  const host = await createHost(); const browser = await chromium.launch(); const errors = []; const checks = [];
  try {
    const page = await browser.newPage({ viewport: VIEWPORTS[2], reducedMotion: 'reduce' }); page.on('pageerror', error => errors.push(error.message));
    await page.goto(host.url); await page.goto(host.origin + '/'); await page.click('[data-tab=genetic]'); await page.waitForSelector('#geneticRun:not([disabled])');
    for (const lang of ['ja', 'en']) {
      await page.selectOption('#languageSelect', lang); await page.waitForFunction(language => document.documentElement.lang === language, lang);
      assert.equal(await page.isVisible('#geneticManagedFields'), false); await page.selectOption('#geneticLlm', 'managed');
      await page.waitForFunction(() => /GB/.test(document.getElementById('geneticModelFacts').textContent));
      const installed = await page.isVisible('#geneticModelRemove'); assert.notEqual(installed, await page.isVisible('#geneticModelInstall'));
      assert.equal(await page.locator('#geneticModelLicenses a').count(), 2);
      for (const viewport of VIEWPORTS) { await page.setViewportSize(viewport); assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > innerWidth), false, `Overflow ${lang}/${viewport.width}`); }
      await page.fill('#geneticTrials', TRIALS); await page.click('#geneticRun');
      if (installed) {
        await page.waitForFunction(text => document.getElementById('geneticStatus').textContent.includes(text), lang === 'ja' ? 'モデルを起動中' : 'Starting the model');
        await page.waitForFunction(() => !document.getElementById('geneticRun').disabled && document.querySelectorAll('#geneticRows tr').length > 0, undefined, { timeout: RUN_MS });
        const view = await page.textContent('#geneticRows'); checks.push(`${lang}: real model run finished: ${view.slice(0, 80)}`);
        await page.locator('#geneticManagedFields').scrollIntoViewIfNeeded();
        await page.screenshot({ path: path.join(root, `docs/training/images/genetic-model-${lang}.png`), mask: [page.locator('#siteSelect:visible')] });
      } else {
        await page.waitForFunction(text => document.getElementById('geneticStatus').textContent === text, lang === 'ja' ? '先にモデルを導入してください。' : 'Install the model first.');
        checks.push(`${lang}: a run without the model is refused with an explanation`);
      }
      assert.ok(!/undefined|null|NaN/.test(await page.textContent('#geneticManagedFields'))); await page.selectOption('#geneticLlm', 'disabled');
    }
    assert.deepEqual(errors, []); console.log(JSON.stringify({ checks }, null, 2));
  } finally { await browser.close(); await host.close(); if (!provided) fs.rmSync(data, { recursive: true, force: true }); }
})().catch(error => { console.error(error); process.exitCode = 1; });
