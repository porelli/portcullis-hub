import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { scanPackage } from '../../../packages/ui/test/ban-scanner';

const ROOT = join(__dirname, '..');
// Build output, deps and the vendored encoder are not the page's own code.
const SKIP = new Set(['vendor', 'out', '.next', 'node_modules', 'public']);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(tsx?|mjs|js)$/.test(name) && !name.endsWith('.d.ts')) out.push(p);
  }
  return out;
}

// Strip comments so a doc line naming a forbidden API doesn't count.
const code = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');

const FORBIDDEN = [
  'localStorage',
  'sessionStorage',
  'indexedDB',
  'document.cookie',
  'console.log',
  'dangerouslySetInnerHTML',
  'innerHTML',
  'createSvgTag',
];

describe('the VPN page’s own code', () => {
  // Tests name the forbidden APIs in their assertions: only the page's code is read.
  const files = sources(ROOT).filter((p) => !relative(ROOT, p).startsWith('test') && !/\.test\.tsx?$/.test(p));

  it('no DOM alert, confirm or prompt', () => {
    expect(scanPackage(ROOT)).toEqual([]);
  }, 120_000);

  it('no storage, no markup, no logging', () => {
    expect(files.length).toBeGreaterThan(5);
    const hits: string[] = [];
    for (const f of files) {
      const src = code(readFileSync(f, 'utf8'));
      for (const w of FORBIDDEN) if (src.includes(w)) hits.push(`${relative(ROOT, f)}: ${w}`);
    }
    expect(hits).toEqual([]);
  });

  it('only the narrow @portcullis/ui/vpn entry, never the full barrel', () => {
    // The barrel holds modules with '/api/session' and
    // '/api/me/impersonation/stop' (VPN-only paths); Turbopack can keep it
    // whole once many modules import it (check-offvpn.mjs is the build's proof).
    const hits: string[] = [];
    for (const f of files) {
      const src = readFileSync(f, 'utf8');
      if (/from\s+['"]@portcullis\/ui['"]/.test(src)) hits.push(relative(ROOT, f));
    }
    expect(hits).toEqual([]);
    const entry = readFileSync(join(ROOT, '..', '..', 'packages', 'ui', 'src', 'vpn.ts'), 'utf8');
    for (const bad of [
      "shell/session'",
      'shell/impersonation-banner',
      'people/sign-out',
      'shell/providers',
      "from './index'",
    ])
      expect(code(entry), bad).not.toContain(bad);
  });

  it('no privateKey in any bodies.ts / queries.ts call', () => {
    for (const f of ['lib/bodies.ts', 'lib/queries.ts']) {
      expect(code(readFileSync(join(ROOT, f), 'utf8')), f).not.toMatch(/private_?key/i);
    }
    // Every call of a body builder or a write passes no private key.
    const calls = /\b(addBody|renewBody|mutate(?:Async)?)\(([^)]*)\)/g;
    for (const f of files) {
      const src = code(readFileSync(f, 'utf8'));
      for (const m of src.matchAll(calls)) expect(m[2], `${relative(ROOT, f)}: ${m[0]}`).not.toMatch(/private/i);
    }
  });
});
