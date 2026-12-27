/**
 * Plan 9c Task 6: a group's Mail list (the old groupMailHtml /
 * loadGroupMail; TestDirectoryMailSections' group half): the current list,
 * the domains that are on, who may post, make / save / stop, a refusal
 * inline, and no card when the settings can't be read, mail is off or the
 * Hub runs on Kubernetes.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { json } from '../../../../packages/ui/test/session-fixture';
import { AXE, IMPERSONATING_SESSION, renderSetup, serveSetup, stubWide } from '../../test/setup-harness';
import { group, groupsDirectory } from '../../test/groups-data';
import { LiveGroup, pageRoutes, withGroup } from '../../test/groups-kit';

vi.mock('next/navigation', () => ({
  usePathname: () => '/groups/',
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const TEAM = group('team_b', { members: ['alice', 'bob'] });
const view = withGroup(TEAM);
const dom = (name: string, state: string) => ({ name, enabled: state !== 'off', state, groups: [], main: false });
const mail = (
  lists: unknown[],
  domains = [dom('example.org', 'on'), dom('b.example', 'on'), dom('off.example', 'off')]
) => ({
  mail: 'on',
  kubernetes: false,
  domains,
  lists,
});
const sec = () => document.querySelector('[data-gp-mail]') as HTMLElement;
const btn = (a: string) => document.querySelector(`[data-act="${a}"]`) as HTMLButtonElement;

describe('MailListCard', () => {
  it('current list, domains, posting; make and save', async () => {
    let settings = mail([], [dom('example.org', 'on'), dom('off.example', 'off')]);
    const s = serveSetup(
      pageRoutes('team_b', {
        'GET /api/mail/settings': () => json(settings),
        'PUT /api/directory/groups/team_b/mail-list': () => json({ applied: true }),
      }),
      { view }
    );
    const r = renderSetup(<LiveGroup name="team_b" />);
    await waitFor(() => expect(sec()).not.toBeNull());
    expect(sec()).toHaveAttribute('data-gp-mail', 'team_b');
    expect(within(sec()).getByRole('heading', { name: 'Mail list' })).toHaveAttribute('id', 'pd-gp-mail-h');
    expect(sec().querySelector('[data-gp-mail-body]')).not.toBeNull();
    expect(sec()).toHaveTextContent('A list delivers to every member’s mailbox at team_b@<domain>.');
    const domSel = document.getElementById('pd-gp-mail-dom') as HTMLSelectElement;
    expect(domSel).toHaveAttribute('data-gp-mail-domain');
    // Only a domain that is on is offered.
    expect(Array.from(domSel.options).map((o) => o.value)).toEqual(['example.org']);
    const post = document.getElementById('pd-gp-mail-post') as HTMLSelectElement;
    expect(post).toHaveAttribute('data-gp-mail-posting');
    expect(post.value).toBe('members');
    expect(btn('mail-list-on')).toHaveTextContent('Make this group a list');
    expect(btn('mail-list-off')).toBeNull();
    expect((await axe(r.container, AXE)).violations).toEqual([]);
    await userEvent.selectOptions(post, 'anyone');
    settings = mail([{ group: 'team_b', address: 'team_b@b.example', domain: 'b.example', posting: 'anyone' }]);
    await userEvent.click(btn('mail-list-on'));
    await screen.findByText('team_b is a list at team_b@example.org.');
    expect(s.writes()).toEqual([
      {
        method: 'PUT',
        path: '/api/directory/groups/team_b/mail-list',
        body: { enabled: true, domain: 'example.org', posting: 'anyone' },
      },
    ]);
    // The answer read again: the current list, its domain and posting preselected.
    await waitFor(() => expect(sec().querySelector('[data-gp-mail-current]')).not.toBeNull());
    expect(sec().querySelector('[data-gp-mail-current]')).toHaveTextContent(
      'A list at team_b@b.example · anyone may post'
    );
    expect((document.getElementById('pd-gp-mail-dom') as HTMLSelectElement).value).toBe('b.example');
    expect((document.getElementById('pd-gp-mail-post') as HTMLSelectElement).value).toBe('anyone');
    expect(btn('mail-list-on')).toHaveTextContent('Save the list');
    expect(btn('mail-list-off')).toHaveTextContent('Stop the list…');
  });

  it('stop asks; a 409 stays inline; unreadable hides the card', async () => {
    let status = 409;
    const s = serveSetup(
      pageRoutes('team_b', {
        'GET /api/mail/settings': () =>
          json(mail([{ group: 'team_b', address: 'team_b@b.example', domain: 'b.example', posting: 'members' }])),
        'PUT /api/directory/groups/team_b/mail-list': () =>
          status === 200 ? json({ applied: true }) : json({ error: 'team_b@b.example is a mailbox already' }, 409),
      }),
      { view }
    );
    renderSetup(<LiveGroup name="team_b" />);
    await waitFor(() => expect(btn('mail-list-off')).not.toBeNull());
    await userEvent.click(btn('mail-list-on'));
    expect(await within(sec()).findByRole('alert')).toHaveTextContent('team_b@b.example is a mailbox already');
    status = 200;
    await userEvent.click(btn('mail-list-off'));
    let dlg = await screen.findByRole('dialog', { name: 'Stop the list of team_b?' });
    expect(dlg).toHaveTextContent('Mail to team_b@b.example bounces from now on.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    expect(s.writes()).toHaveLength(1);
    await userEvent.click(btn('mail-list-off'));
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stop the list' }));
    await screen.findByText('The list of team_b is stopped.');
    expect(s.writes()[1]).toEqual({
      method: 'PUT',
      path: '/api/directory/groups/team_b/mail-list',
      body: { enabled: false, domain: '', posting: '' },
    });
    cleanup();

    // No domain on: the words, and Stop only.
    serveSetup(
      pageRoutes('team_b', {
        'GET /api/mail/settings': () =>
          json(mail([{ group: 'team_b', address: 'team_b@b.example', domain: 'b.example', posting: 'members' }], [])),
      }),
      { view }
    );
    renderSetup(<LiveGroup name="team_b" />);
    await screen.findByText('Mail isn’t on for any domain.');
    expect(btn('mail-list-on')).toBeNull();
    expect(btn('mail-list-off')).not.toBeNull();
    cleanup();

    for (const answer of [
      () => json({ error: 'forbidden' }, 403),
      () => json({ error: 'not found' }, 404),
      () => json({ error: 'unavailable' }, 503),
      () => json({ ...mail([]), mail: 'off' }),
      () => json({ ...mail([]), kubernetes: true }),
    ]) {
      serveSetup(pageRoutes('team_b', { 'GET /api/mail/settings': answer }), { view });
      renderSetup(<LiveGroup name="team_b" />);
      await screen.findByRole('heading', { name: 'Used by' });
      await new Promise((r) => setTimeout(r, 20));
      expect(sec()).toBeNull();
      cleanup();
    }
  });

  it.each([
    ['draining', 'old.org (draining)', 'old.org is draining: pick a domain that is on to change this list.'],
    ['off', 'old.org (off)', 'old.org is off: pick a domain that is on to change this list.'],
  ])(
    'a list on a %s domain stays on it, unsaveable until a domain that is on is picked',
    async (state, label, note) => {
      const list = { group: 'team_b', address: 'team_b@old.org', domain: 'old.org', posting: 'members' };
      const s = serveSetup(
        pageRoutes('team_b', {
          'GET /api/mail/settings': () => json(mail([list], [dom('old.org', state), dom('new.org', 'on')])),
          'PUT /api/directory/groups/team_b/mail-list': () => json({ applied: true }),
        }),
        { view }
      );
      renderSetup(<LiveGroup name="team_b" />);
      await waitFor(() => expect(sec()).not.toBeNull());
      const domSel = document.getElementById('pd-gp-mail-dom') as HTMLSelectElement;
      expect(domSel.value).toBe('old.org');
      const own = domSel.querySelector<HTMLOptionElement>('option[value="old.org"]')!;
      expect(own).toBeDisabled();
      expect(own).toHaveTextContent(label);
      await userEvent.selectOptions(document.getElementById('pd-gp-mail-post') as HTMLSelectElement, 'anyone');
      // The Hub refuses any save on a domain that isn't on: the page sends none.
      expect(btn('mail-list-on')).toBeDisabled();
      expect(sec()).toHaveTextContent(note);
      await userEvent.click(btn('mail-list-on'));
      expect(s.writes()).toEqual([]);
      // Moving is an explicit pick of a domain that is on.
      await userEvent.selectOptions(domSel, 'new.org');
      expect(btn('mail-list-on')).not.toBeDisabled();
      expect(sec()).not.toHaveTextContent(note);
      await userEvent.click(btn('mail-list-on'));
      await waitFor(() => expect(s.writes()).toHaveLength(1));
      expect(s.writes()[0]!.body).toEqual({ enabled: true, domain: 'new.org', posting: 'anyone' });
    }
  );

  it('impersonation disables the mail buttons', async () => {
    serveSetup(
      pageRoutes('team_b', {
        'GET /api/mail/settings': () =>
          json(mail([{ group: 'team_b', address: 'team_b@b.example', domain: 'b.example', posting: 'members' }])),
      }),
      { session: IMPERSONATING_SESSION(), view }
    );
    renderSetup(<LiveGroup name="team_b" />);
    await waitFor(() => expect(btn('mail-list-off')).not.toBeNull());
    for (const b of [btn('mail-list-on'), btn('mail-list-off')]) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
  });
});
