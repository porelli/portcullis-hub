import { describe, it, expect, vi, afterEach } from 'vitest';
import * as React from 'react';
import { screen, cleanup } from '@testing-library/react';
import { useChrome, useSession } from '@portcullis/ui';
import { useVPNSession } from '../lib/session';
import { IMPERSONATED, json, makeVPNSession, mockApi, renderVPN } from './fixtures';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function Probe() {
  const chrome = useChrome();
  const s = useVPNSession();
  let full = 'none';
  try {
    useSession();
    full = 'yes';
  } catch {
    full = 'throws';
  }
  return (
    <p data-testid="probe">
      {[chrome.user, chrome.peopleURL, chrome.timeZone, chrome.impersonation?.reason ?? '-', s.vpn.can_add, full].join(
        '|'
      )}
    </p>
  );
}

describe('VPNSessionProvider', () => {
  it('reads only /vpn/api/session and fills the chrome', async () => {
    const fetchMock = mockApi({
      'GET /vpn/api/session': () => json(makeVPNSession({ impersonation: IMPERSONATED })),
    });
    renderVPN(<Probe />);
    expect(await screen.findByTestId('probe')).toHaveTextContent(
      'bob|https://people.example.org/|Europe/Rome|checking his calendar sync|true|throws'
    );
    const paths = fetchMock.mock.calls.map(([r]) => new URL((r as Request).url).pathname);
    expect(paths).toEqual(['/vpn/api/session']);
    expect(paths).not.toContain('/api/session');
  });

  it('loading shows no action; a failed read says so with Try again', async () => {
    let fail = true;
    mockApi({
      'GET /vpn/api/session': () => (fail ? json({ error: 'boom' }, 500) : json(makeVPNSession())),
    });
    renderVPN(<Probe />);
    expect(screen.getByTestId('vpn-session-loading')).toBeInTheDocument();
    expect(await screen.findByRole('alert')).toHaveTextContent("Couldn't load your session.");
    expect(screen.queryByTestId('probe')).toBeNull();
    fail = false;
    screen.getByRole('button', { name: 'Try again' }).click();
    expect(await screen.findByTestId('probe')).toBeInTheDocument();
  });
});
