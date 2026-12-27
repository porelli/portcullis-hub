import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { cancelFreshAuth, type FreshAuthInfo } from '@portcullis/ui';
import type { VPNDeviceConfig, VPNSession } from '@portcullis/api';
import { useVPNSession } from '../lib/session';
import { AddCard } from './add-card';
import {
  AXE,
  CFG,
  FRESH,
  PRIV,
  PUB,
  fakePopup,
  fakeX25519,
  json,
  makeVPNSession,
  renderVPN,
  serveVPN,
  writes,
} from '../test/fixtures';

afterEach(() => {
  cancelFreshAuth();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

type Shown = { name: string; cfg: VPNDeviceConfig; privateKey: string };

function Harness({ fresh = FRESH, shown }: { fresh?: FreshAuthInfo | null; shown: Shown[] }) {
  const session = useVPNSession();
  const [status, setStatus] = React.useState('');
  return (
    <>
      <AddCard
        session={session}
        fresh={fresh}
        onConfig={(name, cfg, privateKey) => shown.push({ name, cfg, privateKey })}
        onStatus={setStatus}
      />
      <p role="status">{status}</p>
    </>
  );
}

async function mount(opts: { session?: VPNSession; fresh?: FreshAuthInfo | null; post?: () => Response } = {}) {
  const sent = serveVPN({ 'POST /vpn/api/devices': opts.post ?? (() => json(CFG, 201)) }, { session: opts.session });
  const shown: Shown[] = [];
  const r = renderVPN(<Harness fresh={opts.fresh === undefined ? FRESH : opts.fresh} shown={shown} />);
  await waitFor(() => expect(r.container.querySelector('#vpn-add')).not.toBeNull());
  return { sent, shown, ...r };
}

const nameField = () => screen.getByLabelText('New device name') as HTMLInputElement;
const addButton = () => screen.getByRole('button', { name: 'Add device' });

describe('<AddCard>', () => {
  it('the popup opens inside the click; a bad name opens nothing', async () => {
    const { open } = fakePopup();
    const gen = fakeX25519();
    const { sent } = await mount();
    expect(nameField()).toHaveAttribute('id', 'vpn-name');
    expect(nameField()).toHaveAttribute('data-vpn-name');
    expect(nameField()).toHaveAttribute('maxLength', '64');
    expect(addButton()).toHaveAttribute('data-vpn-act', 'add');

    // An empty name and 65 characters: the message, inline, and no popup.
    fireEvent.click(addButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Name the device (1–64 characters).');
    expect(open).not.toHaveBeenCalled();
    fireEvent.change(nameField(), { target: { value: 'a'.repeat(65) } });
    fireEvent.click(addButton());
    expect(await screen.findByRole('alert')).toHaveTextContent('Name the device (1–64 characters).');
    expect(open).not.toHaveBeenCalled();

    // A good name: window.open is called before the click handler returns.
    fireEvent.change(nameField(), { target: { value: 'bob-work-laptop' } });
    let during = 0;
    act(() => {
      fireEvent.click(addButton());
      during = open.mock.calls.length;
    });
    expect(during).toBe(1);

    // A cancelled sign-in: nothing shown, no key made, nothing posted.
    act(() => cancelFreshAuth());
    await waitFor(() => expect(addButton()).not.toBeDisabled());
    expect(screen.queryByRole('alert')).toBeNull();
    expect(gen).not.toHaveBeenCalled();
    expect(writes(sent)).toEqual([]);
  });

  it('add: the five-key body, the config shown, the key dropped', async () => {
    const { open, answer } = fakePopup();
    fakeX25519();
    const { sent, shown, container } = await mount();
    fireEvent.change(nameField(), { target: { value: '  bob-work-laptop ' } });
    fireEvent.click(addButton());
    expect(open).toHaveBeenCalledTimes(1);
    await answer('code-1');
    await waitFor(() => expect(shown).toHaveLength(1));

    const posts = writes(sent);
    expect(posts).toHaveLength(1);
    expect(posts[0]!.path).toBe('/vpn/api/devices');
    expect(Object.keys(posts[0]!.body!).sort()).toEqual(['code', 'code_verifier', 'name', 'nonce', 'public_key']);
    expect(posts[0]!.body).toMatchObject({ name: 'bob-work-laptop', public_key: PUB, code: 'code-1' });
    expect(posts[0]!.headers['content-type']).toContain('application/json');
    // The private key went to the panel only: in no request's URL, headers or body.
    expect(shown[0]).toEqual({ name: 'bob-work-laptop', cfg: CFG, privateKey: PRIV });
    for (const s of sent) expect(JSON.stringify(s)).not.toContain(PRIV);
    // The field is cleared; the card holds no key.
    await waitFor(() => expect(nameField().value).toBe(''));
    expect(container.innerHTML).not.toContain(PRIV);
    expect((await axe(container, AXE)).violations).toEqual([]);
  });

  it('no X25519, 409 and 403 stay inline; adding off', async () => {
    const { answer } = fakePopup();
    fakeX25519({ fail: 'The operation is not supported.' });
    const a = await mount();
    fireEvent.change(nameField(), { target: { value: 'bob-work-laptop' } });
    fireEvent.click(addButton());
    await answer();
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "This browser can't make WireGuard keys (X25519): The operation is not supported. Try a current Chrome, Firefox or Safari."
    );
    expect(writes(a.sent)).toEqual([]);
    expect(a.shown).toEqual([]);
    a.unmount();
    vi.restoreAllMocks();

    // 409 (the limit) and 403: the Hub's text, inline under Add, no toast.
    for (const [status, text] of [
      [409, 'at most 3 devices per person'],
      [403, 'You are not allowed to use the VPN.'],
    ] as const) {
      const p = fakePopup();
      fakeX25519();
      const b = await mount({ post: () => new Response(text, { status }) });
      fireEvent.change(nameField(), { target: { value: 'bob-work-laptop' } });
      fireEvent.click(addButton());
      await p.answer();
      const alert = await screen.findByRole('alert');
      expect(alert).toHaveTextContent(text);
      expect(alert.closest('#vpn-add')).not.toBeNull();
      expect(document.querySelector('[data-sonner-toast]')).toBeNull();
      expect(b.shown).toEqual([]);
      b.unmount();
      cancelFreshAuth();
      vi.restoreAllMocks();
    }

    // No fresh sign-in on this page: only the line.
    const c = await mount({ fresh: null });
    expect(screen.getByText("Adding a device isn't available right now.")).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Add device' })).toBeNull();
    c.unmount();
  });

  it('vpn.can_add false: the reason replaces the form; an unknown why says not available', async () => {
    const cases: [VPNSession['vpn'], string][] = [
      [{ can_add: false, why: 'vpn_off', max_devices: 3 }, 'The VPN is off.'],
      [{ can_add: false, why: 'not_allowed', max_devices: 3 }, 'You are not allowed to use the VPN.'],
      [
        { can_add: false, why: 'directory_unavailable', max_devices: 3 },
        'The directory is unavailable: try again later.',
      ],
      [
        { can_add: false, why: 'device_limit', max_devices: 3 },
        'You have the most devices allowed (3). Remove one to add another.',
      ],
      [
        { can_add: false, why: 'something_new' as 'vpn_off', max_devices: 3 },
        "Adding a device isn't available right now.",
      ],
    ];
    for (const [vpn, text] of cases) {
      const r = await mount({ session: makeVPNSession({ vpn }) });
      expect(screen.getByText(text)).toBeInTheDocument();
      expect(screen.queryByRole('button', { name: 'Add device' })).toBeNull();
      r.unmount();
      vi.unstubAllGlobals();
    }
    const r = await mount({ session: makeVPNSession({ fresh_auth: { available: false, why: 'unavailable' } }) });
    expect(screen.getByText("Adding a device isn't available right now.")).toBeInTheDocument();
    r.unmount();
  });
});
