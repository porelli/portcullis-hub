import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Replaces TestAccessJSSafe: a source scan of the Access code (the
// components under access/ and ssh/, and lib/access). Test files are
// skipped; their support files (fixtures, helpers) are scanned too.

const HUB = join(__dirname, '..');
const DIRS = ['components/access', 'components/ssh', 'lib/access'];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

function read(rel: string): string {
  return readFileSync(join(HUB, rel), 'utf8');
}

const BANNED = [
  'localStorage',
  'sessionStorage',
  'console.log',
  'eval(',
  'innerHTML',
  'dangerouslySetInnerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'document.write',
];

function bannedIn(text: string): string[] {
  return BANNED.filter((b) => text.includes(b));
}

describe('access safety', () => {
  it('no markup or storage in the Access code', () => {
    // The scan is not vacuous: it finds the code and it flags a use.
    expect(bannedIn('el.innerHTML = x; localStorage.x = 1')).toEqual(['localStorage', 'innerHTML']);
    const files = DIRS.flatMap((d) => sources(join(HUB, d)));
    expect(files.length).toBeGreaterThan(20);
    const found: string[] = [];
    for (const f of files) {
      for (const b of bannedIn(readFileSync(f, 'utf8'))) found.push(`${relative(HUB, f)}: ${b}`);
    }
    expect(found).toEqual([]);
  });

  it('no key material names in VPN and history', () => {
    // The SSH sheets need public_key; these two never name key material.
    const found: string[] = [];
    for (const rel of ['components/access/vpn-devices.tsx', 'components/access/signin-history.tsx']) {
      const low = read(rel).toLowerCase();
      for (const key of ['private', 'public_key', 'config']) {
        if (low.includes(key)) found.push(`${rel}: ${key}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('settings link and username check', () => {
    // Access -> SSH links to Settings -> SSH.
    expect(read('components/access/ssh-section.tsx')).toContain("'/settings/?section=ssh'");

    // The history query is enabled only for a name USER_RE accepts, and
    // the gate comes before the request.
    expect(read('lib/access/model.ts')).toContain('export const USER_RE = /^[a-z0-9._-]{1,64}$/;');
    const q = read('lib/access/queries.ts');
    const hook = q.slice(q.indexOf('export function useSignInHistory('));
    expect(hook.length).toBeLessThan(q.length);
    const gate = hook.indexOf('enabled: USER_RE.test(');
    const call = hook.indexOf("'/api/directory/users/{username}/signin/history'");
    expect(gate).toBeGreaterThan(-1);
    expect(call).toBeGreaterThan(gate);

    // Show: a typed name is checked before it is asked for or navigated to.
    const h = read('components/access/signin-history.tsx');
    const check = h.indexOf('if (!USER_RE.test(u))');
    expect(check).toBeGreaterThan(-1);
    expect(h.indexOf('q.refetch()', check)).toBeGreaterThan(check);
    expect(h.indexOf("go({ section: 'signins'", check)).toBeGreaterThan(check);
  });
});
