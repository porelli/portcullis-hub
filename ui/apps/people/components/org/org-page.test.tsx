/**
 * Plan 9d Task 2: /org/ (the old renderOrg; the mockups' org and
 * org_empty): the tree, the people alone, the loop card, Chart by, and the
 * no-person-field wording for admins and everyone else.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, vi } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { dirView, FIELDS, MENTOR, ROLES, USERS } from '../../test/dir-fixture';
import { OrgPage } from './org-page';

vi.mock('next/navigation', () => ({
  usePathname: () => '/org/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

const AXE = { rules: { 'color-contrast': { enabled: false } } };

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve(who: 'bob' | 'alice', view = dirView()) {
  const session = makeSession({
    listener: 'people',
    domain: 'example.org',
    user: who,
    is_admin: who === 'alice',
    roles: ROLES[who],
  });
  const fetchMock = mockApi({
    'GET /api/session': () => json(session),
    'GET /api/directory': () => json(view),
  });
  return () => fetchMock.mock.calls.map(([r]) => `${r.method} ${new URL(r.url).pathname}`);
}

describe('OrgPage', () => {
  it('the tree, the people alone and the loop card', async () => {
    serve('bob');
    const r = renderWithSession(<OrgPage />);
    expect(await screen.findByRole('heading', { level: 1, name: 'Org chart' })).toBeInTheDocument();
    expect(await screen.findByText('Who reports to whom, by the Manager field')).toBeInTheDocument();
    const tree = r.container.querySelector('section.pd-orgtree')!;
    const alice = within(tree as HTMLElement)
      .getByRole('link', { name: 'alice' })
      .closest('li')!;
    expect(alice.firstElementChild).toHaveTextContent('3 reports');
    expect(
      within(alice)
        .getAllByRole('link')
        .map((a) => a.textContent)
    ).toEqual(['alice', 'bob', 'erin', 'dana', 'carol', 'gina', 'frank']);
    expect(within(tree as HTMLElement).queryByRole('link', { name: 'hugo' })).toBeNull();
    const alone = screen.getByRole('region', { name: 'No manager, no reports' });
    expect(
      within(alone)
        .getAllByRole('link')
        .map((a) => a.textContent)
    ).toEqual(['zoe']);
    const loops = screen.getByRole('region', { name: 'Manager loops' });
    expect(loops).toHaveTextContent('hugo → ines → hugo');
    expect(loops).toHaveTextContent(
      'These people’s manager chain goes round in a circle; change one of them to break it.'
    );
    expect(within(loops).getAllByText('manager loop')).toHaveLength(2);
    expect(loops).toHaveTextContent('reports to ines');
    expect(loops).toHaveTextContent('reports to hugo');
    expect(screen.queryByRole('region', { name: 'Others' })).toBeNull();
    // One field: no Chart by.
    expect(r.container.querySelector('#pd-orgfield')).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('Chart by appears with two person fields', async () => {
    const calls = serve('bob', dirView({ fields: [...FIELDS, MENTOR] }));
    const r = renderWithSession(<OrgPage />);
    const sel = (await screen.findByLabelText('Chart by')) as HTMLSelectElement;
    expect(sel.id).toBe('pd-orgfield');
    expect(sel).toHaveAttribute('data-on', 'org-field');
    expect([...sel.options].map((o) => o.textContent)).toEqual(['Manager', 'Mentor']);
    expect(sel.value).toBe('manager');
    const before = calls().length;
    await userEvent.selectOptions(sel, 'mentor');
    expect(screen.getByText('Who reports to whom, by the Mentor field')).toBeInTheDocument();
    const tree = r.container.querySelector('section.pd-orgtree') as HTMLElement;
    const dana = within(tree).getByRole('link', { name: 'dana' }).closest('li')!;
    expect(
      within(dana)
        .getAllByRole('link')
        .map((a) => a.textContent)
    ).toEqual(['dana', 'bob']);
    expect(screen.getByRole('region', { name: 'No mentor, no reports' })).toBeInTheDocument();
    // Re-charted in the browser: no request.
    expect(calls().length).toBe(before);
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('no person field: admin and non-admin wording', async () => {
    const noPerson = dirView({ fields: FIELDS.filter((f) => f.kind !== 'person') });
    serve('alice', noPerson);
    let r = renderWithSession(<OrgPage />);
    expect(await screen.findByRole('heading', { level: 2, name: 'No org chart yet' })).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, el) =>
          el?.tagName === 'P' &&
          el.textContent ===
            'No person field yet, so there is no org chart. Add a “manager” field of kind person under Setup.'
      )
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Open Setup' })).toHaveAttribute('href', '/setup/');
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    cleanup();

    serve('bob', noPerson);
    r = renderWithSession(<OrgPage />);
    expect(await screen.findByRole('heading', { level: 2, name: 'No org chart yet' })).toBeInTheDocument();
    expect(
      screen.getByText(
        (_, el) => el?.tagName === 'P' && el.textContent === 'No person field yet, so there is no org chart.'
      )
    ).toBeInTheDocument();
    expect(screen.queryByRole('link', { name: 'Open Setup' })).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });

  it('a 300-deep chain renders; indents stop after 4 levels (12 from md)', async () => {
    const chain = Array.from({ length: 300 }, (_, i) => ({
      ...USERS[0]!,
      username: `u${i}`,
      display_name: '',
      attrs: (i ? { manager: [`u${i - 1}`] } : {}) as Record<string, string[]>,
    }));
    serve('bob', dirView({ users: chain, cycles: [] }));
    const r = renderWithSession(<OrgPage />);
    await screen.findByRole('link', { name: 'u299' });
    const ul = (d: number) => r.container.querySelector(`ul[data-depth="${d}"]`)!;
    expect(ul(1).className).toContain('pl-2');
    expect(ul(4).className).toContain('pl-2');
    expect(ul(5).className).toContain('pl-0');
    expect(ul(5).className).toContain('md:pl-3');
    expect(ul(12).className).toContain('md:pl-3');
    expect(ul(13).className).toContain('md:pl-0');
    expect(ul(299).className).toContain('md:pl-0');
    expect(r.container.querySelectorAll('a[data-act="open-user"]')).toHaveLength(300);
  });

  it('nobody charted yet, others and the failed read', async () => {
    serve('bob', dirView({ users: [{ ...USERS[0]!, attrs: {} }], cycles: [] }));
    renderWithSession(<OrgPage />);
    expect(await screen.findByText('Nobody has a manager yet.')).toBeInTheDocument();
    cleanup();

    const session = makeSession({ listener: 'people', domain: 'example.org', user: 'bob', roles: ROLES.bob });
    mockApi({
      'GET /api/session': () => json(session),
      'GET /api/directory': () => new Response('lldap <down>', { status: 502 }),
    });
    renderWithSession(<OrgPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to load: lldap <down>');
    cleanup();

    serve('bob', dirView({ available: false, reason: 'LLDAP <x> is starting' }));
    renderWithSession(<OrgPage />);
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'The directory is temporarily unavailable. LLDAP <x> is starting'
    );
  });
});
