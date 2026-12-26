import { describe, it, expect, afterEach, vi } from 'vitest';
import { screen, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { Session } from '@portcullis/api';
import SetupPage from '../app/setup/page';
import SshPage from '../app/ssh/page';
import OrgPage from '../app/org/page';
import PeopleRoute from '../app/people/page';
import { PEOPLE_ROUTE } from '../app/people/people-route';
import { makeSession, mockApi, json, renderWithSession } from '../../../packages/ui/test/session-fixture';
import { directory } from './people-data';

let search = '';
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(search),
}));

afterEach(() => {
  cleanup();
  search = '';
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const base = { listener: 'people' as const, domain: 'example.org' };
const BOB = makeSession({ ...base, user: 'bob', is_admin: false, roles: { admin: false, perms: [] } });
const ALICE = makeSession({ ...base, user: 'alice', roles: { admin: true, perms: [] } });

function serve(session: Session) {
  const fetchMock = mockApi({ 'GET /api/session': () => json(session), 'GET /api/directory': () => json(directory()) });
  return () => fetchMock.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`);
}

const AXE = { rules: { 'color-contrast': { enabled: false } } };

describe('people routes', () => {
  it('setup is for admins; ssh shows its placeholder', async () => {
    // bob types /setup/: the note, and no request beyond the session.
    let calls = serve(BOB);
    let r = renderWithSession(<SetupPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Setup' })).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Setup is for administrators.');
    expect(screen.queryByText(/Built in Plan/)).toBeNull();
    expect(r.container.querySelector('[data-panel="setup"]')).not.toBeNull();
    expect(calls()).toEqual(['GET /api/session']);
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    cleanup();

    // A session without usable roles is not an admin either.
    calls = serve(makeSession({ ...base, is_admin: true, roles: { admin: 'true', perms: [] } as never }));
    renderWithSession(<SetupPage />);
    expect(await screen.findByRole('note')).toHaveTextContent('Setup is for administrators.');
    expect(calls()).toEqual(['GET /api/session']);
    cleanup();

    // An admin: 9d's Setup (components/setup/setup-page.test.tsx), not the note.
    serve(ALICE);
    r = renderWithSession(<SetupPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Setup' })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'On this page' })).toBeInTheDocument();
    expect(screen.queryByRole('note')).toBeNull();
    expect(screen.queryByText(/Built in Plan/)).toBeNull();
    expect(r.container.querySelector('[data-panel="setup"]')).not.toBeNull();
    cleanup();

    // /ssh/: 9g's delegated SSH page; the server answers 403 for those without ssh_access.
    mockApi({
      'GET /api/session': () => json(BOB),
      'GET /api/ssh/delegated/grants': () => new Response('not allowed: needs ssh_access', { status: 403 }),
    });
    r = renderWithSession(<SshPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'SSH access' })).toBeInTheDocument();
    expect(await screen.findByRole('note')).toHaveTextContent(
      'Granting SSH access needs the ssh_access permission. Ask an administrator.'
    );
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    cleanup();

    serve(BOB);
    r = renderWithSession(<OrgPage />);
    // /org/: 9d's chart (components/org/org-page.test.tsx), inside its panel.
    expect(await screen.findByRole('heading', { level: 1, name: 'Org chart' })).toBeInTheDocument();
    expect(r.container.querySelector('[data-panel="org"]')).not.toBeNull();
    expect(screen.queryByText(/Built in Plan/)).toBeNull();
  });

  it('/people/ picks person with a name, invite without', async () => {
    const person = vi.spyOn(PEOPLE_ROUTE, 'person');
    const invite = vi.spyOn(PEOPLE_ROUTE, 'invite');

    search = 'name=bob&action=password';
    serve(BOB);
    let r = renderWithSession(<PeopleRoute />);
    expect(await screen.findByRole('heading', { level: 1, name: 'bob' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Built in Plan 9b' })).toBeInTheDocument();
    expect(person.mock.calls[0]![0]).toEqual({ name: 'bob', action: 'password' });
    expect(invite).not.toHaveBeenCalled();
    expect(r.container.querySelector('[data-panel="people"]')).not.toBeNull();
    cleanup();

    // A name without an action; a hostile name is text.
    search = 'name=%3Cimg%20src%3Dx%3E';
    serve(BOB);
    renderWithSession(<PeopleRoute />);
    expect(await screen.findByRole('heading', { level: 1, name: '<img src=x>' })).toBeInTheDocument();
    expect(document.querySelector('img')).toBeNull();
    expect(person.mock.calls.at(-1)![0]).toEqual({ name: '<img src=x>', action: null });
    cleanup();

    search = 'action=new&username=bob';
    serve(BOB);
    r = renderWithSession(<PeopleRoute />);
    expect(await screen.findByRole('heading', { level: 1, name: 'People' })).toBeInTheDocument();
    // 9a: the People list (bob can't invite, so no sheet).
    expect(await screen.findByRole('searchbox', { name: 'Search people' })).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).toBeNull();
    const props = invite.mock.calls[0]![0] as { query: URLSearchParams };
    expect(props.query.get('action')).toBe('new');
    expect(props.query.get('username')).toBe('bob');
    expect(r.container.querySelector('[data-panel="people"]')).not.toBeNull();
    expect(person.mock.calls.every(([p]) => (p as { name: string }).name !== '')).toBe(true);
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });
});
