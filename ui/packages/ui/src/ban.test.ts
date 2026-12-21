/**
 * Ban the DOM/global alert, confirm and prompt in the package. The scanner uses
 * the TypeScript type checker (see test/ban-scanner.ts); these tests run the real
 * scanner on the package and on in-memory fixtures.
 */
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, it, expect } from 'vitest';
import { scanPackage, scanSources, type Violation } from '../test/ban-scanner';

const packageDir = join(dirname(fileURLToPath(import.meta.url)), '..');

/** `file:line name` per violation, for compact exact assertions. */
const brief = (vs: Violation[]) => vs.map((v) => `${v.file}:${v.line} ${v.name}`);

/** Scan one fixture file named a.tsx. */
const scanOne = (code: string) => brief(scanSources({ 'a.tsx': code }));

// Stand-ins for our own helpers, as in confirm-dialog.tsx / typed-confirm-dialog.tsx.
const OWN_HELPERS = {
  'confirm-dialog.tsx': `
    type ConfirmOptions = { title: string; body: string };
    export function confirm(options: ConfirmOptions): Promise<boolean> { return Promise.resolve(!!options); }
  `,
  'typed-confirm-dialog.tsx': `
    type TypedConfirmOptions = { expected: string; title: string; body: string };
    export function typedConfirm(options: TypedConfirmOptions): Promise<boolean> { return Promise.resolve(!!options); }
  `,
  'index.ts': `
    export { confirm } from './confirm-dialog';
    export { typedConfirm } from './typed-confirm-dialog';
  `,
};

describe('banned APIs', () => {
  it('the package source has no DOM alert, confirm or prompt', () => {
    const violations = scanPackage(packageDir);
    expect(violations).toEqual([]);
  });

  describe('scanner catches every form (fixtures through the real scanner)', () => {
    it.each([
      ['bare alert', `alert('x');`, ['a.tsx:1 alert']],
      ['bare confirm', `if (confirm('x')) {}`, ['a.tsx:1 confirm']],
      ['bare prompt', `const v = prompt('x');`, ['a.tsx:1 prompt']],
      ['window.alert', `window.alert('x');`, ['a.tsx:1 alert']],
      ['window.confirm', `window.confirm('x');`, ['a.tsx:1 confirm']],
      ['window.prompt', `window.prompt('x');`, ['a.tsx:1 prompt']],
      ['globalThis.confirm', `globalThis.confirm('x');`, ['a.tsx:1 confirm']],
      ['globalThis.alert', `globalThis.alert('x');`, ['a.tsx:1 alert']],
      ['self.alert', `self.alert('x');`, ['a.tsx:1 alert']],
      ['self.prompt', `self.prompt('x');`, ['a.tsx:1 prompt']],
      ['optional call', `window.confirm?.('x');`, ['a.tsx:1 confirm']],
      ['nullable receiver: top?.alert', `top?.alert('x');`, ['a.tsx:1 alert']],
      ['nullable receiver: document.defaultView?.alert', `document.defaultView?.alert('x');`, ['a.tsx:1 alert']],
      ['nullable receiver: element access', `document.defaultView?.['confirm']('x');`, ['a.tsx:1 confirm']],
      ['nullable receiver: destructuring', `const { prompt } = document.defaultView!;\nexport {};`, ['a.tsx:1 prompt']],
      ['element access, single quotes', `window['confirm']('x');`, ['a.tsx:1 confirm']],
      ['element access, double quotes', `window["alert"]('x');`, ['a.tsx:1 alert']],
      ['element access, template literal', 'window[`confirm`](\'x\');', ['a.tsx:1 confirm']],
      ['globalThis element access', 'globalThis[`prompt`](\'x\');', ['a.tsx:1 prompt']],
      ['alias of the method', `const c = window.confirm;\nc('x');`, ['a.tsx:1 confirm']],
      ['alias of the bare global', `const a = alert;\na('x');`, ['a.tsx:1 alert']],
      ['alias of window', `const w = window;\nw.alert('x');`, ['a.tsx:2 alert']],
      ['alias of globalThis + element access', `const g = globalThis;\ng['prompt']('x');`, ['a.tsx:2 prompt']],
      ['destructuring', `const { alert } = window;\nalert('x');`, ['a.tsx:1 alert']],
      ['destructuring with rename', `const { confirm: ask } = globalThis;\nask('x');`, ['a.tsx:1 confirm']],
      ['destructuring with default', `const { prompt = () => null } = self;`, ['a.tsx:1 prompt']],
      ['destructuring a function parameter', `function f({ confirm }: Window) { return confirm('x'); }`, ['a.tsx:1 confirm']],
      ['shorthand property', `const api = { alert };`, ['a.tsx:1 alert']],
      ['JSX handler', `export const B = () => <button onClick={() => alert('x')}>B</button>;`, ['a.tsx:1 alert']],
      ['JSX attribute value', `export const B = () => <button onClick={confirm as never}>B</button>;`, ['a.tsx:1 confirm']],
      ['any-typed receiver', `(window as any).confirm('x');`, ['a.tsx:1 confirm']],
      // Reviewer bypasses of the old regex scanner:
      ['URL string then a call on one line', `fetch('http://x'); alert('y');`, ['a.tsx:1 alert']],
      ["a '/*' ... '*/' string pair around a call", `const s = '/*'; alert('z'); const t = '*/';`, ['a.tsx:1 alert']],
      [
        'same-line export function confirm + a global call',
        `export function confirm(x: string) { return Promise.resolve(!!x); } globalThis.confirm('y'); window.confirm('z');`,
        ['a.tsx:1 confirm', 'a.tsx:1 confirm'],
      ],
      ['backtick key', 'const ok = window[`confirm`]("y");', ['a.tsx:1 confirm']],
    ])('%s', (_name, code, expected) => {
      expect(scanOne(code)).toEqual(expected);
    });
  });

  describe('scanner does not flag non-references (negatives)', () => {
    it.each([
      ['line comments', `// alert('x'); window.confirm('y'); prompt('z')\nexport {};`],
      ['block comments', `/* window.alert('x') */ /** confirm('y') */\nexport {};`],
      ['JSX comment', `export const P = () => <p>{/* alert('x') */}hi</p>;`],
      ['strings', `const a = "alert('x')"; const b = 'window.confirm("y")'; const c = 'prompt';`],
      ['template strings', 'const s = `window.confirm(${1}) and alert()`;'],
      ['JSX text', `export const P = () => <p>Please confirm, then alert the team at the prompt.</p>;`],
      ['own property named alert', `const o = { alert: (s: string) => s };\no.alert('x'); o['alert']('y');`],
      ['local variable named prompt', `const prompt = 'Type here';\nexport const p = prompt.length;`],
      ['local function named confirm', `function confirm(x: string) { return x; }\nconfirm('y');`],
      ['parameter named confirm', `export function run(confirm: (s: string) => boolean) { return confirm('x'); }`],
      ['class method named alert', `class Toast { alert(s: string) { return s; } }\nnew Toast().alert('x');`],
      ['JSX attribute named confirm', `const C = (p: { confirm: string }) => p.confirm;\nexport const E = () => <C confirm="yes" />;`],
    ])('%s', (_name, code) => {
      expect(scanOne(code)).toEqual([]);
    });

    it('our own confirm() / typedConfirm() helpers and their callers', () => {
      const violations = scanSources({
        ...OWN_HELPERS,
        'user.tsx': `
          import { confirm, typedConfirm } from './index';
          import { confirm as ask } from './confirm-dialog';
          export async function onDelete() {
            if (!(await confirm({ title: 'Delete?', body: 'Sure?' }))) return;
            if (!(await ask({ title: 'Again?', body: 'Sure?' }))) return;
            await typedConfirm({ expected: 'DELETE', title: 'Delete', body: 'Type DELETE' });
          }
          export const B = () => <button onClick={() => confirm({ title: 't', body: 'b' })}>x</button>;
        `,
      });
      expect(brief(violations)).toEqual([]);
    });

    it('a module that imports our confirm still flags the global one', () => {
      const violations = scanSources({
        ...OWN_HELPERS,
        'user.tsx': `
          import { confirm } from './index';
          export async function f() { await confirm({ title: 't', body: 'b' }); window.confirm('x'); }
        `,
      });
      expect(brief(violations)).toEqual(['user.tsx:3 confirm']);
    });
  });
});
