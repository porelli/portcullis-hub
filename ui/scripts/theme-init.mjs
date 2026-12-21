#!/usr/bin/env node
/**
 * Build /theme-init.js from packages/ui/src/shell/theme-init.ts.
 *
 * Usage: node scripts/theme-init.mjs   (writes apps/<app>/public/theme-init.js)
 *
 * The output is a classic script: the transpiled module inside an IIFE with
 * a local `exports`, ending in `initTheme(window)`. Both root layouts load it
 * synchronously at the top of <head>; it is a same-origin file, so
 * `script-src 'self'` covers it and csp.json needs no hash for it.
 */

import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import ts from 'typescript';

const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
const SOURCE = join(uiDir, 'packages', 'ui', 'src', 'shell', 'theme-init.ts');
const APPS = ['hub', 'people'];

export function buildThemeInitScript() {
  const source = readFileSync(SOURCE, 'utf8');
  const { outputText } = ts.transpileModule(source, {
    fileName: 'theme-init.ts',
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2017,
      removeComments: true,
    },
  });
  return (
    '/* Portcullis theme-init: generated from packages/ui/src/shell/theme-init.ts */\n' +
    '(function () {\n' +
    "'use strict';\n" +
    'var exports = {};\n' +
    outputText.replace(/^"use strict";\n/, '').trim() +
    '\nexports.initTheme(window);\n' +
    '})();\n'
  );
}

function main() {
  const js = buildThemeInitScript();
  for (const app of APPS) {
    const dir = join(uiDir, 'apps', app, 'public');
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'theme-init.js'), js);
    console.log(`Wrote apps/${app}/public/theme-init.js (${js.length} bytes)`);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
