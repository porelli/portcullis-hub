/**
 * Plan 7a Task 8: Settings → Sign-in's safety checks.
 *
 * - hostile text renders literally everywhere (TestSignInRenderEscapes,
 *   Review Focus 4): with markup in every Hub string, the tables, the
 *   editor, the impact dialog, the impersonation card and the instance
 *   pick show it as text, and nothing it names is ever drawn or run.
 * - no markup sinks or inline handlers (TestSignInNoInlineHandlers): a
 *   source scan of the Sign-in code.
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { InstanceSignIn } from '@portcullis/api';
import { ConfirmProvider, Toaster } from '@portcullis/ui';
import { SigninSection } from '../components/hub-settings/sections/signin';
import { SectionStatusLine, SectionStatusProvider } from '../components/hub-settings/section-status';
import { SignInTemplate } from '../components/settings/signin-template';
import { type Draft, initDraft } from '../lib/settings/draft';
import { stubWide } from './test-render';
import { renderEditor, serveEditors } from './editor-render';
import { FAMILY_SETTINGS, familyPanel, familySignIn } from './fixtures/settings';
import { HOSTILE, HOSTILE_IMPACT, HOSTILE_IMPERSONATIONS, HOSTILE_PREVIEW, hostileView } from './fixtures/signin';
import { json, makeSession, mockApi, newQueryClient, renderWithSession } from '../../../packages/ui/test/session-fixture';

declare global {
  interface Window {
    __pcPwned?: number;
  }
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  delete window.__pcPwned;
});

const H = (what: string) => what + ' ' + HOSTILE;

/** Nothing the hostile text names was drawn or run. */
function expectInert() {
  expect(document.querySelectorAll('img, script, [data-pwned], [onerror]')).toHaveLength(0);
  expect(window.__pcPwned).toBeUndefined();
}

/** el's text holds each hostile string, as typed. */
function expectLiteral(el: Element, whats: string[]) {
  const text = el.textContent || '';
  for (const w of whats) expect(text, w).toContain(H(w));
}

function mountSection() {
  stubWide(true);
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/signin': () => json(hostileView()),
    'GET /api/impersonations': () => json(HOSTILE_IMPERSONATIONS),
    'GET /api/nav-counts': () => json({}),
    'POST /api/signin/templates/preview': () => json(HOSTILE_PREVIEW),
    'POST /api/signin/impact': () => json(HOSTILE_IMPACT),
  });
  return renderWithSession(
    <ConfirmProvider>
      <SectionStatusProvider>
        <SectionStatusLine />
        <SigninSection query={new URLSearchParams()} />
      </SectionStatusProvider>
      <Toaster />
    </ConfirmProvider>,
    newQueryClient()
  );
}

function PickHost({ signin }: { signin: InstanceSignIn }) {
  const [d, setD] = React.useState<Draft>(() => initDraft(familyPanel, signin, FAMILY_SETTINGS));
  return <SignInTemplate draft={d} signin={signin} dispatch={(fn) => setD((x) => fn(x))} />;
}

describe('Sign-in safety', () => {
  it('hostile text renders literally everywhere', async () => {
    const { container } = mountSection();
    const root = await waitFor(() => {
      const el = container.querySelector('#signin-root');
      expect(el?.querySelector('[data-signin-template-row="family"]')).toBeTruthy();
      return el as HTMLElement;
    });
    await waitFor(() => expect(root.querySelector('[data-signin-imp-row]')).not.toBeNull());

    // The tables, the warnings and the impersonation card.
    expectLiteral(root.querySelector('#methods')!, ['YubiKey touch', 'locked']);
    expectLiteral(root.querySelector('[data-signin-template-row="family"]')!, ['Family', 'Sentence', 'Problem', 'Use']);
    expectLiteral(root.querySelector('#core-pages')!, ['Core warning', 'Family']);
    expectLiteral(root.querySelector('[data-signin-mds]')!, ['FIDO']);
    expectLiteral(root.querySelector('[data-signin-limits-warning]')!, ['Limits']);
    expectLiteral(root.querySelector('[data-signin-imp-row]')!, ['admin', 'person', 'reason']);
    expectInert();

    // The editor: its title, the preview's score reason, sentence, problem and who it affects.
    fireEvent.click(root.querySelector('[data-signin-action="edit"][data-id="family"]')!);
    const sheet = await waitFor(() => {
      const el = document.querySelector('[data-signin-editor]');
      expect(el?.querySelector('[data-signin-sentence]')?.textContent).toBe(H('Preview sentence'));
      return el as HTMLElement;
    });
    expect((sheet.querySelector('[data-signin-field="name"]') as HTMLInputElement).value).toBe(H('Family'));
    expectLiteral(sheet, ['Edit template: Family', 'Use', 'Preview reason', 'Preview sentence', 'Preview problem', 'App', 'user', 'why']);
    expectInert();
    fireEvent.click(sheet.querySelector('[data-signin-action="cancel"]')!);
    await waitFor(() => expect(document.querySelector('[data-signin-editor]')).toBeNull());

    // The impact dialog: Password off asks with the hostile answer.
    fireEvent.click(root.querySelector('[data-signin-action="method"][data-method="password"]')!);
    const dlg = await waitFor(() => {
      const el = document.querySelector('[data-signin-impact]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expectLiteral(dlg, ['App', 'user', 'why']);
    expectInert();
    fireEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('[data-signin-impact]')).toBeNull());

    // Stop… names them as text too.
    fireEvent.click(root.querySelector('[data-signin-action="imp-stop"]')!);
    const stop = await waitFor(() => {
      const el = document.querySelector('[data-signin-imp-stop]');
      expect(el).not.toBeNull();
      return el as HTMLElement;
    });
    expectLiteral(stop, ['admin', 'person']);
    expectInert();
  });

  it('hostile text in the instance pick renders literally', async () => {
    const signin: InstanceSignIn = {
      ...familySignIn,
      name: H('Instance'),
      choices: familySignIn.choices.map((c) =>
        c.id === 'strict' ? { ...c, name: H('Choice'), sentence: H('Choice sentence') } : c
      ),
      blocked: [{ user: H('saved user'), why: H('saved why') }],
    };
    serveEditors({ 'POST /api/signin/impact': () => json(HOSTILE_IMPACT) }, makeSession());
    const { container } = renderEditor(<PickHost signin={{ ...signin, instance: 'nextcloud-family' }} />);
    await waitFor(() => expect(screen.queryByTestId('pc-session-loading')).toBeNull());
    await act(async () => {});
    const box = await waitFor(() => {
      const el = container.querySelector('[data-signin-pick-section]');
      expect(el?.querySelector('select')).toBeTruthy();
      return el as HTMLElement;
    });
    const sel = box.querySelector('select') as HTMLSelectElement;
    expect([...sel.options].map((o) => o.textContent)).toContain(H('Choice') + ' · 10.0 / 5');
    expectLiteral(box.querySelector('[data-signin-pick-saved]')!, ['Instance', 'saved user', 'saved why']);
    await userEvent.selectOptions(sel, 'strict');
    expect(box.querySelector('[data-signin-pick-sentence]')!.textContent).toBe(H('Choice sentence'));
    await waitFor(() => expect(box.querySelector('[data-signin-pick-impact] [data-signin-blocked]')).not.toBeNull(), {
      timeout: 2000,
    });
    expectLiteral(box.querySelector('[data-signin-pick-impact]')!, ['Instance', 'user', 'why']);
    expectInert();
  });

  it('no markup sinks or inline handlers', () => {
    const HUB = join(__dirname, '..');
    const sources = (dir: string): string[] =>
      readdirSync(dir).flatMap((name) => {
        const p = join(dir, name);
        if (statSync(p).isDirectory()) return sources(p);
        return /\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name) ? [p] : [];
      });
    const BANNED: [string, RegExp][] = [
      ['dangerouslySetInnerHTML', /dangerouslySetInnerHTML/],
      ['innerHTML', /innerHTML/],
      ['javascript:', /javascript:/i],
      ['eval(', /\beval\(/],
      // An inline handler in markup or a string ("onclick=", 'onerror="…"'); JSX's onClick={…} is React's.
      ['on…=', /\bon[a-z]+\s*=\s*["'`]/i],
    ];
    const bannedIn = (text: string) => BANNED.filter(([, re]) => re.test(text)).map(([name]) => name);
    // The scan isn't vacuous: it flags each.
    expect(bannedIn('a.innerHTML = 1; <div dangerouslySetInnerHTML /> href="javascript:x" eval(s) <b onclick="x">')).toEqual([
      'dangerouslySetInnerHTML',
      'innerHTML',
      'javascript:',
      'eval(',
      'on…=',
    ]);
    expect(bannedIn('<Button onClick={() => go()} />')).toEqual([]);

    const files = [
      ...sources(join(HUB, 'components/hub-settings/signin')),
      ...sources(join(HUB, 'lib/hub-settings/signin')),
      join(HUB, 'components/hub-settings/sections/signin.tsx'),
      join(HUB, 'components/settings/signin-template.tsx'),
    ];
    expect(files.length).toBeGreaterThan(15);
    const found: string[] = [];
    for (const f of files) for (const b of bannedIn(readFileSync(f, 'utf8'))) found.push(`${relative(HUB, f)}: ${b}`);
    expect(found).toEqual([]);
  });
});
