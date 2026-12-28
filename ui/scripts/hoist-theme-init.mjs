#!/usr/bin/env node
/**
 * Put `<meta name="referrer" content="no-referrer">` (REFERRER_META), then
 * move `<script src="/freshauth-callback.js">` and then
 * `<script src="/theme-init.js">`, to the top of <head> in every exported
 * HTML file (the callback first: it must run before any other script of
 * the page, packages/ui/src/freshauth/callback.ts).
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
 * Fails (exit 1) when a file lacks either script in <head>, or has more than one.
 */

import { readFileSync, writeFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parse } from 'parse5';

// In this order: the fresh-auth callback runs before anything else of the page.
const SRCS = ['/freshauth-callback.js', '/theme-init.js'];

/**
 * First of all (after meta charset): no fetch of the page carries a
 * Referer. Traefik's security-headers@file replaces the Hub's
 * Referrer-Policy header in production, so this meta is the policy that
 * takes effect; Next's metadata `referrer` would land after the
 * stylesheet, preloads and chunk scripts. No CSP hash: it is not a script.
 * The sign-out code appends a strict-origin one at runtime (the last wins).
 */
export const REFERRER_META = '<meta name="referrer" content="no-referrer"/>';

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;

function find(node, name) {
  if (node.nodeName === name) return node;
  for (const child of node.childNodes ?? []) {
    const hit = find(child, name);
    if (hit) return hit;
  }
  return null;
}

/**
 * The HTML with the head scripts first in <head> (after meta charset), in
 * order. `base` prefixes both script paths (the VPN export's '/vpn').
 * Throws on a bad page.
 */
export function hoistThemeInit(html, base = '') {
  const doc = parse(html, { sourceCodeLocationInfo: true });
  const head = find(doc, 'head');
  if (!head || !head.sourceCodeLocation?.startTag) throw new Error('no <head> start tag');
  const found = [];
  for (const src of SRCS.map((s) => base + s)) {
    const scripts = [];
    const visit = (node) => {
      if (node.nodeName === 'script' && attr(node, 'src') === src) scripts.push(node);
      for (const child of node.childNodes ?? []) visit(child);
    };
    visit(doc);
    if (scripts.length !== 1) throw new Error(`expected one <script src="${src}">, found ${scripts.length}`);
    if (scripts[0].parentNode !== head) throw new Error(`<script src="${src}"> is not a child of <head>`);
    found.push(scripts[0].sourceCodeLocation);
  }

  // The referrer meta: only no-referrer ones may exist (the last meta wins),
  // and the one this puts first replaces them all.
  const refs = [];
  const visitRefs = (node) => {
    if (node.nodeName === 'meta' && (attr(node, 'name') ?? '').trim().toLowerCase() === 'referrer') refs.push(node);
    for (const child of node.childNodes ?? []) visitRefs(child);
  };
  visitRefs(doc);
  if (refs.some((m) => (attr(m, 'content') ?? '').trim().toLowerCase() !== 'no-referrer')) {
    throw new Error('a <meta name="referrer"> other than no-referrer');
  }

  const charset = head.childNodes.find((n) => n.nodeName === 'meta' && attr(n, 'charset') !== undefined);
  const at = charset ? charset.sourceCodeLocation.endOffset : head.sourceCodeLocation.startTag.endOffset;
  // Already in place: one referrer meta right at `at`, then the scripts,
  // back to back, in order.
  const refLocs = refs.map((m) => m.sourceCodeLocation);
  let pos = at;
  const inPlace = (loc) => loc.startOffset === pos && ((pos = loc.endOffset), true);
  if (refLocs.length === 1 && [refLocs[0], ...found].every(inPlace)) return html;
  const tags = REFERRER_META + found.map((loc) => html.slice(loc.startOffset, loc.endOffset)).join('');
  const removed = [...refLocs, ...found];
  let without = html;
  for (const loc of [...removed].sort((a, b) => b.startOffset - a.startOffset)) {
    without = without.slice(0, loc.startOffset) + without.slice(loc.endOffset);
  }
  // `at` is before every removed tag (they are all after meta charset, or
  // were before it: then the removal shifts it).
  const shift = removed
    .filter((loc) => loc.endOffset <= at)
    .reduce((n, loc) => n + (loc.endOffset - loc.startOffset), 0);
  return without.slice(0, at - shift) + tags + without.slice(at - shift);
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

/** The app dirs and the --base prefix (default ''): `[--base /vpn] <app-dir> [...]`, in any order. */
export function parseArgs(argv) {
  const dirs = [];
  let base = '';
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === '--base') {
      base = argv[++i] ?? '';
      if (!/^\/[a-z0-9-]+$/.test(base)) throw new Error(`--base must be like /vpn, got ${JSON.stringify(base)}`);
    } else dirs.push(argv[i]);
  }
  return { dirs, base };
}

function main() {
  const { dirs, base } = parseArgs(process.argv.slice(2));
  if (dirs.length === 0) {
    console.error('Usage: hoist-theme-init.mjs [--base /vpn] <app-dir> [...]');
    process.exit(1);
  }
  let failed = false;
  for (const dir of dirs) {
    let n = 0;
    for (const file of htmlFiles(dir)) {
      try {
        const html = readFileSync(file, 'utf8');
        const out = hoistThemeInit(html, base);
        if (out !== html) writeFileSync(file, out);
        n += 1;
      } catch (e) {
        console.error(`${relative(process.cwd(), file)}: ${e.message}`);
        failed = true;
      }
    }
    console.log(
      `${dir}: the no-referrer meta, ${base}/freshauth-callback.js, ${base}/theme-init.js first in <head> of ${n} HTML files`
    );
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
