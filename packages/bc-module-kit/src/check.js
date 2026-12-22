/**
 * The checks of `bc-check-entries`, for a module's build. Plain Node.js without dependencies.
 *
 * @module @vanillabp/bc-module-kit/check
 */

import { existsSync, readFileSync, statSync } from 'node:fs';
import { dirname, resolve, sep } from 'node:path';
import { EXPORT_NAMES } from './entries.js';
import { readManifest } from './manifest.js';

/** The limit of a data entry with every file it imports: 32 KB before compression. */
export const DEFAULT_LIMIT_BYTES = 32 * 1024;

/**
 * The packages whose code must not be in a data entry. The check finds them through the inputs
 * of a bundler's metafile.
 */
export const FRAMEWORK_PACKAGES = Object.freeze([
  'react', 'react-dom', 'scheduler', 'vue', '@vue/', '@angular/', 'zone.js',
  'preact', 'svelte', 'solid-js', 'lit', 'lit-html', 'lit-element', '@lit/',
]);

/**
 * Markers that framework packages leave in a bundle, also when it is minified. The check finds a
 * framework by them when there is no metafile.
 */
export const FRAMEWORK_MARKERS = Object.freeze([
  { framework: 'react', marker: '@license React' },
  { framework: 'react', marker: 'react.transitional.element' },
  { framework: 'react', marker: '__CLIENT_INTERNALS_DO_NOT_USE_OR_WARN_USERS_THEY_CANNOT_UPGRADE' },
  { framework: 'react', marker: '__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED' },
  { framework: 'vue', marker: '__vue_app__' },
  { framework: 'vue', marker: '__v_isRef' },
  { framework: 'angular', marker: '@license Angular' },
  { framework: 'angular', marker: 'ɵɵdefineComponent' },
  { framework: 'zone.js', marker: '__zone_symbol__' },
  { framework: 'lit', marker: 'litHtmlVersions' },
]);

/**
 * Reads a size like `32kb`, `0.5mb` or `32768`. A kilobyte is 1024 bytes.
 *
 * @param {string | number} value
 * @returns {number} bytes
 */
export function parseLimit(value) {
  if (typeof value === 'number') return value;
  // Trimming first leaves one place for blanks in the expression. With blanks allowed at the end
  // as well, a long row of blanks could be split in many ways and the check took quadratic time.
  const match = /^(\d+(?:\.\d+)?)\s*(b|kb|k|mb|m)?$/i.exec(value.trim());
  if (!match) throw new Error(`"${value}" is no size; write it like 32kb or 32768`);
  const factor = { b: 1, k: 1024, kb: 1024, m: 1024 * 1024, mb: 1024 * 1024 }[(match[2] ?? 'b').toLowerCase()];
  return Math.round(Number(match[1]) * factor);
}

/**
 * Lists the frameworks whose markers are in a source.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function findFrameworkCode(source) {
  const found = new Set();
  for (const { framework, marker } of FRAMEWORK_MARKERS) {
    if (source.includes(marker)) found.add(framework);
  }
  return [...found];
}

const DYNAMIC_IMPORT = /(?:^|[^.\w$])import\s*\(\s*["']([^"'\n]+)["']\s*\)/g;

/** A character which may stand between `import` or `export` and the string it imports. */
const CLAUSE_CHARACTER = /[\w$*{}\s,]/;
/** A character which, in front of `import` or `export`, makes the word part of a longer name. */
const NAME_CHARACTER = /[.\w$]/;
const QUOTE = /["']/g;

/**
 * Says whether `import` or `export` starts at `index` as a word of its own.
 *
 * @param {string} source
 * @param {number} index
 */
function keywordAt(source, index) {
  return (source.startsWith('import', index) || source.startsWith('export', index))
    && (index === 0 || !NAME_CHARACTER.test(source[index - 1]));
}

/**
 * Says whether the quote at `quote` opens the string of a static import or export. That is the
 * case for `import "x"` and for `import ... from "x"`, where only names, braces, commas, stars
 * and blanks stand between the two words.
 *
 * @param {string} source
 * @param {number} quote
 */
function opensStaticImport(source, quote) {
  let start = quote;
  while (start > 0 && CLAUSE_CHARACTER.test(source[start - 1])) start -= 1;
  let end = quote;
  while (end > start && /\s/.test(source[end - 1])) end -= 1;
  if (end - 6 >= start && keywordAt(source, end - 6)) return true;
  if (end - 4 < start || !source.startsWith('from', end - 4)) return false;
  for (let index = start; index + 6 <= end - 4; index += 1) {
    if (keywordAt(source, index)) return true;
  }
  return false;
}

/**
 * Lists the strings of the static imports and exports of a file.
 *
 * A regular expression which starts at every `import` and reads up to the string must read the
 * same text again for every later `import`. With hostile input that takes quadratic time. This
 * loop starts at the quotes instead and reads back. A quote is no character of the text between
 * the two words, so every character is read a fixed number of times.
 *
 * @param {string} source
 * @param {Set<string>} specifiers the set to add the strings to
 */
function addStaticImports(source, specifiers) {
  QUOTE.lastIndex = 0;
  let quote;
  while ((quote = QUOTE.exec(source)) !== null) {
    const open = quote.index;
    let close = open + 1;
    while (close < source.length && !'"\'\n'.includes(source[close])) close += 1;
    if (close === open + 1 || close === source.length || source[close] === '\n') continue;
    if (!opensStaticImport(source, open)) continue;
    specifiers.add(source.slice(open + 1, close));
    QUOTE.lastIndex = close + 1;
  }
}

/**
 * Lists the specifiers a file imports, static and dynamic ones with a fixed string.
 *
 * @param {string} source
 * @returns {string[]}
 */
export function importsOf(source) {
  const specifiers = new Set();
  addStaticImports(source, specifiers);
  for (const match of source.matchAll(DYNAMIC_IMPORT)) specifiers.add(match[1]);
  return [...specifiers];
}

/**
 * The file part of a manifest entry, without `?v=...` and without `#...`.
 *
 * @param {string} file
 */
function pathOf(file) {
  return file.split(/[?#]/, 1)[0];
}

/**
 * Reads the inputs per output file from an esbuild metafile.
 *
 * @param {string} metafilePath
 * @returns {(file: string) => string[] | undefined} the inputs of an output file, by its absolute path
 */
function readMetafile(metafilePath) {
  const metafile = JSON.parse(readFileSync(metafilePath, 'utf8'));
  const outputs = Object.entries(metafile.outputs ?? {}).map(([output, { inputs }]) => ({
    suffix: sep + output.split('/').join(sep).replace(/^(\.\.?[\\/])+/, ''),
    inputs: Object.keys(inputs ?? {}),
  }));
  return (file) => outputs.find(({ suffix }) => file.endsWith(suffix))?.inputs;
}

/**
 * Says whether an input of a bundle comes from a framework package.
 *
 * @param {string} input
 * @returns {string | undefined} the full name of the package, for example `@angular/core`
 */
function frameworkOfInput(input) {
  const parts = input.split(/[\\/]node_modules[\\/]|^node_modules[\\/]/);
  if (parts.length < 2) return undefined;
  const segments = parts[parts.length - 1].split(/[\\/]/);
  // A scoped package has two segments in its name, @scope/name.
  const name = segments[0].startsWith('@') ? segments.slice(0, 2).join('/') : segments[0];
  const isFramework = FRAMEWORK_PACKAGES.some((framework) => (framework.endsWith('/') ? name.startsWith(framework) : name === framework));
  return isFramework ? name : undefined;
}

/**
 * Checks the entries of a manifest. Every entry must have a file. Every data entry, with every
 * file it imports, must stay below the limit, must import nothing by a bare name, and must hold no
 * framework code.
 *
 * The data entries are the keys of `EXPORT_NAMES`, together with `options.dataEntries`: the
 * entries of the module's own, for example `Header`. A visual entry is only checked for its file.
 *
 * @param {string} manifestPath
 * @param {{ limit?: number | string, dataEntries?: string[], metafile?: string }} [options]
 * @returns {{ problems: string[], dataEntries: Array<{ entry: string, files: string[], bytes: number }> }}
 */
export function checkEntries(manifestPath, options = {}) {
  const limit = parseLimit(options.limit ?? DEFAULT_LIMIT_BYTES);
  const dataEntryNames = new Set([...Object.keys(EXPORT_NAMES), ...(options.dataEntries ?? [])]);
  const inputsOf = options.metafile ? readMetafile(resolve(options.metafile)) : () => undefined;
  const base = dirname(resolve(manifestPath));
  const problems = [];
  const dataEntries = [];

  let manifest;
  try {
    manifest = readManifest(readFileSync(manifestPath, 'utf8'));
  } catch (error) {
    return { problems: [/** @type {Error} */ (error).message], dataEntries };
  }

  for (const [entry, file] of Object.entries(manifest.entries)) {
    const path = resolve(base, pathOf(file));
    if (!existsSync(path) || !statSync(path).isFile()) {
      problems.push(`${entry}: the file ${file} does not exist`);
      continue;
    }
    if (!dataEntryNames.has(entry)) continue;

    const files = [];
    const seen = new Set();
    const queue = [path];
    while (queue.length > 0) {
      const current = /** @type {string} */ (queue.shift());
      if (seen.has(current)) continue;
      seen.add(current);
      files.push(current);
      const source = readFileSync(current, 'utf8');
      const shown = current.slice(base.length + 1);
      for (const framework of findFrameworkCode(source)) {
        problems.push(`${entry}: ${shown} contains code of ${framework}; a data entry carries no framework`);
      }
      for (const input of inputsOf(current) ?? []) {
        const framework = frameworkOfInput(input);
        if (framework) problems.push(`${entry}: ${shown} was built from ${input} of the package ${framework}; a data entry carries no framework`);
      }
      for (const specifier of importsOf(source)) {
        if (!specifier.startsWith('./') && !specifier.startsWith('../')) {
          problems.push(`${entry}: ${shown} imports "${specifier}"; an entry imports only files of its own module, by relative paths`);
          continue;
        }
        const imported = resolve(dirname(current), pathOf(specifier));
        if (!imported.startsWith(base + sep)) {
          problems.push(`${entry}: ${shown} imports ${specifier}, which lies outside the folder of the manifest`);
        } else if (!existsSync(imported)) {
          problems.push(`${entry}: ${shown} imports ${specifier}, which does not exist`);
        } else {
          queue.push(imported);
        }
      }
    }
    const bytes = files.reduce((sum, current) => sum + statSync(current).size, 0);
    if (bytes > limit) {
      problems.push(`${entry}: ${bytes} bytes with the files it imports, more than the limit of ${limit} bytes`);
    }
    dataEntries.push({ entry, files: files.map((current) => current.slice(base.length + 1)), bytes });
  }
  return { problems: [...new Set(problems)], dataEntries };
}
