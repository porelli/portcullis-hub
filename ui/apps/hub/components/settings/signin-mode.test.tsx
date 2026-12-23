import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { SignInMode } from './signin-mode';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { FAMILY_SETTINGS, familyPanel } from '../../test/fixtures/settings';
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

function Host({ panel, report, error }: { panel: SettingsPanel; report: (d: Draft) => void; error?: string }) {
  const [d, setD] = React.useState(() => initDraft(panel, undefined, FAMILY_SETTINGS));
  React.useEffect(() => report(d), [report, d]);
  return <SignInMode draft={d} dispatch={(fn) => setD((x) => fn(x))} error={error} />;
}

function show(panel: SettingsPanel = familyPanel, error?: string, session = makeSession()) {
  serveEditors({}, session);
  const seen: { d?: Draft } = {};
  const r = renderEditor(<Host panel={panel} report={(d) => void (seen.d = d)} error={error} />);
  return { ...r, seen };
}

const radios = (c: HTMLElement) => Array.from(c.querySelectorAll<HTMLInputElement>('input[data-signin-toggle]'));

describe('<SignInMode>', () => {
  it('sign-in mode words and the native warning', async () => {
    const panel: SettingsPanel = {
      ...familyPanel,
      sign_in: { mode: 'gateway', allow_without_gateway: true, access_group: 'users_firefly', note: 'For apps people open from their own client.' },
    };
    const { container, seen } = show(panel);
    await ready();
    const box = container.querySelector('[data-signin-mode]')!;
    expect(box).toHaveTextContent('Sign-in mode');
    const [gw, nat] = radios(container);
    expect(gw).toHaveAccessibleName("Portcullis sign-in, then the app's own login");
    expect(nat).toHaveAccessibleName("App's own login only");
    expect(gw).toBeChecked();
    expect(nat).not.toBeChecked();
    expect(box).toHaveTextContent("Members of users_firefly only reach the app's login page; the sign-in template below applies on every request.");
    expect(box.querySelector('a')).toHaveTextContent('users_firefly');
    expect(box).toHaveTextContent('For apps people open from their own client.');
    // Saved and gateway: no warning, nothing pending.
    expect(container.querySelector('[data-signin-warn]')).toBeNull();
    expect(container.querySelector('[data-signin-pending]')).toBeNull();
    expect(body(seen.d!)).toEqual({});
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(nat!);
    expect(nat).toBeChecked();
    expect(container.querySelector('[data-signin-warn]')).toHaveTextContent(
      "No Portcullis in front of this app: no forward-auth, no group-gate, no hardware key. Anyone on the internet reaches the app's own login page (TLS tier public@file); only the app's own accounts protect it."
    );
    expect(container.querySelector('[data-signin-warn] code')).toHaveTextContent('public@file');
    expect(container.querySelector('[data-signin-pending]')).toHaveTextContent(
      'Save to apply: the sign-in template below follows the sign-in mode after saving.'
    );
    expect(body(seen.d!)).toEqual({ sign_in: 'native' });

    // Back to the saved mode: nothing to save, no pending line.
    await userEvent.click(gw!);
    expect(body(seen.d!)).toEqual({});
    expect(container.querySelector('[data-signin-pending]')).toBeNull();
    expect(container.querySelector('[data-signin-warn]')).toBeNull();
  });

  it('any signed-in user, a blocked note, and a refusal at the block', async () => {
    const panel: SettingsPanel = {
      ...familyPanel,
      sign_in: { mode: 'native', allow_without_gateway: true, blocked: 'The app’s own login is off while public exceptions are on.' },
    };
    const { container } = show(panel, 'this template doesn’t allow it');
    await ready();
    const box = container.querySelector('[data-signin-mode]')!;
    expect(box).toHaveTextContent("Any signed-in user reach the app's login page; the sign-in template below applies on every request.");
    expect(radios(container)[1]).toBeChecked();
    // Saved native: the warning shows, nothing pending.
    expect(container.querySelector('[data-signin-warn]')).not.toBeNull();
    expect(container.querySelector('[data-signin-pending]')).toBeNull();
    expect(box).toHaveTextContent('The app’s own login is off while public exceptions are on.');
    const err = container.querySelector('[data-signin-err]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('this template doesn’t allow it');
  });

  it('the native choice is off with its reason when the template forbids it', async () => {
    const panel: SettingsPanel = { ...familyPanel, sign_in: { mode: 'gateway', allow_without_gateway: false } };
    const { container, seen } = show(panel);
    await ready();
    const [gw, nat] = radios(container);
    expect(nat).toBeDisabled();
    expect(gw).toBeEnabled();
    expect(container.querySelector('[data-signin-mode]')).toHaveTextContent("App's own login only — not allowed by this template");
    // A click on the disabled radio sends nothing.
    await userEvent.click(nat!);
    expect(nat).not.toBeChecked();
    expect(body(seen.d!)).toEqual({});
  });

  it('no sign-in block: nothing', async () => {
    const { container } = show({ ...familyPanel, sign_in: undefined });
    await ready();
    expect(container.querySelector('[data-signin-mode]')).toBeNull();
  });

  it('while impersonating, both choices are off with the reason', async () => {
    const { container } = show(familyPanel, undefined, makeSession({ impersonation: IMPERSONATING }));
    await screen.findByText(READ_ONLY_REASON);
    for (const r of radios(container)) expect(r).toBeDisabled();
  });
});
