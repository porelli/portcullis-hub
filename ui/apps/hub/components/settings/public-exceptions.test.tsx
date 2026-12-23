import { describe, it, expect, afterEach, vi } from 'vitest';
import * as React from 'react';
import { act, cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { SettingsPanel } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { PublicExceptions } from './public-exceptions';
import { type Draft, body, initDraft } from '../../lib/settings/draft';
import { PUBLIC_KEY } from '../../lib/settings/errors';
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

type PA = NonNullable<SettingsPanel['public_access']>;
const T1 = 'Xk2pQe9LmZ4aR7t';
const T2 = 'b8NcV1wQz0PdLs3';

/** The mockup's Nextcloud public block: listed mode, two shares, open. */
const pa: PA = {
  ...familyPanel.public_access!,
  description: 'Public share links (files and folders shared “with a link”).',
  paths: [
    { prefix: '/s/{token}', description: 'a shared file or folder' },
    { prefix: '/apps/files_sharing/', description: "the share page's scripts", supporting: true },
  ],
  credential_cookies: ['nc_session_id', 'nc_token'],
  credential_query: ['access_token'],
  max_tokens: 50,
  enabled: true,
  explicit: true,
  tokens: [T1, T2],
  active: true,
  published: ['/s/' + T1, '/s/' + T2],
  policy_tier: 'protected@file',
  tier_when_active: 'default',
  method: 'oidc',
};

function Host({
  panel,
  report,
  error,
  onInvalid,
}: {
  panel: SettingsPanel;
  report: (d: Draft) => void;
  error?: string;
  onInvalid?: (k: string, m: string | null) => void;
}) {
  const [d, setD] = React.useState(() => initDraft(panel, undefined, FAMILY_SETTINGS));
  React.useEffect(() => report(d), [report, d]);
  return <PublicExceptions draft={d} dispatch={(fn) => setD((x) => fn(x))} error={error} onInvalid={onInvalid} />;
}

function show(p: PA | null = pa, extra: { error?: string; onInvalid?: (k: string, m: string | null) => void } = {}, session = makeSession()) {
  serveEditors({}, session);
  const seen: { d?: Draft } = {};
  const r = renderEditor(<Host panel={{ ...familyPanel, public_access: p || undefined }} report={(d) => void (seen.d = d)} {...extra} />);
  return { ...r, seen };
}

const tokensOf = (c: HTMLElement) => Array.from(c.querySelectorAll('[data-pub-token] code')).map((x) => x.textContent);

describe('<PublicExceptions>', () => {
  it('public exceptions: token rule, remove, active line', async () => {
    const onInvalid = vi.fn();
    const { container, seen } = show(pa, { onInvalid });
    await ready();
    const box = container.querySelector('[data-public-id]')!;
    expect(box).toHaveAttribute('data-public-id', FAMILY_SETTINGS);
    expect(box).toHaveTextContent('Public share links (files and folders shared “with a link”).');
    expect(box).toHaveTextContent(
      "Requests to these paths skip Portcullis entirely: no forward-auth, no group-gate, no hardware key. Anyone on the internet can reach them; only the app's own checks (share token, share password, expiry) apply."
    );
    expect(box).toHaveTextContent(
      "On these paths the Hub strips Authorization, Proxy-Authorization and identity headers, and requests carrying the app's login cookies (nc_session_id, nc_token) stay behind the gateway, as do requests with access_token in the query, so app logins can't bypass the hardware key."
    );
    expect(box).toHaveTextContent('/s/{token} — a shared file or folder (per share)');
    expect(box).toHaveTextContent("/apps/files_sharing/ — the share page's scripts (supporting, always opened, static files only)");
    // The protected-tier warning, verbatim.
    expect(container.querySelector('[data-public-tier]')).toHaveTextContent(
      "This app's policy requires a YubiKey certificate at the TLS handshake (protected@file). While a public path is open, ALL of its routers use default instead (Traefik picks TLS options per host; this applies to protected@file and protected-any@file alike). group-gate still requires a valid, unrevoked certificate of the right kind matching the user on every gated request."
    );
    expect(screen.getByRole('checkbox', { name: 'Allow public exceptions' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Use the template default (off)' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'Only listed shares' })).toBeChecked();
    expect(screen.getByRole('radio', { name: 'All shares' })).not.toBeChecked();
    expect(box).toHaveTextContent('Listed shares (2/50):');
    expect(tokensOf(container)).toEqual([T1, T2]);
    expect(box).toHaveTextContent('Tokens must match [A-Za-z0-9]{15}. With no listed share nothing is opened.');
    expect(container.querySelector('[data-public-active]')).toHaveTextContent('Active: /s/' + T1 + ', /s/' + T2 + ' on family.example.org');
    expect(body(seen.d!)).toEqual({});
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Remove: the token goes from the list and the body.
    const rm = container.querySelectorAll<HTMLButtonElement>('[data-pub-token-remove]');
    expect(rm).toHaveLength(2);
    expect(rm[0]).toHaveAccessibleName('Remove ' + T1);
    await userEvent.click(rm[0]!);
    expect(tokensOf(container)).toEqual([T2]);
    expect(box).toHaveTextContent('Listed shares (1/50):');
    expect(body(seen.d!)).toEqual({ public_access: true, public_mode: 'listed', public_tokens: [T2] });

    // The token rule: a bare token that doesn't match is refused inline, naming the line, never the token.
    const add = screen.getByRole('textbox', { name: 'Add listed shares' });
    expect(add).toHaveAttribute('placeholder', 'Paste share URLs or tokens, one per line');
    await userEvent.type(add, 'short');
    const err = container.querySelector('[data-public-new-err]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('Line 1: tokens must match [A-Za-z0-9]{15}.');
    expect(err).not.toHaveTextContent('short');
    expect(onInvalid).toHaveBeenLastCalledWith(PUBLIC_KEY, 'Line 1: tokens must match [A-Za-z0-9]{15}.');
    await userEvent.clear(add);
    // A good token and a share URL (the server reads the token out of it) pass.
    await userEvent.type(add, 'AbCdEf123456789{enter}https://family.example.org/s/' + T1);
    expect(container.querySelector('[data-public-new-err]')).toBeNull();
    expect(onInvalid).toHaveBeenLastCalledWith(PUBLIC_KEY, null);
    expect(body(seen.d!).public_tokens).toEqual([T2, 'AbCdEf123456789', 'https://family.example.org/s/' + T1]);

    // All shares, then back to the template default.
    await userEvent.click(screen.getByRole('radio', { name: 'All shares' }));
    expect(body(seen.d!).public_mode).toBe('all');
    await userEvent.click(screen.getByRole('checkbox', { name: 'Use the template default (off)' }));
    expect(body(seen.d!).public_access).toBe('default');
  });

  it('inactive, blocked, invalid tokens, an error and a refusal', async () => {
    const { container } = show(
      { ...pa, active: false, blocked: 'Blocked: VPN-only access is on.', invalid_tokens: ['zzzzzzzzzzzzzzz'], error: 'routers failed', tier_when_active: pa.policy_tier },
      { error: 'at most 50 listed shares per app (got 51)' }
    );
    await ready();
    expect(container.querySelector('[data-public-active]')).toHaveTextContent('No public router is generated.');
    expect(container.querySelector('[data-public-tier]')).toBeNull();
    expect(container).toHaveTextContent('Blocked: VPN-only access is on.');
    expect(container).toHaveTextContent('Not opened (no longer valid for this template): zzzzzzzzzzzzzzz. Saving removes them.');
    expect(container).toHaveTextContent('routers failed');
    const err = container.querySelector('[data-public-err]')!;
    expect(err).toHaveAttribute('role', 'alert');
    expect(err).toHaveTextContent('at most 50 listed shares per app (got 51)');
  });

  it('no listed shares possible: no mode, list or add', async () => {
    const { container, seen } = show({ ...pa, listed_possible: false, tokens: [] });
    await ready();
    expect(container.querySelector('[data-pub-token-remove]')).toBeNull();
    expect(screen.queryByRole('radio')).toBeNull();
    expect(screen.queryByRole('textbox')).toBeNull();
    await userEvent.click(screen.getByRole('checkbox', { name: 'Allow public exceptions' }));
    expect(body(seen.d!)).toEqual({ public_access: false });
  });

  it('no public block: nothing', async () => {
    const { container } = show(null);
    await ready();
    expect(container.querySelector('[data-public-id]')).toBeNull();
  });

  it('while impersonating, every control is off with the reason', async () => {
    const { container } = show(pa, {}, makeSession({ impersonation: IMPERSONATING }));
    await screen.findAllByText(READ_ONLY_REASON);
    for (const el of Array.from(container.querySelectorAll<HTMLInputElement>('input, textarea, button'))) expect(el).toBeDisabled();
    for (const b of Array.from(container.querySelectorAll('[data-pub-token-remove]'))) expect(b).toHaveAttribute('title', READ_ONLY_REASON);
  });
});
