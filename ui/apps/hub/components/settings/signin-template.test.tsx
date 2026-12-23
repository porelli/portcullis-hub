import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { InstanceSignIn, SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { SignInTemplate } from './signin-template';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { FAMILY_SETTINGS, familyPanel, familySignIn } from '../../test/fixtures/settings';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../packages/ui/test/session-fixture';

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

function show(p: Partial<Props> = {}, session = makeSession()) {
  const sent = serveEditors({}, session);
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
    expect(box).toHaveTextContent('Sign-in template');
    const sel = container.querySelector<HTMLSelectElement>('select[data-signin-pick]')!;
    expect(sel).toHaveAccessibleName('Sign-in template');
    expect(Array.from(sel.options).map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Standard (the server default)'],
      ['standard', 'Standard'],
      ['strict', 'Strict'],
    ]);
    expect(sel).toHaveValue('');
    expect(container.querySelector('[data-signin-pick-sentence]')).toHaveTextContent('A passkey or a YubiKey.');
    const saved = container.querySelector('[data-signin-pick-saved]')!;
    expect(saved).toHaveTextContent(
      "3 people with access can't meet it: tom, guest1 (no security key yet); bob (password only)."
    );
    expect(Array.from(saved.querySelectorAll('code')).map((c) => c.textContent)).toEqual(['tom', 'guest1', 'bob']);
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
    // The informational line never adds anything to the body, nor any request.
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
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
});
