#!/usr/bin/env node
/**
 * The VPN export's off-VPN check (Plan 9g): in server mode core's gate
 * opens only /vpn/ on people.<domain> off the VPN, so everything the VPN
 * page loads or calls must be under /vpn/.
 *
 * Usage: node scripts/check-offvpn.mjs <dir>   (dist/vpn)
 *
 * Exits 1, naming each file and match, when:
 * - an HTML src / href (but an <a href="https://…"> and a #fragment, and a
 *   data: URL) or a CSS url() (but data: and #fragment) doesn't start with /vpn/;
 * - a JS file under _next/ has a string literal starting /api/, /_next/ or
 *   /static/ (a quote right before it: "/vpn/api/…" is fine), or the
 *   literal '/theme-init.js' or '/freshauth-callback.js';
 * - there is more than one HTML page besides the not-found page (404.html
 *   and Next's copies of it, 404/index.html and _not-found/index.html).
 */

import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;

function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
  if (node.content) walk(node.content, visit); // <template>
}

const CSS_URL = /url\(\s*(['"]?)([^'")]*)\1\s*\)/g;
// A quote, then a root path outside /vpn/ that the page would fetch.
const JS_OUTSIDE = /["'`](\/(?:api|_next|static)\/[^"'`]*)/g;
const JS_SCRIPTS = /["'`](\/(?:theme-init|freshauth-callback)\.js)["'`]/g;

// Next's copies of the not-found page (404.html is the one the Hub serves): not pages.
const NOT_FOUND = ['404.html', '404/index.html', '_not-found/index.html'];

const inside = (u) => u.startsWith('/vpn/');
const ignoredRef = (u) => u === '' || u.startsWith('#') || u.startsWith('data:');

/** Outside references in one HTML file. */
export function htmlProblems(html) {
  const out = [];
  walk(parse(html), (node) => {
    for (const name of ['src', 'href']) {
      const v = attr(node, name);
      if (v === undefined) continue;
      const u = v.trim();
      if (ignoredRef(u)) continue;
      if (node.nodeName === 'a' && name === 'href' && u.startsWith('https://')) continue;
      if (!inside(u)) out.push(`<${node.nodeName} ${name}="${u}">`);
    }
    if (node.nodeName === 'style') {
      const text = (node.childNodes ?? []).map((c) => c.value ?? '').join('');
      out.push(...cssProblems(text));
    }
  });
  return out;
}

/** Outside url()s in one CSS text. */
export function cssProblems(css) {
  const out = [];
  for (const m of css.matchAll(CSS_URL)) {
    const u = m[2].trim();
    if (ignoredRef(u)) continue;
    if (!inside(u)) out.push(`url(${u})`);
  }
  return out;
}

/** Outside paths in one JS chunk. */
export function jsProblems(js) {
  const out = [];
  for (const m of js.matchAll(JS_OUTSIDE)) out.push(m[1]);
  for (const m of js.matchAll(JS_SCRIPTS)) out.push(m[1]);
  return out;
}

function files(dir) {
  const out = [];
  for (const entry of readdirSync(dir).sort()) {
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...files(full));
    else out.push(full);
  }
  return out;
}

/** Every problem of the export in dir, each "<file>: <match>". */
export function checkOffVPN(dir) {
  const problems = [];
  let pages = 0;
  for (const file of files(dir)) {
    const rel = relative(dir, file);
    let found = [];
    if (rel.endsWith('.html')) {
      if (!NOT_FOUND.includes(rel)) pages++;
      found = htmlProblems(readFileSync(file, 'utf8'));
    } else if (rel.endsWith('.css')) {
      found = cssProblems(readFileSync(file, 'utf8'));
    } else if (rel.startsWith('_next/') && (rel.endsWith('.js') || rel.endsWith('.mjs'))) {
      found = jsProblems(readFileSync(file, 'utf8'));
    }
    for (const f of found) problems.push(`${rel}: ${f}`);
  }
  if (pages !== 1) problems.push(`${pages} HTML pages besides the not-found page (the VPN export has exactly one)`);
  return problems;
}

function main() {
  const dir = process.argv[2];
  if (!dir) {
    console.error('Usage: check-offvpn.mjs <dir>');
    process.exit(1);
  }
  const problems = checkOffVPN(dir);
  for (const p of problems) console.error(`${dir}/${p}`);
  if (problems.length) {
    console.error(`${dir}: ${problems.length} reference(s) outside /vpn/: the page would fail off the VPN`);
    process.exit(1);
  }
  console.log(`✓ ${dir}: every reference is under /vpn/, one page`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
