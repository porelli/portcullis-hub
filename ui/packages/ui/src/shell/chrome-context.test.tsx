import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { render, screen, cleanup } from '@testing-library/react';
import { ChromeContext, chromeOf, useChrome, type Chrome } from './chrome-context';
import { useCanWrite } from './session-context';
import { useDay } from '../people/time';
import { usePeopleFresh, IMPERSONATING_FRESH_TEXT } from '../people/fresh';
import { cancelFreshAuth } from '../freshauth/opener';
import { IMPERSONATING, json, makeSession, mockApi, renderWithSession } from '../../test/session-fixture';

const FA = {
  authorize_url: 'https://auth.example.org/realms/p/protocol/openid-connect/auth',
  client_id: 'portcullis-fresh-auth',
  redirect_uri: 'https://people.example.org/vpn/',
};

let open: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  open = vi.spyOn(window, 'open').mockImplementation(() => null);
});
afterEach(() => {
  cleanup();
  cancelFreshAuth();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** What the shared hooks answer: can write, a day in the Hub zone, and a fresh sign-in's refusal. */
function Answers() {
  const chrome = useChrome();
  const canWrite = useCanWrite();
  const day = useDay()('2026-03-01T23:30:00Z');
  const fresh = usePeopleFresh(FA);
  const [refusal, setRefusal] = React.useState('');
  return (
    <div>
      <p data-testid="facts">
        {[chrome.user, chrome.peopleURL, chrome.timeZone, chrome.impersonation?.admin ?? '-'].join('|')}
      </p>
      <p data-testid="answers">{[String(canWrite), day].join('|')}</p>
      <button
        type="button"
        onClick={() => {
          fresh().catch((e: Error) => setRefusal(e.message));
        }}
      >
        Fresh
      </button>
      <p data-testid="refusal">{refusal}</p>
    </div>
  );
}

/** The VPN page's way: the chrome's facts without a full Session. */
function renderChrome(chrome: Chrome) {
  return render(
    <ChromeContext.Provider value={chrome}>
      <Answers />
    </ChromeContext.Provider>
  );
}

describe('ChromeContext', () => {
  it('the full session fills the chrome', async () => {
    mockApi({
      'GET /api/session': () =>
        json(makeSession({ user: 'bob', people_url: 'https://people.example.org/', time_zone: 'Europe/Rome' })),
    });
    renderWithSession(<Answers />);
    expect(await screen.findByTestId('facts')).toHaveTextContent('bob|https://people.example.org/|Europe/Rome|-');
    expect(chromeOf(makeSession({ time_zone: '' })).timeZone).toBe('UTC');
  });

  it('useCanWrite, useDay and usePeopleFresh give the same answers under both providers', async () => {
    // useDay drops the year only within the current year of the zone: pin "now" (Date only, timers stay
    // real) so the answer doesn't change at New Year (Auckland reached 2027 at 11:00 UTC on 31 Dec 2026).
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-06-15T12:00:00Z'));
    for (const impersonation of [null, IMPERSONATING]) {
      const session = makeSession({
        user: 'bob',
        people_url: 'https://people.example.org/',
        time_zone: 'Pacific/Auckland',
        impersonation,
      });
      const results: { answers: string; opened: number; refusal: string }[] = [];
      for (const mount of ['full', 'chrome']) {
        if (mount === 'full') {
          mockApi({ 'GET /api/session': () => json(session) });
          renderWithSession(<Answers />);
        } else {
          renderChrome(chromeOf(session));
        }
        const answers = (await screen.findByTestId('answers')).textContent ?? '';
        screen.getByRole('button', { name: 'Fresh' }).click();
        const opened = open.mock.calls.length;
        // Let a refusal settle (the popup is refused at once: window.open answers null here).
        await new Promise((r) => setTimeout(r, 0));
        results.push({ answers, opened, refusal: screen.getByTestId('refusal').textContent ?? '' });
        cleanup();
        cancelFreshAuth();
        open.mockClear();
      }
      expect(results[1]).toEqual(results[0]);
      if (impersonation) {
        expect(results[0]).toMatchObject({ answers: 'false|2 Mar', opened: 0, refusal: IMPERSONATING_FRESH_TEXT });
      } else {
        expect(results[0]).toMatchObject({ answers: 'true|2 Mar', opened: 1 });
      }
    }
  });

  it('no provider: read-only, and useChrome throws', () => {
    function Can() {
      return <p data-testid="can">{String(useCanWrite())}</p>;
    }
    render(<Can />);
    expect(screen.getByTestId('can')).toHaveTextContent('false');
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => render(<Answers />)).toThrow('useChrome() needs a session provider above it');
  });
});
