import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceSignIn, SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { SignInTemplate } from './signin-template';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { PICK_KEY, fieldKey, refusalText } from '../../lib/settings/errors';
import { FAMILY_SETTINGS, familyPanel, familySignIn } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** The session has loaded (the block renders under it). */
async function ready() {
  await waitFor(() => expect(screen.queryByTestId('pc-session-loading')).toBeNull());
  await act(async () => {});
}

type Props = { panel: SettingsPanel; signin?: InstanceSignIn; signinError?: string; error?: string };

function Host({ panel, signin, signinError, error, report }: Props & { report: (d: Draft) => void }) {
  const [d, setD] = React.useState(() => initDraft(panel, signin, FAMILY_SETTINGS));
  React.useEffect(() => report(d), [report, d]);
  return <SignInTemplate draft={d} signin={signin} signinError={signinError} dispatch={(fn) => setD((x) => fn(x))} error={error} />;
}

function show(p: Partial<Props> = {}, session = makeSession(), routes: Record<string, Route> = {}) {
  const sent = serveEditors({ 'POST /api/signin/impact': () => json({ affected: [], unknown: '' }), ...routes }, session);
  const seen: { d?: Draft } = {};
  const props: Props = { panel: familyPanel, signin: familySignIn, ...p };
  const r = renderEditor(<Host {...props} report={(d) => void (seen.d = d)} />);
  return { ...r, seen, sent };
}

const blockedSignIn: InstanceSignIn = {
  ...familySignIn,
  blocked: [
    { user: 'tom', why: 'no security key yet' },
    { user: 'guest1', why: 'no security key yet' },
    { user: 'bob', why: 'password only' },
  ],
};

describe('<SignInTemplate>', () => {
  it("template pick lists people who can't meet it", async () => {
    const { container, seen, sent } = show({ signin: blockedSignIn });
    await ready();
    const box = container.querySelector('[data-signin-pick-section]')!;
    expect(box).toHaveTextContent('Sign-in');
    const sel = container.querySelector<HTMLSelectElement>('select[data-signin-pick]')!;
    expect(sel).toHaveAccessibleName('Sign-in template');
    expect(Array.from(sel.options).map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Default (Standard · 8.0 / 5)'],
      ['standard', 'Standard · 8.0 / 5'],
      ['strict', 'Strict · 10.0 / 5'],
    ]);
    expect(sel).toHaveValue('');
    expect(container.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('A passkey or a YubiKey.');
    const saved = container.querySelector('[data-signin-pick-saved]')!;
    expect(saved).toHaveTextContent(
      "3 people who can use Nextcloud · Family can't meet it: tom (no security key yet) · guest1 (no security key yet) · bob (password only) — they'll see what's missing when they open Nextcloud · Family"
    );
    expect(Array.from(saved.querySelectorAll('b')).map((c) => c.textContent)).toEqual(['tom', 'guest1', 'bob']);
    const link = screen.getByRole('link', { name: 'Sign-in methods ↗' });
    expect(link).toHaveAttribute('href', '/settings/?section=signin');
    expect(link).toHaveAttribute('target', '_blank');
    // The error slot is there, empty.
    const err = container.querySelector('[data-signin-pick-err]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Picking another: the sentence follows, the saved line goes, the body has the pick.
    await userEvent.selectOptions(sel, 'strict');
    expect(container.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('A YubiKey only.');
    expect(container.querySelector('[data-signin-pick-saved]')).toBeNull();
    expect(body(seen.d!)).toEqual({ sign_in_template: 'strict' });
    // The informational lines never add anything to the body; the only write-shaped request is the impact read.
    expect(sent.filter((s) => s.method !== 'GET' && s.path !== '/api/signin/impact')).toEqual([]);
    await userEvent.selectOptions(sel, '');
    expect(body(seen.d!)).toEqual({});
    expect(container.querySelector('[data-signin-pick-saved]')).not.toBeNull();
  });

  it('a refusal shows at the pick', async () => {
    const { container } = show({ error: 'Refused (409): "strict" is disabled: enable it first' });
    await ready();
    expect(container.querySelector('[data-signin-pick-err]')).toHaveTextContent('Refused (409): "strict" is disabled: enable it first');
  });

  it('everyone can meet it, the unknown case and a gone pick', async () => {
    const { container, unmount } = show();
    await ready();
    expect(container.querySelector('[data-signin-pick-saved]')).toHaveTextContent('Everyone who can use Nextcloud · Family can meet it.');
    unmount();
    const r2 = show({ panel: { ...familyPanel, sign_in_template: 'gone' }, signin: { ...familySignIn, people_unknown: 'the directory is syncing' } });
    await ready();
    const sel = r2.container.querySelector<HTMLSelectElement>('select[data-signin-pick]')!;
    expect(sel).toHaveValue('gone');
    expect(sel.selectedOptions[0]).toHaveTextContent('gone (not available: disabled or gone)');
    expect(r2.container.querySelector('[data-signin-pick-saved]')).toHaveTextContent("Who can't meet it isn't known: the directory is syncing");
  });

  it('mTLS, no template and a failed load: the old words, no pick', async () => {
    const a = show({ panel: { ...familyPanel, method: 'mtls' } });
    await ready();
    expect(a.container).toHaveTextContent('YubiKey certificate required');
    expect(a.container).toHaveTextContent(
      'This app checks a YubiKey certificate at the TLS handshake, on every request: it takes no sign-in template.'
    );
    expect(a.container.querySelector('[data-signin-pick]')).toBeNull();
    a.unmount();
    const b = show({ signin: { ...familySignIn, takes_template: false } });
    await ready();
    expect(b.container).toHaveTextContent('No Portcullis sign-in template');
    expect(b.container).toHaveTextContent('This app handles its own sign-in (or has none): no template applies.');
    expect(b.container.querySelector('[data-signin-pick]')).toBeNull();
    b.unmount();
    const c = show({ signin: undefined, signinError: 'Error 500: boom' });
    await ready();
    expect(c.container).toHaveTextContent("The sign-in choices couldn't be loaded: Error 500: boom.");
    expect(c.container.querySelector('[data-signin-pick]')).toBeNull();
  });

  it('while impersonating, the pick is off with the reason', async () => {
    const { container } = show({}, makeSession({ impersonation: IMPERSONATING }));
    await screen.findByText(READ_ONLY_REASON);
    expect(container.querySelector('select[data-signin-pick]')).toBeDisabled();
  });

  it('default first with value "", the saved pick sends nothing, mtls has no select', async () => {
    // TestInstanceSignInBody: a saved "strict" pick, one person who can't meet it.
    const signin: InstanceSignIn = { ...familySignIn, template: 'strict', inherits: false, blocked: [{ user: 'carol', why: 'password only' }] };
    const { container, seen } = show({ panel: { ...familyPanel, sign_in_template: 'strict' }, signin });
    await ready();
    const box = container.querySelector('[data-signin-pick-section]')!;
    expect(box).toHaveTextContent('Sign-in');
    const sel = box.querySelector<HTMLSelectElement>('select[data-signin-pick]')!;
    expect(sel).toHaveAttribute('data-saved', 'strict');
    expect(sel).toHaveAttribute('data-instance', FAMILY_SETTINGS);
    expect(sel).toHaveAttribute('data-name', 'Nextcloud · Family');
    expect(Array.from(sel.options).map((o) => [o.value, o.textContent, o.getAttribute('data-sentence')])).toEqual([
      ['', 'Default (Standard · 8.0 / 5)', 'A passkey or a YubiKey.'],
      ['standard', 'Standard · 8.0 / 5', 'A passkey or a YubiKey.'],
      ['strict', 'Strict · 10.0 / 5', 'A YubiKey only.'],
    ]);
    expect(sel).toHaveValue('strict');
    expect(box.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('A YubiKey only.');
    expect(box.querySelector('[data-signin-pick-saved] [data-signin-blocked]')).toHaveTextContent(
      "1 person who can use Nextcloud · Family can't meet it: carol (password only) — they'll see what's missing when they open Nextcloud · Family"
    );
    // The saved pick sends nothing; the default is "" (sent); another is its id.
    expect(body(seen.d!)).toEqual({});
    await userEvent.selectOptions(sel, '');
    expect(box.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('A passkey or a YubiKey.');
    expect(body(seen.d!)).toEqual({ sign_in_template: '' });
    await userEvent.selectOptions(sel, 'strict');
    expect(body(seen.d!)).toEqual({});
    await userEvent.selectOptions(sel, 'standard');
    expect(body(seen.d!)).toEqual({ sign_in_template: 'standard' });
    // A gone saved pick has no sentence.
    cleanup();
    const g = show({ panel: { ...familyPanel, sign_in_template: 'gone' } });
    await ready();
    const gsel = g.container.querySelector<HTMLSelectElement>('select[data-signin-pick]')!;
    expect(gsel.selectedOptions[0]).toHaveAttribute('data-sentence', '');
    expect(g.container.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('');
    // mTLS: the section, no select.
    cleanup();
    const m = show({ panel: { ...familyPanel, method: 'mtls' } });
    await ready();
    expect(m.container.querySelector('[data-signin-pick-section]')).toHaveTextContent('YubiKey certificate required');
    expect(m.container.querySelector('select')).toBeNull();
  });

  it('a new pick shows who it newly blocks, debounced, the latest wins; back shows the saved list', async () => {
    // TestInstancePickImpact.
    let answer: () => Response | Promise<Response> = () => json({ affected: [], unknown: '' });
    const signin: InstanceSignIn = { ...familySignIn, blocked: [{ user: 'dave', why: 'no method yet' }] };
    const { container, sent } = show({ signin }, makeSession(), { 'POST /api/signin/impact': () => answer() });
    await ready();
    const sel = container.querySelector<HTMLSelectElement>('select[data-signin-pick]')!;
    const impact = () => container.querySelector('[data-signin-pick-impact]')!;
    const posts = () => sent.filter((s) => s.method === 'POST' && s.path === '/api/signin/impact').map((s) => s.body);
    expect(impact()).toHaveAttribute('role', 'status');
    expect(impact()).not.toBeVisible();
    expect(container.querySelector('[data-signin-pick-saved]')).toHaveTextContent("1 person who can use Nextcloud · Family can't meet it: dave (no method yet)");

    // Two quick changes: "Checking…" at once, one read, for the latest, only this instance's entry.
    answer = () =>
      json({
        affected: [
          { kind: 'instance', instance: 'other', name: 'Other', blocked: [{ user: 'zed', why: 'x' }] },
          {
            kind: 'instance',
            instance: FAMILY_SETTINGS,
            name: 'Nextcloud · Family',
            blocked: [
              { user: 'bob', why: 'password only' },
              { user: 'carol', why: 'password only' },
            ],
          },
        ],
        unknown: '',
      });
    await userEvent.selectOptions(sel, 'standard');
    await userEvent.selectOptions(sel, 'strict');
    expect(container.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('A YubiKey only.');
    expect(container.querySelector('[data-signin-pick-saved]')).toBeNull();
    expect(impact()).toBeVisible();
    expect(impact()).toHaveTextContent('Checking who this choice blocks…');
    expect(posts()).toEqual([]);
    await waitFor(() => expect(impact().querySelector('[data-signin-blocked]')).not.toBeNull());
    expect(posts()).toEqual([{ instance: FAMILY_SETTINGS, pick: 'strict' }]);
    expect(impact()).toHaveTextContent(
      '2 people who can use Nextcloud · Family would no longer be able to sign in to it: bob (password only) · carol (password only) — if you save this choice'
    );
    expect(impact()).not.toHaveTextContent('zed');
    expect(Array.from(impact().querySelectorAll('b')).map((b) => b.textContent)).toEqual(['bob', 'carol']);

    // The latest wins: an older answer that arrives last is dropped.
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    answer = async () => {
      await held;
      return json({ affected: [{ kind: 'instance', instance: FAMILY_SETTINGS, name: 'Nextcloud · Family', blocked: [{ user: 'old', why: 'stale' }] }], unknown: '' });
    };
    await userEvent.selectOptions(sel, 'standard');
    await waitFor(() => expect(posts()).toHaveLength(2));
    answer = () => json({ affected: [], unknown: '' });
    await userEvent.selectOptions(sel, 'strict');
    await waitFor(() => expect(impact().querySelector('[data-signin-blocked-none]')).not.toBeNull());
    expect(impact()).toHaveTextContent('Nobody who can use Nextcloud · Family is newly blocked by this choice.');
    release();
    await act(async () => {
      await new Promise((r) => setTimeout(r, 20));
    });
    expect(impact()).not.toHaveTextContent('old');
    expect(impact().querySelector('[data-signin-blocked-none]')).not.toBeNull();

    // Unknown, a refusal, a failure.
    const next = async (v: string, a: typeof answer, want: string) => {
      answer = a;
      await userEvent.selectOptions(sel, v);
      await waitFor(() => expect(impact()).toHaveTextContent(want));
    };
    await next('standard', () => json({ affected: [], unknown: "Users & Groups can't be read" }), "Who this choice blocks isn't known: Users & Groups can't be read");
    await next('strict', () => json({ error: '"Strict" is disabled: enable it first' }, 409), 'Refused: "Strict" is disabled: enable it first');
    await next('standard', () => json({ error: 'boom' }, 500), "Who this choice blocks couldn't be worked out: boom");

    // A long list: 12 names and "and N more"; the count is of everyone.
    const many = Array.from({ length: 20 }, (_, i) => ({ user: 'user' + i, why: 'synced passkey only' }));
    await next(
      'strict',
      () => json({ affected: [{ kind: 'instance', instance: FAMILY_SETTINGS, name: 'Nextcloud · Family', blocked: many }], unknown: '' }),
      '20 people who can use Nextcloud · Family would no longer be able to sign in to it'
    );
    expect(impact()).toHaveTextContent('user11 (synced passkey only) · and 8 more — if you save this choice');
    expect(impact()).not.toHaveTextContent('user12');

    // Back to the saved choice: the saved list again, the impact hidden and empty, no read.
    const before = posts().length;
    await userEvent.selectOptions(sel, '');
    expect(container.querySelector('[data-signin-pick-saved]')).toHaveTextContent("1 person who can use Nextcloud · Family can't meet it");
    expect(impact()).not.toBeVisible();
    expect(impact()).toHaveTextContent('');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 350));
    });
    expect(posts()).toHaveLength(before);
  });

  it('pick refusals by field only', async () => {
    // TestPickRefusalMatchesHub's UI half: the tab places a refusal by its field (fieldKey), never by its words.
    const draft = initDraft(familyPanel, familySignIn, FAMILY_SETTINGS);
    const at = (field: string | undefined, message: string, status = 409) => {
      const e = { field, message, status };
      return fieldKey(e, draft) === PICK_KEY ? refusalText(e) : undefined;
    };
    const shown = at('sign_in_template', '"parked" is disabled: enable it first');
    expect(shown).toBe('Refused (409): "parked" is disabled: enable it first');
    const a = show({ error: shown });
    await ready();
    expect(a.container.querySelector('[data-signin-pick-err]')).toHaveTextContent('Refused (409): "parked" is disabled: enable it first');
    a.unmount();
    for (const [field, msg] of [
      ['settings.retention', 'setting retention: must be a number'],
      [undefined, '"parked" is disabled: enable it first'],
      ['', 'sign-in template "Bad Id!" is not a valid id'],
    ] as const) {
      const e = at(field, msg);
      expect(e).toBeUndefined();
      const r = show({ error: e });
      await ready();
      expect(r.container.querySelector('[data-signin-pick-err]')).toHaveTextContent('');
      r.unmount();
    }
  });
});
