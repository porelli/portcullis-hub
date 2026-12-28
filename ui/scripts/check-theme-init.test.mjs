import { describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { checkHtml, checkApp, checkReferrerMeta } from './check-theme-init.mjs';

const REF = '<meta name="referrer" content="no-referrer">';
const CB = '<script src="/freshauth-callback.js"></script>';
const GOOD_HEAD =
  REF + CB + '<script src="/theme-init.js"></script><link rel="stylesheet" href="/_next/static/chunks/a.css">';
const page = (head) => `<!DOCTYPE html><html lang="en"><head>${head}</head><body><p>x</p></body></html>`;

describe('checkReferrerMeta', () => {
  it('accepts the no-referrer meta first in <head>, or right after <meta charset>', () => {
    expect(checkReferrerMeta(page(GOOD_HEAD))).toEqual([]);
    expect(checkReferrerMeta(page(`<meta charset="utf-8">${GOOD_HEAD}`))).toEqual([]);
  });

  it('rejects a page without it, or with it only in <body>', () => {
    expect(checkReferrerMeta(page(CB))).toEqual(['no <meta name="referrer" content="no-referrer"> in <head>']);
    expect(checkReferrerMeta(`<!DOCTYPE html><html><head>${CB}</head><body>${REF}</body></html>`)).toEqual([
      'no <meta name="referrer" content="no-referrer"> in <head>',
    ]);
  });

  it.each([
    ['a script', CB + REF],
    ['a preload', '<link rel="preload" as="script" href="/_next/a.js">' + REF + CB],
    ['a stylesheet', '<link rel="stylesheet" href="/a.css">' + REF + CB],
    ['the viewport meta', '<meta name="viewport" content="width=device-width">' + REF + CB],
  ])('rejects it after %s (fetches before it would carry a Referer)', (_what, head) => {
    expect(checkReferrerMeta(page(head))).toEqual([
      'the no-referrer meta is not first in <head> (only <meta charset> may come before it)',
    ]);
  });

  it('rejects another policy or a second referrer meta (the last one wins)', () => {
    expect(checkReferrerMeta(page('<meta name="referrer" content="origin">' + CB))).toEqual([
      'a <meta name="referrer"> other than no-referrer: origin',
      'no <meta name="referrer" content="no-referrer"> in <head>',
    ]);
    expect(checkReferrerMeta(page(REF + CB + REF))).toEqual(['2 referrer metas, want exactly one']);
    expect(checkReferrerMeta(page(REF + CB + '<meta name="Referrer" content="unsafe-url">'))).toEqual([
      'a <meta name="referrer"> other than no-referrer: unsafe-url',
      '2 referrer metas, want exactly one',
    ]);
  });
});

describe('checkHtml', () => {
  it('accepts /theme-init.js in <head> before any stylesheet', () => {
    expect(checkHtml(page(GOOD_HEAD))).toEqual([]);
  });

  it('accepts it after a meta charset (not a stylesheet)', () => {
    expect(checkHtml(page(`<meta charset="utf-8">${GOOD_HEAD}`))).toEqual([]);
  });

  it('rejects a page without it', () => {
    expect(checkHtml(page(`${CB}<link rel="stylesheet" href="/a.css">`))).toEqual([
      'no <script src="/theme-init.js"> in <head>',
    ]);
  });

  it('rejects it in <body> only', () => {
    const html = `<!DOCTYPE html><html><head>${CB}</head><body><script src="/theme-init.js"></script></body></html>`;
    expect(checkHtml(html)).toEqual(['no <script src="/theme-init.js"> in <head>']);
  });

  it('rejects it after a stylesheet', () => {
    expect(checkHtml(page(`${CB}<link rel="stylesheet" href="/a.css"><script src="/theme-init.js"></script>`))).toEqual(
      ['/theme-init.js comes after a stylesheet']
    );
  });

  it.each(['async', 'defer', 'type="module"'])('rejects a non-blocking script (%s)', (attr) => {
    expect(checkHtml(page(`${CB}<script src="/theme-init.js" ${attr}></script>`))).toEqual([
      '/theme-init.js must be a classic synchronous script (no async, defer or module)',
    ]);
  });

  it('rejects a page without /freshauth-callback.js in <head>', () => {
    expect(checkHtml(page('<script src="/theme-init.js"></script>'))).toEqual([
      'no <script src="/freshauth-callback.js"> in <head>',
    ]);
  });

  it('rejects /freshauth-callback.js after any other script (it must run before every script of the page)', () => {
    expect(checkHtml(page(`<script src="/_next/b.js" async></script>${GOOD_HEAD}`))).toEqual([
      '/freshauth-callback.js is not the first script in <head>',
    ]);
    expect(checkHtml(page(`<script src="/theme-init.js"></script>${CB}`))).toEqual([
      '/freshauth-callback.js is not the first script in <head>',
    ]);
  });

  it.each(['async', 'defer', 'type="module"'])('rejects a non-blocking /freshauth-callback.js (%s)', (attr) => {
    expect(
      checkHtml(page(`<script src="/freshauth-callback.js" ${attr}></script><script src="/theme-init.js"></script>`))
    ).toEqual(['/freshauth-callback.js must be a classic synchronous script (no async, defer or module)']);
  });

  it('rejects an inline copy of the theme script (it would need a CSP hash)', () => {
    expect(
      checkHtml(
        page(`${GOOD_HEAD}<script>document.documentElement.dataset.theme=localStorage.getItem("pc-theme")</script>`)
      )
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
      'freshauth-callback.js': '(function(){})();',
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
        'freshauth-callback.js: missing',
        'apps/index.html: no <script src="/freshauth-callback.js"> in <head>',
        'apps/index.html: no <script src="/theme-init.js"> in <head>',
        'apps/index.html: no <meta name="referrer" content="no-referrer"> in <head>',
      ]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
