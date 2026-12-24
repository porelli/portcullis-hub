/**
 * Plan 6 Task 6: <SSHSection sub> (web/ssh.js draw()): GET /api/ssh/settings
 * first, the pills with counts (data-ssh-section), SSH settings →
 * (data-ssh-settings-link), the problems as one note, data-ssh-body, the
 * SSH off empty state and a failed read with Try again.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { json, makeSession, mockApi, renderWithSession, type Route } from '../../../../packages/ui/test/session-fixture';
import { SSHSection } from './ssh-section';
import { EMPTY_PARAMS } from './slots';
import { hostGroup, sshGrant, sshHost, sshSettings } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const until = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });

function serve(routes: Record<string, Route> = {}) {
  return mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/ssh/settings': () => json(sshSettings()),
    'GET /api/ssh/hosts': () => json({ hosts: [sshHost(), sshHost({ id: 'web-2' })] }),
    'GET /api/ssh/hostgroups': () => json({ host_groups: [hostGroup()] }),
    'GET /api/ssh/grants': () => json({ grants: [sshGrant(), sshGrant({ id: 'g2' }), sshGrant({ id: 'g3' })] }),
    ...routes,
  });
}

const pill = (id: string) => q<HTMLButtonElement>(`[data-ssh-section="${id}"]`)!;
const paths = (fetchMock: ReturnType<typeof mockApi>) =>
  fetchMock.mock.calls.map(([r]) => new URL((r as Request).url).pathname);

describe('<SSHSection>', () => {
  it('pills with counts and the settings link', async () => {
    serve();
    const onSub = vi.fn();
    const { container } = renderWithSession(<SSHSection sub="hosts" onSub={onSub} params={EMPTY_PARAMS} go={() => {}} />);
    await waitFor(() => expect(pill('grants').textContent).toBe('Grants 3'));
    const list = within(container).getByRole('tablist', { name: 'SSH access' });
    expect(within(list).getAllByRole('tab').map((t) => t.getAttribute('data-ssh-section'))).toEqual([
      'hosts',
      'hostgroups',
      'grants',
      'access',
      'certs',
    ]);
    expect(pill('hosts').textContent).toBe('Hosts 2');
    expect(pill('hostgroups').textContent).toBe('Host groups 1');
    expect(pill('access').textContent).toBe('Access preview');
    expect(pill('certs').textContent).toBe('Certificates');
    expect(pill('hosts').getAttribute('aria-selected')).toBe('true');
    expect(pill('grants').getAttribute('aria-selected')).toBe('false');
    expect(pill('hosts').disabled).toBe(false);

    const link = q('[data-ssh-settings-link]')!;
    expect(link.textContent).toBe('SSH settings →');
    expect(linkHref(link)).toBe('/settings/?section=ssh');

    expect(q('[data-ssh-body]')!.getAttribute('data-ssh-body')).toBe('hosts');
    expect(q('[data-ssh-problems]')).toBeNull();

    await userEvent.click(pill('grants'));
    expect(onSub).toHaveBeenCalledWith('grants');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('SSH off disables the pills and links to settings', async () => {
    const fetchMock = serve({ 'GET /api/ssh/settings': () => json(sshSettings({ enabled: false })) });
    const { container } = renderWithSession(<SSHSection sub="grants" onSub={() => {}} params={EMPTY_PARAMS} go={() => {}} />);
    const body = await until('[data-ssh-off]');
    for (const id of ['hosts', 'hostgroups', 'grants', 'access', 'certs']) expect(pill(id).disabled).toBe(true);
    expect(within(body).getByRole('heading', { name: 'SSH access is off' })).toBeTruthy();
    expect(body.textContent).toContain(
      'Switch it on in Settings → SSH to sign short-lived SSH certificates for people’s host groups. A fresh sign-in is asked.'
    );
    expect(linkHref(within(body).getByRole('link', { name: 'Open Settings → SSH' }))).toBe('/settings/?section=ssh');
    expect(q('[data-ssh-body]')!.contains(body)).toBe(true);
    // No list is read while SSH is off.
    expect(paths(fetchMock).filter((p) => p !== '/api/session' && p !== '/api/ssh/settings')).toEqual([]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('problems as one note', async () => {
    serve({
      'GET /api/ssh/settings': () =>
        json(sshSettings({ problems: ['The CLI sign-in client isn’t ready.', 'The host CA <b>is</b> missing.'] })),
    });
    const { container } = renderWithSession(<SSHSection sub="hosts" onSub={() => {}} params={EMPTY_PARAMS} go={() => {}} />);
    const note = await until('[data-ssh-problems]');
    expect(document.querySelectorAll('[data-ssh-problems]')).toHaveLength(1);
    expect(note.textContent).toContain('The CLI sign-in client isn’t ready.');
    expect(note.textContent).toContain('The host CA <b>is</b> missing.');
    expect(note.querySelector('b')).toBeNull();
    const links = within(note).getAllByRole('link');
    expect(links).toHaveLength(1);
    expect(links[0]!.textContent).toBe('SSH settings');
    expect(linkHref(links[0]!)).toBe('/settings/?section=ssh');
    // The link ends the note.
    expect(note.textContent!.trim().endsWith('SSH settings')).toBe(true);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a load error shows Try again', async () => {
    let n = 0;
    serve({
      'GET /api/ssh/settings': () => (n++ === 0 ? json({ error: 'ssh: store down' }, 500) : json(sshSettings())),
    });
    const { container } = renderWithSession(<SSHSection sub="hosts" onSub={() => {}} params={EMPTY_PARAMS} go={() => {}} />);
    const alert = await waitFor(() => within(container).getByRole('alert'));
    expect(alert.textContent).toContain('The SSH settings couldn’t be loaded: 500 ssh: store down.');
    expect(q('[data-ssh-section]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(pill('hosts').textContent).toBe('Hosts 2'));
    expect(within(container).queryByRole('alert')).toBeNull();
  });

  it('a registered sub-section body gets the params and go', async () => {
    serve();
    const go = vi.fn();
    const Body = vi.fn(({ params }: { params: { user: string } }) => <p data-test-body="">{'for ' + params.user}</p>);
    renderWithSession(
      <SSHSection
        sub="certs"
        onSub={() => {}}
        params={{ ...EMPTY_PARAMS, user: 'bob' }}
        go={go}
        bodies={{ certs: Body }}
      />
    );
    const b = await until('[data-ssh-body="certs"] [data-test-body]');
    expect(b.textContent).toBe('for bob');
    expect(Body.mock.calls[0]![0]).toMatchObject({ go });
  });
});
