import { describe, it, expect } from 'vitest';
import { hoistThemeInit, REFERRER_META } from './hoist-theme-init.mjs';
import { checkHtml, checkReferrerMeta } from './check-theme-init.mjs';

const REF = '<meta name="referrer" content="no-referrer"/>';
const CB = '<script src="/freshauth-callback.js"></script>';
const TI = '<script src="/theme-init.js"></script>';

// The shape Next 16's export gives a root layout's <head> children.
const NEXT_HEAD =
  '<meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>' +
  '<link rel="stylesheet" href="/_next/static/chunks/a.css" data-precedence="next"/>' +
  '<link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/p.js"/>' +
  '<script src="/_next/static/chunks/b.js" async=""></script>' +
  `<title>Portcullis Hub</title>${CB}${TI}` +
  '<script src="/_next/static/chunks/c.js" noModule=""></script>';
const page = (head) => `<!DOCTYPE html><html lang="en"><head>${head}</head><body><p>x</p></body></html>`;

describe('hoistThemeInit', () => {
  it('the referrer meta is the no-referrer one', () => {
    expect(REFERRER_META).toBe(REF);
  });

  it('puts the no-referrer meta, then /freshauth-callback.js, then /theme-init.js right after <meta charset>, before the stylesheet, preloads and Next’s chunks', () => {
    const out = hoistThemeInit(page(NEXT_HEAD));
    expect(out).toBe(
      page(
        `<meta charSet="utf-8"/>${REF}${CB}${TI}` +
          '<meta name="viewport" content="width=device-width, initial-scale=1"/>' +
          '<link rel="stylesheet" href="/_next/static/chunks/a.css" data-precedence="next"/>' +
          '<link rel="preload" as="script" fetchPriority="low" href="/_next/static/chunks/p.js"/>' +
          '<script src="/_next/static/chunks/b.js" async=""></script>' +
          '<title>Portcullis Hub</title>' +
          '<script src="/_next/static/chunks/c.js" noModule=""></script>'
      )
    );
    expect(checkHtml(page(NEXT_HEAD))).toEqual([
      '/freshauth-callback.js is not the first script in <head>',
      '/theme-init.js comes after a stylesheet',
    ]);
    expect(checkReferrerMeta(page(NEXT_HEAD))).toEqual(['no <meta name="referrer" content="no-referrer"> in <head>']);
    expect(checkHtml(out)).toEqual([]);
    expect(checkReferrerMeta(out)).toEqual([]);
  });

  it('puts the callback first even when the layout renders theme-init first', () => {
    const out = hoistThemeInit(page(`<meta charset="utf-8"><link rel="stylesheet" href="/a.css">${TI}${CB}`));
    expect(out).toBe(page(`<meta charset="utf-8">${REF}${CB}${TI}<link rel="stylesheet" href="/a.css">`));
  });

  it('without a meta charset, puts them right after <head>', () => {
    const out = hoistThemeInit(page(`<link rel="stylesheet" href="/a.css">${CB}${TI}`));
    expect(out).toBe(page(`${REF}${CB}${TI}<link rel="stylesheet" href="/a.css">`));
  });

  it('moves a no-referrer meta that is already there (one, never two)', () => {
    const out = hoistThemeInit(page(`<meta charset="utf-8"><link rel="stylesheet" href="/a.css">${CB}${TI}${REF}`));
    expect(out).toBe(page(`<meta charset="utf-8">${REF}${CB}${TI}<link rel="stylesheet" href="/a.css">`));
  });

  it('leaves a page that already has them first unchanged', () => {
    const html = page(`<meta charset="utf-8">${REF}${CB}${TI}<link rel="stylesheet" href="/a.css">`);
    expect(hoistThemeInit(html)).toBe(html);
  });

  it('is idempotent', () => {
    const once = hoistThemeInit(page(NEXT_HEAD));
    expect(hoistThemeInit(once)).toBe(once);
  });

  it('refuses a page with another referrer policy (the last meta would win)', () => {
    expect(() => hoistThemeInit(page(`${CB}${TI}<meta name="referrer" content="origin">`))).toThrow(
      'a <meta name="referrer"> other than no-referrer'
    );
  });

  it('refuses a page without either script, with two, or with one in <body>', () => {
    expect(() => hoistThemeInit(page(`<title>x</title>${CB}`))).toThrow(
      'expected one <script src="/theme-init.js">, found 0'
    );
    expect(() => hoistThemeInit(page(`<title>x</title>${TI}`))).toThrow(
      'expected one <script src="/freshauth-callback.js">, found 0'
    );
    expect(() => hoistThemeInit(page(`${CB}${TI}${TI}`))).toThrow('found 2');
    expect(() => hoistThemeInit(`<!DOCTYPE html><html><head>${CB}</head><body>${TI}</body></html>`)).toThrow(
      'is not a child of <head>'
    );
  });
});
