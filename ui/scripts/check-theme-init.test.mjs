import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkHtml, checkApp } from './check-theme-init.mjs';

const GOOD_HEAD = '<script src="/theme-init.js"></script><link rel="stylesheet" href="/_next/static/chunks/a.css">';
const page = (head) => `<!DOCTYPE html><html lang="en"><head>${head}</head><body><p>x</p></body></html>`;

describe('checkHtml', () => {
  it('accepts /theme-init.js in <head> before any stylesheet', () => {
    expect(checkHtml(page(GOOD_HEAD))).toEqual([]);
  });

  it('accepts it after a meta charset (not a stylesheet)', () => {
    expect(checkHtml(page(`<meta charset="utf-8">${GOOD_HEAD}`))).toEqual([]);
  });

  it('rejects a page without it', () => {
    expect(checkHtml(page('<link rel="stylesheet" href="/a.css">'))).toEqual(['no <script src="/theme-init.js"> in <head>']);
  });

  it('rejects it in <body> only', () => {
    const html = '<!DOCTYPE html><html><head></head><body><script src="/theme-init.js"></script></body></html>';
    expect(checkHtml(html)).toEqual(['no <script src="/theme-init.js"> in <head>']);
  });

  it('rejects it after a stylesheet', () => {
    expect(checkHtml(page('<link rel="stylesheet" href="/a.css"><script src="/theme-init.js"></script>'))).toEqual([
      '/theme-init.js comes after a stylesheet',
    ]);
  });

  it.each(['async', 'defer', 'type="module"'])('rejects a non-blocking script (%s)', (attr) => {
    expect(checkHtml(page(`<script src="/theme-init.js" ${attr}></script>`))).toEqual([
      '/theme-init.js must be a classic synchronous script (no async, defer or module)',
    ]);
  });

  it('rejects an inline copy of the theme script (it would need a CSP hash)', () => {
    expect(
      checkHtml(page(`${GOOD_HEAD}<script>document.documentElement.dataset.theme=localStorage.getItem("pc-theme")</script>`))
    ).toEqual(['an inline script touches pc-theme (theme-init must be the /theme-init.js file)']);
  });
});

describe('checkApp', () => {
  function app(files) {
    const dir = mkdtempSync(join(tmpdir(), 'pc-theme-init-'));
    for (const [name, body] of Object.entries(files)) {
      mkdirSync(join(dir, name, '..'), { recursive: true });
      writeFileSync(join(dir, name), body);
    }
    return dir;
  }

  it('passes an export where every HTML file loads it and theme-init.js exists', () => {
    const dir = app({
      'theme-init.js': '(function(){})();',
      'index.html': page(GOOD_HEAD),
      'apps/index.html': page(GOOD_HEAD),
    });
    try {
      expect(checkApp(dir)).toEqual([]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it('names each failing HTML file, and a missing theme-init.js', () => {
    const dir = app({ 'index.html': page(GOOD_HEAD), 'apps/index.html': page('') });
    try {
      expect(checkApp(dir)).toEqual([
        'theme-init.js: missing',
        'apps/index.html: no <script src="/theme-init.js"> in <head>',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
