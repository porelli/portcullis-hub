/**
 * Plan 9a Task 3: the People list's states: the three warnings (the
 * Keycloak one for administrators), the directory off with a 30 s retry
 * while visible and none while hidden, and the empty directory.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { PeopleList } from './people-list';
import { ListWarnings } from './list-states';
import { directory } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

let hidden = false;
beforeEach(() => {
  stubWide(true);
  hidden = false;
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => (hidden ? 'hidden' : 'visible'),
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const W = {
  keycloak_error: 'connection refused',
  invites_error: 'invites: 503',
  fields_error: 'lldap: schema read failed',
};

describe('the People list states', () => {
  it('warnings, off with a 30 s retry, empty', async () => {
    serve('alice');
    const { container, unmount } = renderPeople(<ListWarnings w={W} admin />);
    const notes = await screen.findAllByRole('note');
    expect(notes.map((n) => n.textContent)).toEqual([
      'Keycloak status unavailable: connection refused. The Sign-in column shows “unknown” until it answers.',
      'Invite links unavailable (invites: 503). New people need the password option in Invite → Advanced.',
      'Custom fields unavailable: lldap: schema read failed. Their columns are hidden.',
    ]);
    expect(container.querySelector('code')).toHaveTextContent('connection refused');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    unmount();
    renderPeople(<ListWarnings w={W} admin={false} />);
    expect(await screen.findAllByRole('note')).toHaveLength(2);
    cleanup();

    // Off: any role, the reason as text, retried every 30 s while visible.
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const off = serve('bob', {}, { ...directory(), available: false, reason: '<b>LLDAP is down</b>', users: [] });
    const r = renderPeople(<PeopleList />);
    await screen.findByText('The directory is temporarily unavailable');
    expect(screen.getByText('<b>LLDAP is down</b>')).toBeInTheDocument();
    expect(screen.getByText(/This page tries again in 30 s\./)).toBeInTheDocument();
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    const reads = () => off.sent.filter((s) => s.path === '/api/directory').length;
    const n0 = reads();
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await vi.waitFor(() => expect(reads()).toBe(n0 + 1));
    await act(async () => {
      vi.advanceTimersByTime(30_000);
    });
    await vi.waitFor(() => expect(reads()).toBe(n0 + 2));
    // Hidden: no reads.
    await act(async () => {
      hidden = true;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    await act(async () => {
      vi.advanceTimersByTime(90_000);
    });
    expect(reads()).toBe(n0 + 2);
    // Try again reads at once.
    await act(async () => {
      hidden = false;
      document.dispatchEvent(new Event('visibilitychange'));
    });
    screen.getByRole('button', { name: 'Try again' }).click();
    await vi.waitFor(() => expect(reads()).toBe(n0 + 3));
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    stubWide(true);

    // Empty: Invite for those who may.
    serve('alice', {}, { ...directory(), users: [], stale_keycloak: [] });
    renderPeople(<PeopleList />);
    await screen.findByRole('heading', { name: 'No people yet' });
    expect(
      screen.getByText('Invite the first person: they get a one-time link and register a passkey.')
    ).toBeInTheDocument();
    expect(document.querySelectorAll('[data-act="invite-open"]').length).toBeGreaterThan(0);
    cleanup();
    vi.unstubAllGlobals();
    stubWide(true);
    serve('bob', {}, { ...directory(), users: [] });
    renderPeople(<PeopleList />);
    await screen.findByRole('heading', { name: 'No people yet' });
    expect(document.querySelector('[data-act="invite-open"]')).toBeNull();
  });
});
