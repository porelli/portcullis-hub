/**
 * The VPN page's test helpers: the reduced session (exactly the six keys of
 * GET /vpn/api/session), the devices view, and a render inside the real
 * providers (BaseProviders + VPNSessionProvider) over mockApi.
 */
import * as React from 'react';
import { expect, vi } from 'vitest';
import { render, waitFor, type RenderResult } from '@testing-library/react';
import type { VPNDeviceConfig, VPNDeviceView, VPNSession } from '@portcullis/api';
import { BaseProviders, type FreshAuthInfo } from '@portcullis/ui';
import { VPNSessionProvider } from '../lib/session';
import { json, mockApi } from '../../../packages/ui/test/session-fixture';

export { json, mockApi };

/** vitest-axe's options (jsdom computes no colours: contrast is Playwright's). */
export const AXE = { rules: { 'color-contrast': { enabled: false } } };

export function makeVPNSession(over: Partial<VPNSession> = {}): VPNSession {
  return {
    user: 'bob',
    people_url: 'https://people.example.org/',
    time_zone: 'Europe/Rome',
    impersonation: null,
    vpn: { can_add: true, why: null, max_devices: 3 },
    fresh_auth: { available: true, why: null },
    ...over,
  };
}

export const IMPERSONATED: VPNSession['impersonation'] = {
  admin: 'alice',
  target: 'bob',
  started_at: new Date(Date.now() - 18 * 60 * 1000).toISOString(),
  expires_at: new Date(Date.now() + 12 * 60 * 1000).toISOString(),
  reason: 'checking his calendar sync',
};

export const FRESH: FreshAuthInfo = {
  authorize_url: 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh-auth',
  redirect_uri: 'https://people.example.org/vpn/',
};

/** The mockup's devices (gen/vpnssh.py DEVS): two built-in, one in NetBird. */
export function makeDevices(): VPNDeviceView[] {
  return [
    {
      id: 'd1',
      provider: 'builtin',
      provider_label: 'Built-in (WireGuard)',
      name: 'bob-phone',
      address: '10.66.0.12',
      last_seen: '2026-12-24T11:46:00Z',
      expires: '2027-03-03T10:00:00Z',
      online: true,
      managed: true,
    },
    {
      id: 'd2',
      provider: 'builtin',
      provider_label: 'Built-in (WireGuard)',
      name: 'bob-laptop',
      address: '10.66.0.13',
      last_seen: '2026-12-22T12:00:00Z',
      expires: '2027-01-12T10:00:00Z',
      online: false,
      managed: true,
    },
    {
      id: 'd3',
      provider: 'netbird',
      provider_label: 'NetBird',
      name: 'bob-tablet',
      address: '100.92.4.7',
      last_seen: '2026-12-01T09:00:00Z',
      expires: null,
      online: false,
      managed: false,
    },
  ];
}

/** The contract's VPNDeviceConfig example (§5.1). */
export const CFG: VPNDeviceConfig = {
  address: '10.213.0.5',
  server_public_key: 'U2VydmVyUHVibGljS2V5U2VydmVyUHVibGljS2V5MDA=',
  endpoint: 'portcullis.example.com:51820',
  allowed_ips: '10.213.0.1/32',
  dns: '10.213.0.1',
  mtu: 1280,
};

export interface Sent {
  method: string;
  path: string;
  body: Record<string, unknown> | undefined;
  headers: Record<string, string>;
  url: string;
}

/**
 * The VPN page's API with the mockup's data plus routes; every request is
 * logged (method, path, parsed body, headers, URL).
 */
export function serveVPN(
  routes: Record<string, (req: Request) => Response | Promise<Response>> = {},
  opts: { session?: VPNSession; devices?: VPNDeviceView[]; fresh?: FreshAuthInfo | null } = {}
): Sent[] {
  const sent: Sent[] = [];
  const all: Record<string, (req: Request) => Response | Promise<Response>> = {
    'GET /vpn/api/session': () => json(opts.session ?? makeVPNSession()),
    'GET /vpn/api/devices': () =>
      json({ devices: opts.devices ?? makeDevices(), fresh_auth: opts.fresh === undefined ? FRESH : opts.fresh }),
    ...routes,
  };
  const wrapped: Record<string, (req: Request) => Promise<Response>> = {};
  for (const [k, r] of Object.entries(all)) {
    wrapped[k] = async (req) => {
      const u = new URL(req.url);
      const text = req.method === 'GET' ? '' : await req.clone().text();
      const headers: Record<string, string> = {};
      req.headers.forEach((v, h) => (headers[h] = v));
      sent.push({
        method: req.method,
        path: u.pathname,
        body: text ? JSON.parse(text) : undefined,
        headers,
        url: req.url,
      });
      return r(req);
    };
  }
  mockApi(wrapped);
  return sent;
}

/** The writes in the log (no reads). */
export const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

type FakePopup = { closed: boolean; close: () => void; location: { href: string } };

/** A fake sign-in popup behind window.open; answer() completes it as /vpn/freshauth-callback.js does. */
export function fakePopup() {
  const popup: FakePopup = {
    closed: false,
    close: () => {
      popup.closed = true;
    },
    location: { href: '' },
  };
  const open = vi.spyOn(window, 'open').mockImplementation(() => popup as unknown as Window);
  async function answer(code = 'the-code'): Promise<void> {
    await waitFor(() => expect(popup.location.href).not.toBe(''));
    const state = new URL(popup.location.href).searchParams.get('state');
    const ev = new MessageEvent('message', {
      data: { type: 'portcullis-fresh-auth', code, state, error: '', kc_action_status: '' },
      origin: location.origin,
    });
    Object.defineProperty(ev, 'source', { value: popup });
    window.dispatchEvent(ev);
    popup.location.href = '';
  }
  /** Close the popup without an answer (the person closed the window). */
  function cancel() {
    popup.closed = true;
  }
  return { open, answer, cancel, popup };
}

/** A fixed X25519 key pair behind crypto.subtle (the private key's base64 is PRIV). */
export const PRIV_BYTES = new Uint8Array(32).map((_, i) => 0xa0 + i);
export const PRIV = btoa(String.fromCharCode(...PRIV_BYTES));
export const PUB_BYTES = new Uint8Array(32).map((_, i) => i + 1);
export const PUB = btoa(String.fromCharCode(...PUB_BYTES));

export function fakeX25519(opts: { fail?: string } = {}) {
  const subtle = crypto.subtle;
  const gen = vi.spyOn(subtle, 'generateKey');
  if (opts.fail) gen.mockRejectedValue(new Error(opts.fail));
  else
    gen.mockResolvedValue({
      publicKey: { type: 'public' },
      privateKey: { type: 'private' },
    } as unknown as CryptoKeyPair);
  vi.spyOn(subtle, 'exportKey').mockImplementation((async (format: string) => {
    if (format === 'raw') return PUB_BYTES.slice().buffer;
    const pk8 = new Uint8Array(48);
    pk8.set(PRIV_BYTES, 16);
    return pk8.buffer;
  }) as unknown as typeof subtle.exportKey);
  return gen;
}

/** Render ui inside the VPN page's providers (the session from mockApi's GET /vpn/api/session). */
export function renderVPN(ui: React.ReactElement): RenderResult {
  return render(
    <BaseProviders>
      <VPNSessionProvider>{ui}</VPNSessionProvider>
    </BaseProviders>
  );
}
