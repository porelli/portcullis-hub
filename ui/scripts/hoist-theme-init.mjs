#!/usr/bin/env node
/**
 * Move `<script src="/theme-init.js">` to the top of <head> in every
 * exported HTML file.
 *
 * Usage: node scripts/hoist-theme-init.mjs <app-dir> [...]   (e.g. dist/hub dist/people)
 *
 * Both root layouts render the script as a <head> child, but React emits its
 * resources (Next's stylesheets, the async chunk scripts) first, so in the
 * export it lands after the stylesheet. This moves it right after
 * `<meta charset>` (or right after `<head>` when there is none): it then runs
 * before any stylesheet is even requested. React's hydration of <head>
 * tolerates the move (apps/<app>/test/layout.test.tsx checks it).
 *
 * Fails (exit 1) when a file has no such script in <head>, or more than one.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

const SRC = '/theme-init.js';

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;

function find(node, name) {
  if (node.nodeName === name) return node;
  for (const child of node.childNodes ?? []) {
    const hit = find(child, name);
    if (hit) return hit;
  }
  return null;
}

/** The HTML with the theme script first in <head> (after meta charset). Throws on a bad page. */
export function hoistThemeInit(html) {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const head = find(doc, 'head');
  if (!head || !head.sourceCodeLocation?.startTag) throw new Error('no <head> start tag');
  const scripts = [];
  const visit = (node) => {
    if (node.nodeName === 'script' && attr(node, 'src') === SRC) scripts.push(node);
    for (const child of node.childNodes ?? []) visit(child);
  };
  visit(doc);
  if (scripts.length !== 1) throw new Error(`expected one <script src="${SRC}">, found ${scripts.length}`);
  const script = scripts[0];
  if (script.parentNode !== head) throw new Error(`<script src="${SRC}"> is not a child of <head>`);

  const loc = script.sourceCodeLocation;
  const tag = html.slice(loc.startOffset, loc.endOffset);
  const charset = head.childNodes.find((n) => n.nodeName === 'meta' && attr(n, 'charset') !== undefined);
  const at = charset ? charset.sourceCodeLocation.endOffset : head.sourceCodeLocation.startTag.endOffset;
  if (loc.startOffset <= at) return html; // already first (or before meta charset)
  const without = html.slice(0, loc.startOffset) + html.slice(loc.endOffset);
  return without.slice(0, at) + tag + without.slice(at);
}

function htmlFiles(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...htmlFiles(full));
    else if (entry.endsWith('.html')) out.push(full);
  }
  return out;
}

function main() {
  const dirs = process.argv.slice(2);
  if (dirs.length === 0) {
    console.error('Usage: hoist-theme-init.mjs <app-dir> [...]');
    process.exit(1);
  }
  let failed = false;
  for (const dir of dirs) {
    let n = 0;
    for (const file of htmlFiles(dir)) {
      try {
        const html = readFileSync(file, 'utf8');
        const out = hoistThemeInit(html);
        if (out !== html) writeFileSync(file, out);
        n += 1;
      } catch (e) {
        console.error(`${relative(process.cwd(), file)}: ${e.message}`);
        failed = true;
      }
    }
    console.log(`${dir}: /theme-init.js first in <head> of ${n} HTML files`);
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
