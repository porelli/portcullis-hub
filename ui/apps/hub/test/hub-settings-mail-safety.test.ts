/**
 * Plan 7d Task 7: Settings → Mail's safety scan, a source scan of the Mail
 * code (components/hub-settings/mail/** and lib/hub-settings/mail/**; test
 * files are skipped).
 *
 * - No markup sinks or storage: dangerouslySetInnerHTML, innerHTML,
 *   localStorage, sessionStorage, console.log, eval( (plus outerHTML,
 *   insertAdjacentHTML and document.write, as the Access scan).
 * - The relay password's state lives only in sensitive-card.tsx (the
 *   write-only field's React state) and body.ts (the draft and the save
 *   body). "Password state" here means an IDENTIFIER in the code, after
 *   comments and string literals are stripped (the literal parts of a
 *   template are stripped, its ${…} expressions kept), so copy such as
 *   "Every mail password is voided" or type="password" never counts:
 *     - `password` or `Password` as a whole word (a variable, a property
 *       key or an access such as d.password), and setPassword;
 *     - `pw` as a whole word, or a pw-prefixed camelCase name: pw, setPw…,
 *       hasPw, pwCleared, pwCounts, pwLost, pwSet.
 *   The server's `password_set` and the draft's `clear_password` are not
 *   the typed password (one word with the underscore), so they don't count.
 */
import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

const HUB = join(__dirname, '..');
const DIRS = ['components/hub-settings/mail', 'lib/hub-settings/mail'];
const PASSWORD_HOMES = ['components/hub-settings/mail/sensitive-card.tsx', 'lib/hub-settings/mail/body.ts'];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...sources(p));
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) out.push(p);
  }
  return out;
}

const BANNED = [
  'dangerouslySetInnerHTML',
  'innerHTML',
  'outerHTML',
  'insertAdjacentHTML',
  'document.write',
  'localStorage',
  'sessionStorage',
  'console.log',
  'eval(',
];

function bannedIn(text: string): string[] {
  return BANNED.filter((b) => text.includes(b));
}

/**
 * The code without its comments and string literals (each replaced by a
 * space; a template's ${…} expressions are kept). JSX text isn't parsed:
 * a word in JSX text would count, which errs on the side of a finding.
 */
function codeOnly(src: string): string {
  let out = '';
  let i = 0;
  // Open template literals: the brace depth inside each one's ${…}.
  const tpl: number[] = [];
  while (i < src.length) {
    const c = src[i];
    const n = src[i + 1];
    if (tpl.length && tpl[tpl.length - 1] === 0) {
      // Inside a template's literal part.
      if (c === '\\') i += 2;
      else if (c === '`') {
        tpl.pop();
        out += ' ';
        i++;
      } else if (c === '$' && n === '{') {
        tpl[tpl.length - 1] = 1;
        out += ' ';
        i += 2;
      } else i++;
      continue;
    }
    if (c === '/' && n === '/') {
      while (i < src.length && src[i] !== '\n') i++;
      continue;
    }
    if (c === '/' && n === '*') {
      const end = src.indexOf('*/', i + 2);
      i = end < 0 ? src.length : end + 2;
      out += ' ';
      continue;
    }
    if (c === "'" || c === '"') {
      i++;
      while (i < src.length && src[i] !== c && src[i] !== '\n') i += src[i] === '\\' ? 2 : 1;
      i++;
      out += ' ';
      continue;
    }
    if (c === '`') {
      tpl.push(0);
      i++;
      continue;
    }
    const top = tpl.length - 1;
    if (top >= 0) {
      if (c === '{') tpl[top] = tpl[top]! + 1;
      else if (c === '}') {
        tpl[top] = tpl[top]! - 1;
        if (tpl[top] === 0) {
          // Back in the literal part.
          out += ' ';
          i++;
          continue;
        }
      }
    }
    out += c;
    i++;
  }
  return out;
}

const PASSWORD_STATE = /\b(?:set)?[pP]assword\b|\b(?:set|has)?[pP]w(?:[A-Z]\w*)?\b/g;

function passwordState(src: string): string[] {
  return [...new Set(codeOnly(src).match(PASSWORD_STATE) ?? [])];
}

describe('Settings → Mail safety', () => {
  it('no markup or storage in the Mail code', () => {
    // The scans are not vacuous: they find the code and flag a use.
    expect(bannedIn('el.innerHTML = x; localStorage.x = 1')).toEqual(['innerHTML', 'localStorage']);
    expect(
      passwordState(
        "// password\nconst [password, setPassword] = useState(''); const hasPw = !!pw; x.pwLost;" +
          ' const t = `a password ${d.password}`; const s = "the password"; v.password_set; d.clear_password;'
      ).sort()
    ).toEqual(['hasPw', 'password', 'pw', 'pwLost', 'setPassword']);

    const files = DIRS.flatMap((d) => sources(join(HUB, d)));
    expect(files.length).toBeGreaterThan(10);
    const rels = files.map((f) => relative(HUB, f));
    for (const home of PASSWORD_HOMES) expect(rels).toContain(home);

    const banned: string[] = [];
    const pw: string[] = [];
    for (const f of files) {
      const rel = relative(HUB, f);
      const src = readFileSync(f, 'utf8');
      for (const b of bannedIn(src)) banned.push(`${rel}: ${b}`);
      if (!PASSWORD_HOMES.includes(rel)) for (const w of passwordState(src)) pw.push(`${rel}: ${w}`);
    }
    expect(banned).toEqual([]);
    expect(pw).toEqual([]);
    // The two homes do hold it (so the scan would see it elsewhere).
    for (const home of PASSWORD_HOMES) {
      expect(passwordState(readFileSync(join(HUB, home), 'utf8')), home).toContain('password');
    }
  });
});
