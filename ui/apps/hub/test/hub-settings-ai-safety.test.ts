import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

// Replaces TestAdminAIUIStatic for the Next.js Hub UI: a source scan of the
// Settings → AI code (components/hub-settings/ai/, lib/hub-settings/ai/, and
// sections/ai.tsx). Test files and test helpers are skipped for the markup
// and storage checks (they legitimately mention them).

const HUB = join(__dirname, '..');
const DIRS = [
  'components/hub-settings/ai',
  'lib/hub-settings/ai',
  'components/hub-settings/sections/ai.tsx',
];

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

function getAllFiles(): string[] {
  const files: string[] = [];
  for (const d of DIRS) {
    const path = join(HUB, d);
    if (statSync(path).isFile()) files.push(path);
    else files.push(...sources(path));
  }
  return files;
}

const BANNED = [
  'localStorage',
  'sessionStorage',
  'console.log',
  'innerHTML',
  'dangerouslySetInnerHTML',
];

function bannedIn(text: string): string[] {
  return BANNED.filter((b) => text.includes(b));
}

describe('secrets, exact texts and no markup in the AI settings code', () => {
  it('every type="password" input has autocomplete="new-password" and no value prop', () => {
    const files = getAllFiles();
    expect(files.length).toBeGreaterThan(10);
    const passwordLines: string[] = [];
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      const lines = text.split('\n');
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!;
        if (/type="password"/.test(line)) {
          passwordLines.push(`${relative(HUB, f)}:${i + 1}`);
          // The same line or the surrounding lines must have autocomplete="new-password" (HTML or React camelCase).
          const context = lines.slice(Math.max(0, i - 5), i + 7).join('\n');
          if (!/(?:autocomplete|autoComplete)="new-password"/.test(context)) {
            throw new Error(
              `${relative(HUB, f)}:${i + 1}: type="password" without autocomplete="new-password"`
            );
          }
          // No value or defaultValue prop in the same input element.
          if (/\b(?:value|defaultValue)=/.test(context)) {
            throw new Error(
              `${relative(HUB, f)}:${i + 1}: type="password" with value or defaultValue prop`
            );
          }
        }
      }
    }
    expect(passwordLines.length).toBeGreaterThan(0);
  });

  it('no localStorage, sessionStorage, console.log, innerHTML, or dangerouslySetInnerHTML', () => {
    // The scan is not vacuous: it finds violations.
    expect(bannedIn('el.innerHTML = x; localStorage.x = 1')).toEqual(['localStorage', 'innerHTML']);
    const files = getAllFiles().filter((f) => !f.includes('test-helpers'));
    expect(files.length).toBeGreaterThan(10);
    const found: string[] = [];
    for (const f of files) {
      for (const b of bannedIn(readFileSync(f, 'utf8'))) found.push(`${relative(HUB, f)}: ${b}`);
    }
    expect(found).toEqual([]);
  });

  it('exact texts: reach note IP range', () => {
    const card = read('components/hub-settings/ai/ai-support-card.tsx');
    expect(card).toContain("(160.79.104.0/21)");
    expect(card).toContain("Claude desktop and claude.ai connect from Anthropic’s servers");
  });

  it('exact texts: egressText sentence', () => {
    const model = read('lib/hub-settings/ai/model.ts');
    expect(model).toContain(
      'return (\n    "What people send on the AI page, and what their apps return to it, goes to " +'
    );
  });

  it('exact texts: This core has no mcp-gate', () => {
    const card = read('components/hub-settings/ai/ai-support-card.tsx');
    expect(card).toContain('<b>This core has no mcp-gate.</b>');
  });

  it('exact texts: connection-length note', () => {
    const card = read('components/hub-settings/ai/ai-support-card.tsx');
    expect(card).toContain(
      "After that the person signs in again in their AI assistant. Access tokens last 5 minutes; refresh tokens don't rotate (Keycloak can't do it per client), so Disconnect and the limits above are what end a connection."
    );
  });

  it('"rotate" only appears as "don\'t rotate"', () => {
    const files = getAllFiles();
    for (const f of files) {
      const text = readFileSync(f, 'utf8');
      const rotateCount = (text.match(/rotate/gi) || []).length;
      const dontRotateCount = (text.match(/don't rotate/gi) || []).length;
      if (rotateCount > 0 && rotateCount !== dontRotateCount) {
        throw new Error(
          `${relative(HUB, f)}: "rotate" appears ${rotateCount} times, but only ${dontRotateCount} as "don't rotate"`
        );
      }
    }
  });

  it('provider-body.ts skips base_url for litellm', () => {
    const body = read('lib/hub-settings/ai/provider-body.ts');
    // The filter condition: not secret, and not (kind === "litellm" && name === "base_url").
    expect(body).toContain('kind.kind === "litellm" && f.name === "base_url"');
  });

  it('use-provider-submit.ts empties each secret input before its first await', () => {
    const submit = read('components/hub-settings/ai/use-provider-submit.ts');

    // The function takeSecrets reads and empties inputs synchronously (step 1).
    expect(submit).toContain('function takeSecrets(form: HTMLFormElement)');
    expect(submit).toContain("i.value = '';");

    // takeSecrets is called at the start of submit, before any await.
    const submitFn = submit.slice(submit.indexOf('const submit = React.useCallback('));
    expect(submitFn).toContain('const secrets = takeSecrets(form);');

    // The emptying (i.value = '') comes in the same synchronous block within takeSecrets.
    const takeSecretsFn = submit.slice(
      submit.indexOf('function takeSecrets(form: HTMLFormElement)'),
      submit.indexOf('}', submit.indexOf('function takeSecrets(form: HTMLFormElement)')) + 1
    );
    expect(takeSecretsFn).toContain("i.value = '';");
    expect(takeSecretsFn).not.toContain('await');

    // The first await in submit comes after takeSecrets is called.
    const afterTakeSecrets = submitFn.slice(submitFn.indexOf('const secrets = takeSecrets(form);'));
    const firstAwaitIndex = afterTakeSecrets.indexOf('await');
    const takeSecretsCallIndex = afterTakeSecrets.indexOf('takeSecrets(form)');
    expect(firstAwaitIndex).toBeGreaterThan(takeSecretsCallIndex);
  });

  it('name input pattern matches the spec', () => {
    const sheet = read('components/hub-settings/ai/provider-sheet.tsx');
    expect(sheet).toContain("export const NAME_PATTERN = '^[a-z][a-z0-9\\\\-]{0,30}$';");
  });
});
