/**
 * Plan 7d Task 3: Settings → Mail's "Mail server" card (the old
 * stateHtml/fillState and settingsHtml's problem note): the slot's states
 * by data-mail-state, the wired provider's row (its texts as text, Review
 * Focus 4), Switch… and Unwire…, the void and the problem with Retry (the
 * op sheet, as 3f's tab), the admin view card, and impersonation (Review
 * Focus 6).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { MailSettingsView, MailStatusView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { MailServerCard } from './mail-server-card';
import type { MailServer } from '../../../lib/hub-settings/mail/queries';
import { AXE_RULES, recordFor, stubWide, type Sent } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { HOSTILE_VOID, mailProvider, mailStatus, mailView } from '../../../test/fixtures/mail-settings';
import { countsInvalidated, seedCounts } from '../../../test/signin-cards';
import { IMPERSONATING, json, makeSession, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const SERVERS: MailServer[] = [
  { id: 'stalwart', label: 'Mail<x>' },
  { id: 'mailcow', label: '' },
];

function serve(routes: Record<string, Route> = {}, impersonating = false): Sent[] {
  return servePage({
    session: makeSession(impersonating ? { impersonation: IMPERSONATING } : {}),
    routes: {
      'GET /api/nav-counts': () => json({}),
      'GET /api/instances/stalwart/op': () => json(recordFor('stalwart', 'op-void', 'mail.void')),
      ...routes,
    },
  });
}

function mount(v: MailSettingsView, status: MailStatusView | null, servers: MailServer[] = SERVERS) {
  return renderPage(<MailServerCard v={v} status={status} servers={servers} />);
}

const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const act = (a: string) => q<HTMLButtonElement>(`[data-mail-act="${a}"]`);
const writes = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET');
async function card() {
  return screen.findByRole('region', { name: 'Mail server' });
}

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MailServerCard>', () => {
  it('closed, none and wired states by data-mail-state', async () => {
    serve();
    // closed: mail off.
    const closed = mount(mailView({ mail: 'off' }), null);
    let c = await card();
    expect(q('[data-mail-state]')).toHaveAttribute('data-mail-state', 'closed');
    const off = q('[data-mail-off]')!;
    expect(within(off).getByRole('heading', { name: 'Mail is off' })).toBeTruthy();
    expect(off).toHaveTextContent('Turn it on on the server: ./portcullis mail enable.');
    // The facts still show (the Hub saves with mail off).
    expect(q('[data-mail-relay]')).toHaveTextContent('none (direct delivery)');
    expect((await axe(closed.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // none, with servers installed: their Mail tabs, labels as text, and the Marketplace.
    serve();
    const none = mount(mailView(), mailStatus(null));
    c = await card();
    expect(
      within(c).getByText(
        'One mail server app at a time is wired to Portcullis. Its Mail tab has the details; switching and unwiring happen here.'
      )
    ).toBeTruthy();
    expect(q('[data-mail-state]')).toHaveAttribute('data-mail-state', 'none');
    expect(within(c).getByRole('heading', { name: 'No mail server is wired' })).toBeTruthy();
    expect(c).toHaveTextContent("Installed mail servers (open one's Mail tab to wire it):");
    const links = within(q('[data-mail-instances]')!).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Mail<x>', '/apps/instance/?id=stalwart&tab=mail'],
      ['mailcow', '/apps/instance/?id=mailcow&tab=mail'],
    ]);
    expect(q('[data-mail-instances]')!.innerHTML).not.toContain('<x>');
    const mkt = q<HTMLAnchorElement>('[data-mail-marketplace]')!;
    expect(mkt).toHaveTextContent('Find a mail server in the Marketplace');
    expect(mkt.getAttribute('href')).toBe('/apps/?view=marketplace&filter=mail');
    expect(act('switch')).toBeNull();
    expect((await axe(none.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // none, nothing installed.
    serve();
    mount(mailView(), mailStatus(null), []);
    c = await card();
    expect(c).toHaveTextContent('No mail server app is installed.');
    expect(q('[data-mail-instances]')).toBeNull();
    expect(q('[data-mail-marketplace]')).toBeTruthy();
    cleanup();

    // wired: the provider's texts as text, Switch…, Unwire…, Retry.
    serve();
    const wired = mount(mailView(), mailStatus(mailProvider({ void: HOSTILE_VOID, mode: 'automatic', held: true })));
    c = await card();
    expect(q('[data-mail-state]')).toHaveAttribute('data-mail-state', 'wired');
    expect(q('[data-mail-label]')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(q('[data-mail-version]')!.textContent).toBe('<b>1</b>');
    expect(q('[data-mail-mode]')!.textContent).toBe('automatic · held');
    const inst = q<HTMLAnchorElement>('[data-mail-instance]')!;
    expect(inst.textContent).toBe('stalwart');
    expect(inst.getAttribute('href')).toBe('/apps/instance/?id=stalwart&tab=mail');
    expect(c).toHaveTextContent('reachable');
    expect(act('switch')).toHaveTextContent('Switch…');
    expect(act('switch')).toHaveAttribute('data-mail-from', 'stalwart');
    expect(act('unwire')).toHaveTextContent('Unwire…');
    expect(act('unwire')).toHaveAttribute('data-mail-from', 'stalwart');
    expect(act('retry-void')).toHaveTextContent('Retry');
    expect(q('[data-mail-void-text]')!.textContent).toContain(': <script>.');
    // Nothing of the provider's reached the markup.
    expect(c.querySelector('img[src="x"]')).toBeNull();
    expect(c.querySelector('script')).toBeNull();
    expect(c.querySelector('[data-mail-version] b')).toBeNull();
    expect(c.innerHTML).not.toContain('<img src=x');
    expect(c.innerHTML).not.toContain('<b>1</b>');
    expect(c.innerHTML).not.toContain('<script>');
    expect((await axe(wired.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // wired but unreachable.
    serve();
    mount(mailView(), mailStatus(mailProvider(), { reachable: false }));
    c = await card();
    expect(c).toHaveTextContent('mail provider unreachable');
    expect(q('[data-mail-void]')).toBeNull();
  });

  it('Switch… opens the switch dialog from the wired one; Unwire… its dialog', async () => {
    serve({
      'GET /api/instances/mailcow/mail-provider': () =>
        json({
          wired: false,
          mode: '',
          provider: null,
          void: null,
          held: null,
          refused_because: [],
          warning: '',
          admin_view: false,
          label: 'mailcow',
          fresh_auth: null,
        }),
    });
    mount(mailView(), mailStatus(mailProvider({ label: 'Stalwart' })));
    await card();
    await userEvent.click(act('switch')!);
    const sw = await screen.findByRole('dialog', { name: 'Switch the mail server' });
    // The candidates leave the wired one out.
    expect(
      within(sw)
        .getAllByRole('option')
        .map((o) => o.textContent)
    ).toEqual(['mailcow']);
    await userEvent.click(within(sw).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await userEvent.click(act('unwire')!);
    expect(await screen.findByRole('dialog', { name: 'Unwire Stalwart as the mail server?' })).toBeTruthy();
  });

  it('Switch opens the dialog from the wired provider', async () => {
    const view = (label: string) =>
      json({
        wired: false,
        mode: '',
        provider: null,
        void: null,
        held: null,
        refused_because: [],
        warning: '',
        admin_view: false,
        label,
        switch_phrase: '2 mailboxes start empty',
        fresh_auth: null,
      });
    const servers: MailServer[] = [
      { id: 'mailcow', label: 'mailcow · Home' },
      { id: 'stalwart', label: 'Stalwart' },
      { id: 'maddy', label: '' },
    ];
    serve({
      'GET /api/instances/mailcow/mail-provider': () => view('mailcow'),
      'GET /api/instances/maddy/mail-provider': () => view('maddy'),
    });
    mount(mailView(), mailStatus(mailProvider({ label: 'Stalwart' })), servers);
    await card();
    const sw = act('switch')!;
    expect(sw).toHaveAttribute('data-mail-act', 'switch');
    expect(sw).toHaveAttribute('data-mail-from', 'stalwart');
    await userEvent.click(sw);
    const dlg = await screen.findByRole('dialog', { name: 'Switch the mail server' });
    // from (the hook's id) and fromLabel (the provider's label) in the sub line.
    expect(dlg).toHaveAccessibleDescription('from Stalwart (stalwart)');
    // The candidates: every installed mail server but from, in order.
    expect(
      within(dlg)
        .getAllByRole('option')
        .map((o) => (o as HTMLOptionElement).value)
    ).toEqual(['mailcow', 'maddy']);
    await waitFor(() => expect(q('[data-mail-switch-fresh]')).toHaveTextContent('Stalwart stays wired, read-only'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    cleanup();

    // No label: the template's id names it.
    serve({ 'GET /api/instances/mailcow/mail-provider': () => view('mailcow') });
    mount(mailView(), mailStatus(mailProvider({ label: '', template: 'stalwart-mail' })), servers);
    await card();
    await userEvent.click(act('switch')!);
    expect(await screen.findByRole('dialog', { name: 'Switch the mail server' })).toHaveAccessibleDescription(
      'from stalwart-mail (stalwart)'
    );
  });

  it('kube shows only the Kubernetes note', async () => {
    serve();
    const { container } = mount(
      mailView({ kubernetes: true, problem: 'x' }),
      mailStatus(mailProvider({ void: HOSTILE_VOID }))
    );
    const c = await card();
    const kube = q('[data-mail-kube]')!;
    expect(within(kube).getByRole('heading', { name: "Mail isn't available on Kubernetes yet" })).toBeTruthy();
    expect(kube).toHaveTextContent('Docker or rootless Podman only.');
    expect(q('[data-mail-state]')).toBeNull();
    expect(q('[data-mail-problem]')).toBeNull();
    expect(q('[data-mail-relay]')).toBeNull();
    expect(c.querySelectorAll('button')).toHaveLength(0);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('the mass-removal guard shows only while a removal waits', async () => {
    serve();
    const pr = {
      since: '2026-11-15T09:00:00Z',
      confirmed: false,
      confirm_phrase: 'remove 2 mailboxes',
      accounts: [
        { username: 'alice', uuid: 'u-1', revoked: true },
        { username: 'bob<x>', uuid: 'u-2', revoked: false },
      ],
    };
    const { container } = mount(mailView({ pending_removal: pr }), mailStatus(mailProvider()));
    const c = await card();
    const box = c.querySelector('[data-mail-pending]')!;
    expect(box).toHaveTextContent('bob<x> (revoking failed: retrying)');
    expect(box.querySelector('[data-mail-act="confirm-removal"]')).toHaveAttribute('data-mail-uuids', 'u-1,u-2');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    mount(mailView(), mailStatus(mailProvider()));
    expect((await card()).querySelector('[data-mail-pending]')).toBeNull();
  });

  it('void: the words and Retry opens the op sheet', async () => {
    const sent = serve({
      'POST /api/mail/provider/retry-void': () =>
        json(
          { op_id: 'op-void', op: 'mail.void', instance: 'stalwart', poll: '/api/instances/stalwart/op?op_id=op-void' },
          202
        ),
    });
    const { container, client } = mount(
      mailView(),
      mailStatus(
        mailProvider({
          void: { reason: 'switch', since: '2026-12-21T18:10:00Z', error: 'mailctl: 503 provider starting' },
        })
      )
    );
    seedCounts(client);
    await card();
    const box = q('[data-mail-void]')!;
    expect(q('[data-mail-void-text]')!.textContent).toBe(
      "A void of every mail password is owed (switch): mailctl: 503 provider starting. People can't sign in to mail until it succeeds."
    );
    expect(within(box).getByRole('button', { name: 'Retry' })).toBe(act('retry-void'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(act('retry-void')!);
    await waitFor(() =>
      expect(writes(sent)).toEqual([{ method: 'POST', path: '/api/mail/provider/retry-void', query: '', body: {} }])
    );
    await waitFor(() =>
      expect(sent.some((s) => s.path === '/api/instances/stalwart/op' && s.query.includes('op_id=op-void'))).toBe(true)
    );
    expect(await screen.findByText('Retrying the void…')).toBeTruthy();
    // The Settings counts are read again (invalidateMail).
    await waitFor(() => expect(countsInvalidated(client)).toBe(true));
  });

  it('void: a refused Retry is said in the note', async () => {
    serve({ 'POST /api/mail/provider/retry-void': () => json({ error: 'no void is owed' }, 409) });
    mount(mailView(), mailStatus(mailProvider({ void: HOSTILE_VOID })));
    await card();
    await userEvent.click(act('retry-void')!);
    const alert = await within(q('[data-mail-void]')!).findByRole('alert');
    expect(alert).toHaveTextContent('no void is owed');
  });

  it('problem note with Retry', async () => {
    const sent = serve({
      'POST /api/mail/provider/retry-void': () =>
        json(
          { op_id: 'op-void', op: 'mail.void', instance: 'stalwart', poll: '/api/instances/stalwart/op?op_id=op-void' },
          202
        ),
    });
    const { container } = mount(mailView({ problem: "Mail can't be managed: <x>" }), mailStatus(null));
    await card();
    const note = q('[data-mail-problem]')!;
    expect(note.textContent).toBe(
      "Mail can't be managed: <x>. Retry voids every mail password and writes a fresh secret for the wired provider (or unwire it and wire it again). Retry"
    );
    expect(note.querySelector('strong')).toHaveTextContent('Retry');
    expect(note.querySelector('x')).toBeNull();
    const retry = within(note).getByRole('button', { name: 'Retry' });
    expect(retry).toHaveAttribute('data-mail-act', 'retry-void');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(retry);
    await waitFor(() => expect(writes(sent).map((s) => s.path)).toEqual(['/api/mail/provider/retry-void']));
    expect(await screen.findByText('Retrying the void…')).toBeTruthy();
    cleanup();

    // Also with mail off; never on Kubernetes (above).
    serve();
    mount(mailView({ mail: 'off', problem: 'p' }), null);
    await card();
    expect(q('[data-mail-problem]')).toBeTruthy();
  });

  it('admin view card only when routed; the button opens the tab from the click', async () => {
    serve();
    const { container } = mount(
      mailView(),
      mailStatus(mailProvider({ label: '<b>S</b>', mode: 'normal', admin_view: true }))
    );
    await card();
    expect(q('[data-mail-admin-view-warning]')!.textContent).toBe(
      "<b>S</b>'s own admin screen is read-only here. Make changes in Portcullis (Settings → Mail); changes made elsewhere would bypass Portcullis's mail safeguards."
    );
    const open = q<HTMLButtonElement>('[data-mail-admin-view-open]')!;
    expect(open.textContent).toBe("Open <b>S</b>'s admin (read-only)");
    expect(q('[data-mail-admin-view] b')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    // The tab opens in the click itself, before any request (a blocked one asks for no ticket).
    const opener = vi.fn(() => null);
    vi.stubGlobal('open', opener);
    fireEvent.click(open);
    expect(opener).toHaveBeenCalledWith('about:blank', expect.any(String));
    expect(await screen.findByRole('alert')).toHaveTextContent("Your browser blocked the admin view's new tab.");
    cleanup();

    // The template's id when there is no label.
    serve();
    mount(mailView(), mailStatus(mailProvider({ label: '', admin_view: true })));
    await card();
    expect(q('[data-mail-admin-view-open]')!.textContent).toBe("Open stalwart's admin (read-only)");
    cleanup();

    serve();
    mount(mailView(), mailStatus(mailProvider({ admin_view: false })));
    await card();
    expect(q('[data-mail-admin-view]')).toBeNull();
  });

  it('impersonating: Switch…, Unwire…, Retry and the admin view are read-only', async () => {
    const sent = serve({}, true);
    mount(mailView({ problem: 'p' }), mailStatus(mailProvider({ void: HOSTILE_VOID, admin_view: true })));
    await card();
    await screen.findAllByText(READ_ONLY_REASON);
    const buttons = [
      act('switch')!,
      act('unwire')!,
      ...Array.from(document.querySelectorAll<HTMLButtonElement>('[data-mail-act="retry-void"]')),
      q<HTMLButtonElement>('[data-mail-admin-view-open]')!,
    ];
    expect(buttons).toHaveLength(5);
    for (const b of buttons) {
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    for (const b of buttons) fireEvent.click(b);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
  });
});
