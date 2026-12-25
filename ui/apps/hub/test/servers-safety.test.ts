import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Plan 7f Task 10: a source scan of the Settings → Servers code (the
// components under hub-settings/servers/, the section and
// lib/hub-settings/servers/). Test files are skipped; their support files
// (test-helpers.tsx) are scanned too.

const HUB = join(__dirname, '..');
const DIRS = ['components/hub-settings/servers', 'lib/hub-settings/servers'];
const SECTION = 'components/hub-settings/sections/servers.tsx';

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const read = (rel: string) => readFileSync(join(HUB, rel), 'utf8');

/** Comments are prose: the scan reads code only. */
const code = (text: string) => text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:'"`])\/\/.*$/gm, '$1');

const BANNED: readonly [string, RegExp][] = [
  ['localStorage', /\blocalStorage\b/],
  ['sessionStorage', /\bsessionStorage\b/],
  ['console.log', /\bconsole\.log\b/],
  ['innerHTML', /\binnerHTML\b/],
  ['dangerouslySetInnerHTML', /\bdangerouslySetInnerHTML\b/],
  ['window.confirm', /\bwindow\.confirm\b/],
  ['prompt', /(^|[^.\w])prompt\s*\(|\bwindow\.prompt\b/m],
];

const bannedIn = (text: string) => BANNED.filter(([, re]) => re.test(code(text))).map(([b]) => b);

/** Text matching on an error: a decision made from its words. */
const ERROR_MATCH =
  /\berror\??\.(startsWith|indexOf|includes|endsWith|match|search)\s*\(|\berror\s*[!=]==?\s*['"`]|\.test\(\s*\w*\.?error\b/i;

describe('servers safety', () => {
  it('no markup, storage or text matching in the Servers code', () => {
    // The detectors bite (positive controls).
    expect(bannedIn('el.innerHTML = x; localStorage.x = 1; window.confirm("?"); prompt("id")')).toEqual([
      'localStorage',
      'innerHTML',
      'window.confirm',
      'prompt',
    ]);
    expect(bannedIn('// localStorage in a comment\nconst prompted = 1; const x = { prompt: 1 };')).toEqual([]);
    expect(ERROR_MATCH.test("if (s.error.startsWith('no contact')) x()")).toBe(true);
    expect(ERROR_MATCH.test('if (s.error?.includes("revoked")) x()')).toBe(true);
    expect(ERROR_MATCH.test("s.error === 'parked'")).toBe(true);
    expect(ERROR_MATCH.test('/offline/.test(s.error)')).toBe(true);
    expect(ERROR_MATCH.test('return s.error || unknownProblem(s, short);')).toBe(false);

    const files = [...DIRS.flatMap((d) => sources(join(HUB, d))), join(HUB, SECTION)];
    expect(files.length).toBeGreaterThan(15);
    const found: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      for (const b of bannedIn(text)) found.push(`${relative(HUB, f)}: ${b}`);
      // 3. No file reads .error to decide anything: it is only shown.
      if (ERROR_MATCH.test(code(text))) found.push(`${relative(HUB, f)}: matches on an error's text`);
    }
    expect(found).toEqual([]);
  });

  it('the join code never goes to a toast, a query key or a URL', () => {
    const dialog = code(read('components/hub-settings/servers/join-code-dialog.tsx'));
    // Every toast says one of the fixed sentences, never a value.
    const toasts = [...dialog.matchAll(/toast\.\w+\(([^)]*)\)/g)].map((m) => m[1]!.trim());
    expect(toasts.length).toBeGreaterThan(0);
    for (const t of toasts) expect(t).toMatch(/^(CODE_COPIED|COMMAND_COPIED)$/);
    // No query key, no cache, no URL, no history, no storage.
    for (const re of [
      /queryKey/,
      /useQuery\b/,
      /setQueryData/,
      /\blocation\b/,
      /\bhistory\./,
      /URLSearchParams/,
      /useRouter/,
      /router\./,
      /\bhref\b/,
    ]) {
      expect(dialog, String(re)).not.toMatch(re);
    }
    // The code is held in state only: never logged.
    expect(dialog).not.toMatch(/console\./);

    // The add's answer: a mutation with gcTime 0, reset once read; its result is never put in a query key.
    const sheet = code(read('components/hub-settings/servers/add-server-sheet.tsx'));
    expect(sheet).toMatch(/useMutation\(\{\s*gcTime: 0/);
    expect(sheet).toMatch(/add\.reset\(\)/);
    expect(sheet).not.toMatch(/queryKey|setQueryData|toast\./);
    // The section holds it only while the dialog shows; it never reaches a URL.
    const section = code(read(SECTION));
    expect(section).not.toMatch(/answer\.code|\.code\b.*(replaceState|pushState|sectionHref)/);
  });
});
