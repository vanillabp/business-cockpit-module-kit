// The browser test of two Angular modules side by side in a cockpit written in Angular. The
// modules are the Angular example and its second build, second-angular-module. Each brings its own
// copy of Angular and runs without zone.js. The cockpit is test/angular-cockpit, once with zone.js
// and once without. The test checks three things:
//
// - zone.js of the cockpit patches the global APIs of the page, like Promise, setTimeout and
//   addEventListener. The zoneless modules use them as well and must still work.
// - Two copies of Angular, each with its own platform, run in one page and do not disturb each
//   other, also when one of the modules leaves the page.
// - The styles of each module stay in its shadow roots, and the styles of the cockpit stay out.
//
// Run `npm run build:examples` and `npm run build:angular-cockpit` before; `npm run test:browser`
// does both.

import assert from 'node:assert/strict';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { chromium } from 'playwright';
import { startServer } from './server.js';

const root = join(import.meta.dirname, '..', '..');
const angularExample = join(root, 'examples', 'angular-module');
const angularCockpit = join(root, 'test', 'angular-cockpit', 'dist');
const BOTH = ['angular-module', 'second-angular-module'];
/** The color the example modules give their texts, and the color the cockpit gives its own. */
const MODULE_COLOR = 'rgb(200, 0, 0)';
const COCKPIT_COLOR = 'rgb(0, 0, 255)';
const TIMEOUT = 5000;

let server;
let browser;

before(async () => {
  server = await startServer({
    files: {
      '/zone/': join(angularCockpit, 'zone', 'index.html'),
      '/zoneless/': join(angularCockpit, 'zoneless', 'index.html'),
    },
    folders: {
      '/wm/angular-module/': join(angularExample, 'dist'),
      '/wm/second-angular-module/': join(angularExample, 'dist-second'),
      '/zone/': join(angularCockpit, 'zone'),
      '/zoneless/': join(angularCockpit, 'zoneless'),
    },
  });
  browser = await chromium.launch(process.env.BC_CHROMIUM_PATH ? { executablePath: process.env.BC_CHROMIUM_PATH } : {});
});

after(async () => {
  await browser?.close();
  await server?.close();
});

/** Opens a page of the cockpit and collects its errors. */
async function openCockpit(path) {
  const page = await browser.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.on('console', (message) => { if (message.type() === 'error' || message.type() === 'warning') errors.push(message.text()); });
  await page.goto(`${server.url}${path}`);
  return { page, errors };
}

/** Moves to another address of the cockpit the way its router does, without loading the page again. */
function moveTo(page, path) {
  return page.evaluate((target) => {
    history.pushState(null, '', target);
    dispatchEvent(new PopStateEvent('popstate', { state: null }));
  }, path);
}

for (const cockpit of ['zone', 'zoneless']) {
  const withZone = cockpit === 'zone';

  describe(`two Angular modules side by side in a cockpit written in Angular ${withZone ? 'with' : 'without'} zone.js`, () => {
    let page;
    let errors;
    const inModule = (moduleId, testId) => page.locator(`section[data-module="${moduleId}"] [data-test="${testId}"]`);
    const cockpitNotifications = () => page.locator('[data-test="cockpit-notifications"]');

    before(async () => {
      ({ page, errors } = await openCockpit(`/${cockpit}/?modules=${BOTH.join(',')}`));
      for (const moduleId of BOTH) await inModule(moduleId, 'framework').waitFor({ timeout: TIMEOUT });
    });

    after(async () => {
      await page?.close();
    });

    it(`runs ${withZone ? 'with' : 'without'} zone.js, and each module loads its own copy of Angular`, async () => {
      // zone.js puts its own Promise in the place of the browser's one, and keeps the browser's one
      // under a symbol of its own.
      const zone = await page.evaluate(() => {
        const { Zone } = globalThis;
        return { cockpit: window.bcCockpit.zone, promisePatched: Zone ? Promise !== globalThis[Zone.__symbol__('Promise')] : false };
      });
      assert.deepEqual(zone, { cockpit: withZone, promisePatched: withZone });
      // The Angular CLI puts Angular into a chunk the visual entries share, one per module.
      for (const moduleId of BOTH) {
        assert.ok(server.requests.some((path) => path.startsWith(`/wm/${moduleId}/chunk-`)), `${moduleId} loaded no chunk of its own`);
      }
    });

    it('works with both forms in turn, and the cockpit draws again for an action of either module', async () => {
      for (const moduleId of BOTH) assert.equal(await inModule(moduleId, 'complete').isDisabled(), true);
      // Signals of one module must reach its own view only, and not the view of the other module.
      await inModule('second-angular-module', 'comment').pressSequentially('ok');
      await page.locator('section[data-module="second-angular-module"] [data-test="complete"]:not([disabled])').waitFor({ timeout: TIMEOUT });
      assert.equal(await inModule('angular-module', 'complete').isDisabled(), true);
      await inModule('angular-module', 'comment').pressSequentially('ok');
      await page.locator('section[data-module="angular-module"] [data-test="complete"]:not([disabled])').waitFor({ timeout: TIMEOUT });

      // A claim awaits the answer of the cockpit. With zone.js, that answer is a ZoneAwarePromise.
      // Then the module asks for a notification, and the cockpit shows their number.
      await inModule('angular-module', 'claim').click();
      await inModule('angular-module', 'state').filter({ hasText: 'claimed' }).waitFor({ timeout: TIMEOUT });
      await cockpitNotifications().filter({ hasText: /^1$/ }).waitFor({ timeout: TIMEOUT });
      await inModule('second-angular-module', 'claim').click();
      await inModule('second-angular-module', 'state').filter({ hasText: 'claimed' }).waitFor({ timeout: TIMEOUT });
      await cockpitNotifications().filter({ hasText: /^2$/ }).waitFor({ timeout: TIMEOUT });

      await inModule('second-angular-module', 'dialog').click();
      await page.locator('[data-test="dialog-data"]').filter({ hasText: 'actions' }).waitFor({ timeout: TIMEOUT });
      await page.locator('[data-test="close"]').click();
      await inModule('second-angular-module', 'state').filter({ hasText: 'dialog: closed by Angular' }).waitFor({ timeout: TIMEOUT });
    });

    it('keeps the styles of each module in its shadow roots and the styles of the cockpit out of them', async () => {
      for (const moduleId of BOTH) {
        assert.equal(await inModule(moduleId, 'framework').evaluate((element) => getComputedStyle(element).color), MODULE_COLOR);
        const shadowStyles = await inModule(moduleId, 'framework').evaluate((element) => [...element.getRootNode().querySelectorAll('style')].map((style) => style.textContent).join());
        assert.match(shadowStyles, /#c80000|rgb\(200, 0, 0\)/, `${moduleId} wrote no style into its shadow root`);
      }
      assert.equal(await cockpitNotifications().evaluate((element) => getComputedStyle(element).color), COCKPIT_COLOR);
      // The page itself holds only the styles of the cockpit.
      const pageStyles = await page.evaluate(() => [...document.querySelectorAll('style')].map((style) => style.textContent));
      assert.equal(pageStyles.length, 1, pageStyles.join('\n'));
      assert.match(pageStyles[0], /rgb\(0, 0, 255\)|#00f/);
    });

    it('lets one module leave the page while the other keeps working, and shows it again', async () => {
      await moveTo(page, `/${cockpit}/?modules=second-angular-module`);
      await page.locator('section[data-module="angular-module"]').waitFor({ state: 'detached', timeout: TIMEOUT });
      await inModule('second-angular-module', 'comment').pressSequentially('ok');
      await page.locator('section[data-module="second-angular-module"] [data-test="complete"]:not([disabled])').waitFor({ timeout: TIMEOUT });

      await page.goBack();
      for (const moduleId of BOTH) {
        await inModule(moduleId, 'comment').pressSequentially('ok');
        await page.locator(`section[data-module="${moduleId}"] [data-test="complete"]:not([disabled])`).waitFor({ timeout: TIMEOUT });
      }
    });

    if (withZone) {
      // zone.js runs the callbacks of a web component in the zone which was current when the web
      // component was defined. A module defines its web components when the browser evaluates its
      // entry, and that happens outside the zone of the cockpit. So the events of a module do not
      // make the cockpit check its view, even though the cockpit drew the module from its zone.
      it('does not draw the cockpit again while somebody types into a zoneless module', async (t) => {
        const before = await page.evaluate(() => window.bcCockpit.checks);
        await inModule('angular-module', 'comment').pressSequentially('abc');
        const checks = await page.evaluate(() => window.bcCockpit.checks) - before;
        t.diagnostic(`the cockpit checked its view ${checks} times for three keys typed into a module`);
        assert.equal(checks, 0);
      });
    }

    it('ran without an error or a warning in the page', () => {
      assert.deepEqual(errors, []);
    });
  });
}
