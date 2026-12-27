/**
 * people.<domain>'s own code: no browser dialogs (the kit's ConfirmDialog),
 * no markup from strings, no logging, and no storage but the impersonation
 * start record (lib/person/impersonation.ts).
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { describe, it, expect } from 'vitest';
import { scanPackage } from '../../../packages/ui/test/ban-scanner';

const ROOT = join(__dirname, '..');
const SKIP = new Set(['test', 'out', '.next', 'node_modules', 'public']);

function sources(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    if (SKIP.has(name)) continue;
    const p = join(dir, name);
    if (statSync(p).isDirectory()) sources(p, out);
    else if (/\.(tsx?|mjs|js)$/.test(name) && !name.endsWith('.d.ts') && !/\.test\.tsx?$/.test(name)) out.push(p);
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
];
// The impersonation start record {user, id}: the id is not a bearer.
const ALLOWED = new Set(['lib/person/impersonation.ts: sessionStorage']);

describe('the people app’s own code', () => {
  it('no DOM alert, confirm or prompt', () => {
    expect(scanPackage(ROOT)).toEqual([]);
  }, 120_000);

  it('no storage, no markup, no logging', () => {
    const files = sources(ROOT);
    expect(files.length).toBeGreaterThan(50);
    const hits: string[] = [];
    for (const f of files) {
      const src = code(readFileSync(f, 'utf8'));
      for (const w of FORBIDDEN) if (src.includes(w)) hits.push(`${relative(ROOT, f)}: ${w}`);
    }
    expect(hits.filter((h) => !ALLOWED.has(h))).toEqual([]);
  });
});
