/**
 * The VPN page's test helpers: the reduced session (exactly the six keys of
 * GET /vpn/api/session), the devices view, and a render inside the real
 * providers (BaseProviders + VPNSessionProvider) over mockApi.
 */
import * as React from 'react';
import { render, type RenderResult } from '@testing-library/react';
import type { VPNSession } from '@portcullis/api';
import { BaseProviders, type FreshAuthInfo } from '@portcullis/ui';
import { VPNSessionProvider } from '../lib/session';

export { json, mockApi } from '../../../packages/ui/test/session-fixture';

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
  expires_at: new Date(Date.now() + 12 * 60 * 1000).toISOString(),
  reason: 'checking his calendar sync',
};

export const FRESH: FreshAuthInfo = {
  authorize_url: 'https://auth.example.org/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh-auth',
  redirect_uri: 'https://people.example.org/vpn/',
};

/** Render ui inside the VPN page's providers (the session from mockApi's GET /vpn/api/session). */
export function renderVPN(ui: React.ReactElement): RenderResult {
  return render(
    <BaseProviders>
      <VPNSessionProvider>{ui}</VPNSessionProvider>
    </BaseProviders>
  );
}
