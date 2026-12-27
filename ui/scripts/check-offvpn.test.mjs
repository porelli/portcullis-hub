import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { checkOffVPN, htmlProblems, cssProblems, jsProblems } from './check-offvpn.mjs';
import { checkHtml } from './check-theme-init.mjs';
import { hoistThemeInit, parseArgs } from './hoist-theme-init.mjs';

const HEAD =
  '<script src="/vpn/freshauth-callback.js"></script><script src="/vpn/theme-init.js"></script>' +
  '<link rel="stylesheet" href="/vpn/_next/static/chunks/a.css"><link rel="icon" href="/vpn/favicon.svg">';
const page = (head, body = '') => `<!DOCTYPE html><html><head>${head}</head><body>${body}</body></html>`;

let dirs = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

function exportDir(files) {
  const dir = mkdtempSync(join(tmpdir(), 'offvpn-'));
  dirs.push(dir);
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, name)), { recursive: true });
    writeFileSync(join(dir, name), text);
  }
  return dir;
}

describe('check-offvpn', () => {
  it('passes a /vpn/-only export; names each outside reference', () => {
    const good = {
      'index.html': page(
        HEAD,
        '<a href="https://people.example.org/groups/">Groups</a><a href="#main">Skip</a><img src="data:image/png;base64,AA">'
      ),
      '404.html': page(HEAD),
      '404/index.html': page(HEAD),
      '_not-found/index.html': page(HEAD),
      '_next/static/chunks/a.css':
        'body{background:url(/vpn/_next/static/media/a.woff2)}.x{background:url(data:image/svg+xml,AA)}',
      '_next/static/chunks/b.js': 'fetch("/vpn/api/session");const p=/^(?:\\/vpn)?\\/api\\//;',
    };
    expect(checkOffVPN(exportDir(good))).toEqual([]);

    // Each kind of outside reference, named with its file.
    expect(jsProblems('api.GET("/api/session")')).toEqual(['/api/session']);
    expect(jsProblems('x="/vpn/api/session"')).toEqual([]);
    expect(jsProblems("s='/_next/static/x.js'; t=`/static/app.js`")).toEqual(['/_next/static/x.js', '/static/app.js']);
    expect(jsProblems('load(\'/theme-init.js\');load("/freshauth-callback.js")')).toEqual([
      '/theme-init.js',
      '/freshauth-callback.js',
    ]);
    expect(htmlProblems(page('<script src="/_next/x.js"></script>'))).toEqual(['<script src="/_next/x.js">']);
    expect(htmlProblems(page('<link rel="icon" href="/favicon.svg">'))).toEqual(['<link href="/favicon.svg">']);
    expect(htmlProblems(page('', '<a href="/groups/">Groups</a>'))).toEqual(['<a href="/groups/">']);
    expect(htmlProblems(page('', '<a href="http://people.example.org/">x</a>'))).toEqual([
      '<a href="http://people.example.org/">',
    ]);
    expect(cssProblems('a{background:url("/static/fonts/a.woff2")}')).toEqual(['url(/static/fonts/a.woff2)']);
    expect(cssProblems('a{background:url(/vpn/_next/static/media/a.woff2)}')).toEqual([]);

    const bad = {
      ...good,
      '_next/static/chunks/c.js': 'api.GET("/api/session")',
      'signin/index.html': page(HEAD),
    };
    expect(checkOffVPN(exportDir(bad))).toEqual([
      '_next/static/chunks/c.js: /api/session',
      '2 HTML pages besides the not-found page (the VPN export has exactly one)',
    ]);
  });

  it('the head scripts take the export base (/vpn)', () => {
    const html = page(
      '<meta charset="utf-8"><link rel="stylesheet" href="/vpn/a.css"><script src="/vpn/freshauth-callback.js"></script><script src="/vpn/theme-init.js"></script>'
    );
    const out = hoistThemeInit(html, '/vpn');
    expect(out).toContain(
      '<meta charset="utf-8"><meta name="referrer" content="no-referrer"/><script src="/vpn/freshauth-callback.js"></script><script src="/vpn/theme-init.js"></script><link'
    );
    expect(checkHtml(out, '/vpn')).toEqual([]);
    expect(checkHtml(out)).toEqual([
      'no <script src="/freshauth-callback.js"> in <head>',
      'no <script src="/theme-init.js"> in <head>',
    ]);
    expect(() => hoistThemeInit(html)).toThrow('expected one <script src="/freshauth-callback.js">, found 0');
    expect(parseArgs(['--base', '/vpn', 'dist/vpn'])).toEqual({ dirs: ['dist/vpn'], base: '/vpn' });
    expect(parseArgs(['dist/hub', 'dist/people'])).toEqual({ dirs: ['dist/hub', 'dist/people'], base: '' });
    expect(() => parseArgs(['--base', 'vpn', 'x'])).toThrow('--base must be like /vpn');
  });
});
