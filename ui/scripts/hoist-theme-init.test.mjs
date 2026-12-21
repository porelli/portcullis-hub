import { describe, it, expect } from 'vitest';
import { hoistThemeInit } from './hoist-theme-init.mjs';
import { checkHtml } from './check-theme-init.mjs';

// The shape Next 16's export gives a root layout's <head> children.
const NEXT_HEAD =
  '<meta charSet="utf-8"/><meta name="viewport" content="width=device-width, initial-scale=1"/>' +
  '<link rel="stylesheet" href="/_next/static/chunks/a.css" data-precedence="next"/>' +
  '<script src="/_next/static/chunks/b.js" async=""></script>' +
  '<title>Portcullis Hub</title><script src="/theme-init.js"></script>' +
  '<script src="/_next/static/chunks/c.js" noModule=""></script>';
const page = (head) => `<!DOCTYPE html><html lang="en"><head>${head}</head><body><p>x</p></body></html>`;

describe('hoistThemeInit', () => {
  it('moves the script right after <meta charset>, before the stylesheet', () => {
    const out = hoistThemeInit(page(NEXT_HEAD));
    expect(out).toBe(
      page(
        '<meta charSet="utf-8"/><script src="/theme-init.js"></script>' +
          '<meta name="viewport" content="width=device-width, initial-scale=1"/>' +
          '<link rel="stylesheet" href="/_next/static/chunks/a.css" data-precedence="next"/>' +
          '<script src="/_next/static/chunks/b.js" async=""></script>' +
          '<title>Portcullis Hub</title>' +
          '<script src="/_next/static/chunks/c.js" noModule=""></script>'
      )
    );
    expect(checkHtml(page(NEXT_HEAD))).toEqual(['/theme-init.js comes after a stylesheet']);
    expect(checkHtml(out)).toEqual([]);
  });

  it('without a meta charset, moves it right after <head>', () => {
    const out = hoistThemeInit(page('<link rel="stylesheet" href="/a.css"><script src="/theme-init.js"></script>'));
    expect(out).toBe(page('<script src="/theme-init.js"></script><link rel="stylesheet" href="/a.css">'));
  });

  it('leaves a page that already has it first unchanged', () => {
    const html = page('<meta charset="utf-8"><script src="/theme-init.js"></script><link rel="stylesheet" href="/a.css">');
    expect(hoistThemeInit(html)).toBe(html);
  });

  it('is idempotent', () => {
    const once = hoistThemeInit(page(NEXT_HEAD));
    expect(hoistThemeInit(once)).toBe(once);
  });

  it('refuses a page without the script, with two, or with it in <body>', () => {
    expect(() => hoistThemeInit(page('<title>x</title>'))).toThrow('expected one <script src="/theme-init.js">, found 0');
    expect(() =>
      hoistThemeInit(page('<script src="/theme-init.js"></script><script src="/theme-init.js"></script>'))
    ).toThrow('found 2');
    expect(() =>
      hoistThemeInit('<!DOCTYPE html><html><head></head><body><script src="/theme-init.js"></script></body></html>')
    ).toThrow('is not a child of <head>');
  });
});
