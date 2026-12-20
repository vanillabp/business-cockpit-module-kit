// Runs the conformance test of dist/conformance against a small cockpit made of the reference
// host: once with areas and once without, for all example modules. Then it runs it against a small
// cockpit written in Angular, once with zone.js and once without, see test/angular-cockpit. So the
// test a generated cockpit runs is proven to pass for a cockpit which keeps the contract. Run `npm
// run build:examples`, `npm run build:angular-cockpit` and `npm run build:conformance` before;
// `npm run test:browser` does all three.

import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { join } from 'node:path';
import { after, before, describe, it } from 'node:test';
import { build } from 'esbuild';
import { startServer } from './server.js';

const root = join(import.meta.dirname, '..', '..');
const conformance = join(root, 'dist', 'conformance');
const cockpitBundle = join(import.meta.dirname, '.build', 'cockpit.js');
const angularCockpit = join(root, 'test', 'angular-cockpit', 'dist');
const MODULE_IDS = ['react-module', 'vue-module', 'angular-module', 'second-angular-module'];

let server;

before(async () => {
  await build({ entryPoints: [join(import.meta.dirname, 'cockpit-page.js')], bundle: true, format: 'esm', outfile: cockpitBundle, logLevel: 'warning' });
  server = await startServer({
    files: {
      '/': join(import.meta.dirname, 'cockpit.html'),
      '/cockpit.js': cockpitBundle,
      '/zone/': join(angularCockpit, 'zone', 'index.html'),
      '/zoneless/': join(angularCockpit, 'zoneless', 'index.html'),
    },
    folders: {
      ...Object.fromEntries(MODULE_IDS.map((id) => [`/wm/${id}/`, join(conformance, 'wm', id)])),
      '/zone/': join(angularCockpit, 'zone'),
      '/zoneless/': join(angularCockpit, 'zoneless'),
    },
  });
});

after(async () => {
  await server?.close();
});

/** Runs the conformance test in its own Node.js and counts its results. */
function runConformance(env) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ['--test', '--test-reporter=tap', 'cockpit.test.js'], {
      cwd: conformance,
      // Without NODE_TEST_CONTEXT, the inner test runner does not take itself for a child of this one.
      env: { ...process.env, NODE_TEST_CONTEXT: undefined, ...env },
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', reject);
    child.on('close', (status) => {
      const count = (name) => Number(new RegExp(`^# ${name} (\\d+)$`, 'm').exec(output)?.[1]);
      resolve({ status, pass: count('pass'), fail: count('fail'), output });
    });
  });
}

/** Asserts that the conformance test passed, with this number of checks. */
function assertPassed(result, checks) {
  assert.equal(result.status, 0, result.output);
  assert.equal(result.fail, 0, result.output);
  assert.equal(result.pass, checks, result.output);
}

/** The checks of the conformance test: one of the pages, six for each page, five for the two Angular modules. */
const checksFor = (pages) => 1 + 6 * pages + 5;

describe('the conformance test for a generated cockpit', () => {
  it('passes for a cockpit with areas and for one without, in React, Vue and Angular, and with two Angular modules', async () => {
    const pages = [
      'react-module=/?module=react-module&areas=body,actions',
      'react-module=/?module=react-module',
      'vue-module=/?module=vue-module&areas=body,information,actions',
      'vue-module=/?module=vue-module&refuse',
      'angular-module=/?module=angular-module&areas=body,actions',
      'angular-module=/?module=angular-module',
      'second-angular-module=/?module=second-angular-module',
    ];
    const result = await runConformance({ BC_COCKPIT_URL: server.url, BC_USER_TASK_PAGES: pages.join(' ') });
    assertPassed(result, checksFor(pages.length));
    assert.match(result.output, /shown as the area all/);
    assert.match(result.output, /shown as the areas of the page/);
  });

  for (const cockpit of ['zone', 'zoneless']) {
    it(`passes for a cockpit written in Angular ${cockpit === 'zone' ? 'with' : 'without'} zone.js`, async () => {
      const pages = [
        `react-module=/${cockpit}/?module=react-module&areas=body,actions`,
        `vue-module=/${cockpit}/?module=vue-module`,
        `angular-module=/${cockpit}/?module=angular-module&areas=body,actions`,
        `angular-module=/${cockpit}/?module=angular-module`,
        `second-angular-module=/${cockpit}/?module=second-angular-module`,
      ];
      const result = await runConformance({ BC_COCKPIT_URL: server.url, BC_USER_TASK_PAGES: pages.join(' ') });
      assertPassed(result, checksFor(pages.length));
    });
  }

  it('skips the two Angular modules, and says what to add, when it knows no page of second-angular-module', async () => {
    const result = await runConformance({ BC_COCKPIT_URL: server.url, BC_USER_TASK_PAGES: 'angular-module=/?module=angular-module' });
    assert.equal(result.status, 0, result.output);
    assert.match(result.output, /add pages of angular-module and second-angular-module/);
  });

  it('fails and says what to set when it does not know a page', async () => {
    const result = await runConformance({ BC_COCKPIT_URL: server.url, BC_USER_TASK_PAGES: '' });
    assert.equal(result.status, 1);
    assert.match(result.output, /set BC_USER_TASK_PAGES/);
  });
});
