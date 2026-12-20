// Runs after `ng build`. The Angular CLI writes one ES module per entry, see src/entries.ts, and
// with `statsJson` its list of outputs in browser-stats.json, the metafile of esbuild, which the
// CLI uses inside. This script takes the file of each entry from that list, writes
// bc-manifest.json and runs bc-check-entries, the same as examples/build-module.mjs does for the
// other examples.
//
// Usage: node scripts/write-manifest.mjs [<output folder> <file below src with the build id>]
// The second build of this module, see package.json, writes dist-second with bc-build-second.js.

import { renameSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { writeManifestAndCheck } from '../../build-module.mjs';
import { readBuildTime } from '../../write-bc-build.mjs';

const moduleDir = resolve(import.meta.dirname, '..');
const [, , outputFolder = 'dist', bcBuildFile = 'bc-build.js'] = process.argv;
const outdir = join(moduleDir, outputFolder);

/** Entry name -> source file, the same as in src/entries.ts. */
const entries = {
  UserTaskList: 'src/data/user-task-list.js',
  UserTaskForm: 'src/data/user-task-form.js',
  Header: 'src/data/header.js',
  ConfirmRideForm: 'src/confirm-ride-form.ts',
  HeaderButtons: 'src/header-buttons.ts',
};

// meta.json is the name the other examples use. The conformance test leaves it out.
const metafilePath = join(outdir, 'meta.json');
renameSync(join(outdir, 'browser-stats.json'), metafilePath);
// The CLI names each output relative to the output folder.
// The manifest gets the time of the build id, which `npm run build` wrote before `ng build`.
writeManifestAndCheck(moduleDir, entries, metafilePath, ['Header'], outdir, await readBuildTime(moduleDir, bcBuildFile));
