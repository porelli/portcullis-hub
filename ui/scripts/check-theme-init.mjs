#!/usr/bin/env node
/**
 * Check that every exported page sets the theme before paint.
 *
 * Usage: node scripts/check-theme-init.mjs [app-dir ...]   (default: dist/hub dist/people)
 *
 * Per app export: theme-init.js exists at its root, and every HTML file has
 * `<script src="/theme-init.js">` in <head>, as a classic synchronous script
 * (no async / defer / module), before any stylesheet. No inline script may
 * carry the theme logic: it is a same-origin file under `script-src 'self'`,
 * so csp.json needs no hash for it.
 *
 * Likewise /freshauth-callback.js (packages/ui/src/freshauth/callback.ts):
 * it exists at the export's root, and every HTML file has it in <head> as
 * a classic synchronous script and as the first script of the page, so the
 * fresh-auth code and state are gone from the URL before any other script
 * runs.
 *
 * And `<meta name="referrer" content="no-referrer">`, first in <head>
 * (checkReferrerMeta).
 */

import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative, dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parse } from 'parse5';

// Both paths take the export's --base prefix (the VPN export's '/vpn').
const THEME_PATH = '/theme-init.js';
const CALLBACK_PATH = '/freshauth-callback.js';

const attr = (node, name) => node.attrs?.find((a) => a.name === name)?.value;
const has = (node, name) => node.attrs?.some((a) => a.name === name) ?? false;

function find(node, name) {
  if (node.nodeName === name) return node;
  for (const child of node.childNodes ?? []) {
    const hit = find(child, name);
    if (hit) return hit;
  }
  return null;
}

function walk(node, visit) {
  visit(node);
  for (const child of node.childNodes ?? []) walk(child, visit);
  if (node.content) walk(node.content, visit); // <template>
}

const isStylesheet = (node) =>
  (node.nodeName === 'link' && (attr(node, 'rel') ?? '').toLowerCase().split(/\s+/).includes('stylesheet')) ||
  node.nodeName === 'style';

/** Problems with one HTML file ([] = fine). */
export function checkHtml(html, base = '') {
  const SRC = base + THEME_PATH;
  const CALLBACK = base + CALLBACK_PATH;
  const doc = parse(html);
  const head = find(doc, 'head');
  const errors = [];

  // Document order inside <head>: the theme script, and the first stylesheet.
  let script = null;
  let stylesheetFirst = false;
  let callback = null;
  let firstScript = null;
  if (head) {
    walk(head, (node) => {
      if (!script && isStylesheet(node)) stylesheetFirst = true;
      if (!script && node.nodeName === 'script' && attr(node, 'src') === SRC) script = node;
      if (node.nodeName === 'script') {
        if (!firstScript) firstScript = node;
        if (!callback && attr(node, 'src') === CALLBACK) callback = node;
      }
    });
  }

  if (!callback) {
    errors.push(`no <script src="${CALLBACK}"> in <head>`);
  } else {
    const type = (attr(callback, 'type') ?? '').trim().toLowerCase();
    if (has(callback, 'async') || has(callback, 'defer') || !(type === '' || type === 'text/javascript')) {
      errors.push(`${CALLBACK} must be a classic synchronous script (no async, defer or module)`);
    } else if (firstScript !== callback) {
      errors.push(`${CALLBACK} is not the first script in <head>`);
    }
  }

  if (!script) {
    errors.push(`no <script src="${SRC}"> in <head>`);
  } else {
    const type = (attr(script, 'type') ?? '').trim().toLowerCase();
    const classic = type === '' || type === 'text/javascript';
    if (has(script, 'async') || has(script, 'defer') || !classic) {
      errors.push(`${SRC} must be a classic synchronous script (no async, defer or module)`);
    } else if (stylesheetFirst) {
      errors.push(`${SRC} comes after a stylesheet`);
    }
  }

  walk(doc, (node) => {
    if (node.nodeName !== 'script' || has(node, 'src')) return;
    const text = (node.childNodes ?? []).map((c) => c.value ?? '').join('');
    if (text.includes('pc-theme')) {
      errors.push('an inline script touches pc-theme (theme-init must be the /theme-init.js file)');
    }
  });

  return errors;
}

const isReferrerMeta = (node) =>
  node.nodeName === 'meta' && (attr(node, 'name') ?? '').trim().toLowerCase() === 'referrer';
const policy = (node) => (attr(node, 'content') ?? '').trim().toLowerCase();

/**
 * Problems with one HTML file's referrer meta ([] = fine): exactly one
 * `<meta name="referrer" content="no-referrer">`, in <head> and first there
 * (only `<meta charset>` before it), so no fetch the page starts — script,
 * preload, stylesheet — is made before it applies. Traefik's
 * security-headers@file replaces the Hub's Referrer-Policy header in
 * production, so this meta is the policy that takes effect. The sign-out
 * code appends a strict-origin one at runtime (banner-parts.tsx
 * addReferrerMeta: the last one wins), never in the exported HTML.
 */
export function checkReferrerMeta(html) {
  const doc = parse(html);
  const head = find(doc, 'head');
  const errors = [];
  const metas = [];
  walk(doc, (node) => {
    if (isReferrerMeta(node)) metas.push(node);
  });
  for (const m of metas) {
    if (policy(m) !== 'no-referrer')
      errors.push(`a <meta name="referrer"> other than no-referrer: ${attr(m, 'content') ?? ''}`);
  }
  const ours = metas.find((m) => m.parentNode === head && policy(m) === 'no-referrer');
  if (!ours) {
    errors.push('no <meta name="referrer" content="no-referrer"> in <head>');
  } else {
    const first = head.childNodes.find(
      (n) => n.tagName && !(n.nodeName === 'meta' && attr(n, 'charset') !== undefined)
    );
    if (first !== ours)
      errors.push('the no-referrer meta is not first in <head> (only <meta charset> may come before it)');
  }
  if (metas.length > 1) errors.push(`${metas.length} referrer metas, want exactly one`);
  return errors;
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

/** Problems with one app export, each prefixed with its file. */
export function checkApp(appDir, base = '') {
  const errors = [];
  if (!existsSync(join(appDir, 'theme-init.js'))) errors.push('theme-init.js: missing');
  if (!existsSync(join(appDir, 'freshauth-callback.js'))) errors.push('freshauth-callback.js: missing');
  for (const file of htmlFiles(appDir)) {
    const html = readFileSync(file, 'utf8');
    for (const e of [...checkHtml(html, base), ...checkReferrerMeta(html)]) {
      errors.push(`${relative(appDir, file)}: ${e}`);
    }
  }
  return errors;
}

function main() {
  const uiDir = join(dirname(fileURLToPath(import.meta.url)), '..');
  const args = process.argv.slice(2);
  let base = '';
  const at = args.indexOf('--base');
  if (at >= 0) {
    base = args[at + 1] ?? '';
    args.splice(at, 2);
  }
  const dirs = args.length > 0 ? args : ['dist/hub', 'dist/people'].map((d) => join(uiDir, d));
  let failed = false;
  for (const dir of dirs) {
    const errors = checkApp(dir, base);
    for (const e of errors) console.error(`${relative(uiDir, dir)}/${e}`);
    if (errors.length) failed = true;
    else
      console.log(
        `✓ ${relative(uiDir, dir)}: every HTML file loads ${base}${CALLBACK_PATH}, then ${base}${THEME_PATH}, first in <head>`
      );
  }
  if (failed) process.exit(1);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main();
}
