/**
 * Plan 7d Task 5: Settings → Mail's Domains card (the old settingsHtml's
 * domains table and act()'s domain-on / domain-save / domain-off; the
 * mockup's domains_card): each domain with its state, its groups as text,
 * the right buttons; Turn off… asks first; every PUT sends the groups
 * array; a refusal stays under its row.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailSettingsView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { DomainsCard, DRAINING_LINE, DOMAINS_FOOT, DOMAINS_SUB, OFF_BODY } from './domains-card';
import { AXE_RULES, stubWide, type Sent } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { mailPanelView } from '../../../test/fixtures/mail-settings';
import { countsInvalidated, refusal, seedCounts } from '../../../test/signin-cards';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const MAIN = 'PUT /api/mail/domains/example.org';
const TEAM_B = 'PUT /api/mail/domains/team-b.example.net';

function serve(routes: Record<string, Route> = {}, impersonating = false): Sent[] {
  return servePage({
    session: makeSession(impersonating ? { impersonation: IMPERSONATING } : {}),
    routes: {
      'GET /api/nav-counts': () => json({}),
      'GET /api/mail/settings': () => json({}),
      [MAIN]: () => json(mailPanelView()),
      [TEAM_B]: () => json(mailPanelView()),
      ...routes,
    },
  });
}

function mount(v: MailSettingsView = mailPanelView()) {
  return renderPage(<DomainsCard v={v} />);
}

const card = () => screen.findByRole('region', { name: 'Domains' });
const row = (c: HTMLElement, name: string) => c.querySelector<HTMLElement>(`[data-mail-domain="${name}"]`)!;
const act = (r: HTMLElement, a: string) => r.querySelector<HTMLButtonElement>(`[data-mail-act="${a}"]`);
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<DomainsCard>', () => {
  it('rows, states, buttons and literal groups', async () => {
    serve();
    const { container } = mount();
    const c = await card();
    expect(c).toHaveAttribute('id', 'mail-domains');
    expect(c).toHaveTextContent(DOMAINS_SUB);
    expect(DOMAINS_SUB).toBe('The main domain and the added domains you turn mail on for.');
    expect(c.querySelector('[data-mail-domains]')).toBeTruthy();
    const heads = within(c)
      .getAllByRole('columnheader')
      .map((h) => h.textContent);
    expect(heads).toEqual(['Domain', 'Mail', 'Groups (who gets an address there)', 'Actions']);

    const main = row(c, 'example.org');
    expect(main).toHaveTextContent('on');
    const mainGroups = main.querySelector<HTMLInputElement>('[data-mail-groups]')!;
    expect(mainGroups.value).toBe('');
    expect(mainGroups.placeholder).toBe('every mailbox (main domain)');
    expect(act(main, 'domain-save')).toHaveTextContent('Save groups');
    expect(act(main, 'domain-off')).toHaveTextContent('Turn off…');
    expect(act(main, 'domain-on')).toBeNull();
    expect(main).not.toHaveTextContent(DRAINING_LINE);

    const b = row(c, 'team-b.example.net');
    expect(b).toHaveTextContent('draining');
    expect(b).toHaveTextContent(DRAINING_LINE);
    expect(DRAINING_LINE).toBe('The MX goes after the MTA-STS max_age; mail sent meanwhile is still received.');
    const bGroups = b.querySelector<HTMLInputElement>('[data-mail-groups]')!;
    expect(bGroups.value).toBe('team_b<x>');
    expect(bGroups.placeholder).toBe('nobody (added domain)');
    expect(b.querySelector('[data-mail-group-chip="team_b<x>"]')).toHaveTextContent('team_b<x>');
    expect(b.innerHTML).not.toContain('team_b<x>');
    expect(act(b, 'domain-on')).toHaveTextContent('Turn on');
    expect(act(b, 'domain-off')).toBeNull();
    expect(act(b, 'domain-save')).toBeNull();

    expect(c).toHaveTextContent(DOMAINS_FOOT);
    expect(DOMAINS_FOOT).toBe(
      'Comma-separated groups. Empty on the main domain: every mailbox; on an added domain: nobody. Mailboxes go to the members of mail_users.'
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('below md each row is a card with its field and full-width buttons', async () => {
    stubWide(false);
    serve();
    const { container } = mount();
    const c = await card();
    const b = row(c, 'team-b.example.net');
    expect(within(b).getByRole('textbox', { name: 'Who gets an address here' })).toHaveValue('team_b<x>');
    expect(b).toHaveTextContent('draining');
    expect(act(b, 'domain-on')!.className).toContain('w-full');
    const main = row(c, 'example.org');
    expect(act(main, 'domain-save')!.className).toContain('w-full');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('turn off asks; Cancel sends nothing; approve PUTs enabled false with the groups', async () => {
    const sent = serve();
    const { client } = mount();
    seedCounts(client);
    const c = await card();
    const main = row(c, 'example.org');
    await userEvent.type(main.querySelector('[data-mail-groups]')!, 'family, kids');
    await userEvent.click(act(main, 'domain-off')!);
    let dlg = await screen.findByRole('dialog', { name: 'Turn mail off for example.org?' });
    expect(dlg).toHaveTextContent(OFF_BODY);
    expect(OFF_BODY).toBe(
      'The MX is removed after the MTA-STS max_age (up to 7 days); mail sent meanwhile is still received. Mailboxes stay.'
    );
    const cancel = within(dlg).getByRole('button', { name: 'Cancel' });
    await waitFor(() => expect(cancel).toHaveFocus());
    expect(within(dlg).getByRole('button', { name: 'Turn off' }).className).toContain('bg-danger');
    await userEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    await userEvent.click(act(main, 'domain-off')!);
    dlg = await screen.findByRole('dialog', { name: 'Turn mail off for example.org?' });
    await userEvent.click(within(dlg).getByRole('button', { name: 'Turn off' }));
    await waitFor(() =>
      expect(writes(sent)).toEqual([
        {
          method: 'PUT',
          path: '/api/mail/domains/example.org',
          query: '',
          body: { enabled: false, groups: ['family', 'kids'] },
        },
      ])
    );
    expect(await screen.findByText('Mail for example.org is draining.')).toBeTruthy();
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
  });

  it('save groups and turn on send the groups array', async () => {
    const sent = serve();
    const { client } = mount();
    seedCounts(client);
    const c = await card();
    const main = row(c, 'example.org');
    await userEvent.type(main.querySelector('[data-mail-groups]')!, ' staff ,, family ');
    await userEvent.click(act(main, 'domain-save')!);
    await waitFor(() =>
      expect(writes(sent)).toEqual([
        {
          method: 'PUT',
          path: '/api/mail/domains/example.org',
          query: '',
          body: { enabled: true, groups: ['staff', 'family'] },
        },
      ])
    );
    expect(await screen.findByText('Saved.')).toBeTruthy();
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));

    const b = row(c, 'team-b.example.net');
    await userEvent.click(act(b, 'domain-on')!);
    await waitFor(() =>
      expect(writes(sent)[1]).toEqual({
        method: 'PUT',
        path: '/api/mail/domains/team-b.example.net',
        query: '',
        body: { enabled: true, groups: ['team_b<x>'] },
      })
    );
    expect(await screen.findByText('Mail is on for team-b.example.net.')).toBeTruthy();
  });

  it('a refusal stays under its row', async () => {
    serve({
      [MAIN]: () => refusal(409, 'example.org is the primary mail domain: pick another one first', 'in_use'),
      [TEAM_B]: () =>
        json({ error: 'no group "ghost"', field: 'domains.team-b.example.net.groups', code: 'unknown' }, 400),
    });
    const { container } = mount();
    const c = await card();
    const main = row(c, 'example.org');
    await userEvent.click(act(main, 'domain-off')!);
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Turn off' }));
    const note = await within(main).findByRole('alert');
    expect(note).toHaveAttribute('data-in-use');
    expect(note).toHaveTextContent('example.org is the primary mail domain: pick another one first');
    expect(row(c, 'team-b.example.net').querySelector('[role="alert"]')).toBeNull();

    const b = row(c, 'team-b.example.net');
    const field = b.querySelector<HTMLInputElement>('[data-mail-groups]')!;
    await userEvent.clear(field);
    await userEvent.type(field, 'ghost');
    await userEvent.click(act(b, 'domain-on')!);
    const err = await within(b).findByRole('alert');
    expect(err).toHaveTextContent('no group "ghost"');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field.getAttribute('aria-errormessage')).toBe(err.id);
    // The main row's note stays its own.
    expect(within(main).getByRole('alert')).toHaveAttribute('data-in-use');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('impersonating: Save groups, Turn on and Turn off… are read-only', async () => {
    const sent = serve({}, true);
    mount();
    const c = await card();
    const buttons = [
      act(row(c, 'example.org'), 'domain-save')!,
      act(row(c, 'example.org'), 'domain-off')!,
      act(row(c, 'team-b.example.net'), 'domain-on')!,
    ];
    await waitFor(() => buttons.forEach((b) => expect(b).toBeDisabled()));
    expect(c).toHaveTextContent(READ_ONLY_REASON);
    expect(writes(sent)).toEqual([]);
  });
});
