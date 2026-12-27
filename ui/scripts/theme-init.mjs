#!/usr/bin/env node
/**
 * Build /theme-init.js from packages/ui/src/shell/theme-init.ts, and
 * /freshauth-callback.js from packages/ui/src/freshauth/callback.ts.
 *
 * Usage: node scripts/theme-init.mjs   (writes apps/<app>/public/theme-init.js
 *        and apps/<app>/public/freshauth-callback.js)
 *
 * The output is a classic script: the transpiled module inside an IIFE with
 * a local `exports`, ending in `initTheme(window)`. Both root layouts load it
 * synchronously at the top of <head>; it is a same-origin file, so
 * `script-src 'self'` covers it and csp.json needs no hash for it.
 *
 * /freshauth-callback.js is built the same way, per app, ending in
 * `window.portcullisFreshAuthCallback = runFreshAuthCallback(window, <the
 * app's landing pages>)`; the build puts it first in <head>, before
 * /theme-init.js (scripts/hoist-theme-init.mjs), so it runs before any other
 * script of the page.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname, relative } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(uiDir, 'packages', 'ui', 'src', 'shell', 'theme-init.ts');
const CALLBACK_SOURCE = join(uiDir, 'packages', 'ui', 'src', 'freshauth', 'callback.ts');
const APPS = ['hub', 'people', 'vpn'];

/** A self-contained TS module as a classic script: an IIFE with a local `exports`, then `call`. */
function classicScript(path, label, call) {
  const source = readFileSync(path, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: path.split('/').pop(),
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2017,
      removeComments: true,
    },
  });
  return (
    `/* Portcullis ${label}: generated from ${relative(uiDir, path)} */\n` +
    '(function () {\n' +
    "'use strict';\n" +
    'var exports = {};\n' +
    outputText.replace(/^"use strict";\n/, '').trim() +
    `\n${call}\n` +
    '})();\n'
  );
}

export function buildThemeInitScript() {
  return classicScript(SOURCE, 'theme-init', 'exports.initTheme(window);');
}

/** The app's /freshauth-callback.js: the callback, on that app's landing pages only. */
export function buildFreshAuthCallbackScript(app) {
  if (!APPS.includes(app)) throw new Error(`unknown app ${app}`);
  return classicScript(
    CALLBACK_SOURCE,
    'freshauth-callback',
    `window.portcullisFreshAuthCallback = exports.runFreshAuthCallback(window, exports.FRESH_AUTH_LANDING.${app});`
  );
}

function main() {
  const js = buildThemeInitScript();
  for (const app of APPS) {
    const dir = join(uiDir, 'apps', app, 'public');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'theme-init.js'), js);
    console.log(`Wrote apps/${app}/public/theme-init.js (${js.length} bytes)`);
    const cb = buildFreshAuthCallbackScript(app);
    writeFileSync(join(dir, 'freshauth-callback.js'), cb);
    console.log(`Wrote apps/${app}/public/freshauth-callback.js (${cb.length} bytes)`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
