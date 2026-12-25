/**
 * Plan 7b Task 6: <DomainsCard> (was index.html's loadDomains table):
 * the main domain first and read-only, the added domains with DNS and ⋯,
 * the DNS detail row per domain (TestDNSPanelEmbedded), the domains
 * service down (Review Focus 2) and the phone cards.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { DomainsCard, LINK_DOWN } from './domains-card';
import { CAA_ERROR, MAIN, mockDomains, renderNetwork, serveNetwork } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const bodyRows = (c: HTMLElement) => [...c.querySelectorAll<HTMLTableRowElement>('tbody tr')];

describe('<DomainsCard>', () => {
  it('main row first, read-only, then added rows', async () => {
    serveNetwork();
    const { container } = renderNetwork(<DomainsCard />);
    await screen.findByText('team-b.example.org');
    const card = container.querySelector('section#domains')!;
    expect(within(card as HTMLElement).getByRole('heading', { name: 'Domains' })).toBeTruthy();
    expect(card.textContent).toContain(
      'Extra domains or subdomains for app instances (never for the portal, Hub, people or sign-in pages).'
    );
    expect([...card.querySelectorAll('th')].map((t) => t.textContent)).toEqual([
      'Domain',
      'DNS provider',
      'Records',
      'HTTPS certificate until',
      'State',
      'Actions',
    ]);
    const rows = bodyRows(container);
    expect(rows).toHaveLength(3);
    const main = rows[0]!;
    expect(main.textContent).toContain(MAIN);
    expect(main.textContent).toContain('main domain');
    expect(main.textContent).toContain('The portal, Hub, people and sign-in pages. Its records are set on the server.');
    expect(main.textContent).toContain('on the server');
    // Read-only: DNS only, no menu, Fix or token.
    expect(main.querySelector('[data-domain-dns-main]')).not.toBeNull();
    expect(main.querySelectorAll('button')).toHaveLength(1);
    expect(main.querySelector('[data-domain-token], [data-domain-delete], [data-domain-dns]')).toBeNull();
    expect(main.textContent).not.toContain('Fix');

    const teamB = rows[1]!;
    expect(teamB.querySelector('code')?.textContent).toBe('team-b.example.org');
    expect(teamB.textContent).toContain(CAA_ERROR);
    expect(teamB.textContent).toContain('cloudflare');
    expect(teamB.textContent).toContain('not ok');
    expect(teamB.textContent).toContain('—');
    expect(teamB.textContent).toContain('waiting for records');
    expect(within(teamB).getByRole('button', { name: 'More actions for team-b.example.org' })).toBeTruthy();
    const photos = rows[2]!;
    expect(photos.textContent).toContain('porkbun');
    expect(photos.textContent).toContain('19 Mar 2027');
    expect(photos.textContent).toContain('ready');
    expect(card.textContent).toContain(
      "A domain receives hostnames once its records are OK and its certificate is valid. DNS provider tokens are write-only: they go to core's domains service and are never shown again."
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The main DNS opens the main plan's sheet.
    await userEvent.click(main.querySelector<HTMLButtonElement>('[data-domain-dns-main]')!);
    const sheet = await screen.findByRole('dialog', { name: `DNS plan of ${MAIN}` });
    expect(sheet.textContent).toContain('the main domain · read-only');
    expect(sheet.querySelector('#dns-main-root')).not.toBeNull();
  });

  it('DNS toggles the detail row per domain', async () => {
    serveNetwork();
    const { container } = renderNetwork(<DomainsCard />);
    await screen.findByText('team-b.example.org');
    const btn = container.querySelector<HTMLButtonElement>('[data-domain-dns="team-b.example.org"]')!;
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-dns-row]')).toBeNull();
    await userEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('true');
    const row = container.querySelector('[data-dns-row="team-b.example.org"]')!;
    expect(row).not.toBeNull();
    // Right under its domain's row, across every column.
    const rows = bodyRows(container);
    expect(rows.indexOf(row as HTMLTableRowElement)).toBe(2);
    expect(row.querySelector('td')?.getAttribute('colspan')).toBe('6');
    expect(row.textContent).toContain('DNS plan of team-b.example.org');
    expect(container.querySelector('[data-dns-row="photos.family.net"]')).toBeNull();
    // A second domain opens its own.
    await userEvent.click(container.querySelector<HTMLButtonElement>('[data-domain-dns="photos.family.net"]')!);
    expect(container.querySelectorAll('[data-dns-row]')).toHaveLength(2);
    // A second click closes it and unmounts its plan.
    await userEvent.click(btn);
    expect(btn.getAttribute('aria-expanded')).toBe('false');
    expect(container.querySelector('[data-dns-row="team-b.example.org"]')).toBeNull();
    expect(container.textContent).not.toContain('DNS plan of team-b.example.org');
    expect(container.querySelector('[data-dns-row="photos.family.net"]')).not.toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('service down shows the last known rows without actions', async () => {
    serveNetwork({
      'GET /api/domains': () => json({ error: 'domains service unreachable', domains: mockDomains() }, 503),
    });
    const { container } = renderNetwork(<DomainsCard />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe(
      "The domains service isn't answering (503): showing the last known status. New hostnames on these domains are refused until it answers."
    );
    expect(container.textContent).toContain('team-b.example.org');
    expect(container.textContent).toContain('photos.family.net');
    expect(container.querySelector('[data-domain-dns]')).toBeNull();
    expect(screen.queryByRole('button', { name: /More actions/ })).toBeNull();
    expect(screen.queryByRole('button', { name: /Add a domain/ })).toBeNull();
    // The main domain's plan is the Hub's: still there.
    expect(container.querySelector('[data-domain-dns-main]')).not.toBeNull();
    expect(container.textContent).not.toContain('No added domains.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    serveNetwork({
      'GET /api/domains': () => json({ error: 'the domains service is not configured', disabled: true, domains: [] }, 503),
    });
    const r2 = renderNetwork(<DomainsCard />);
    const a2 = await screen.findByRole('alert');
    expect(a2.textContent).toBe('the domains service is not configured');
    expect(r2.container.querySelector('[data-domain-dns-main]')).toBeNull();
    expect(screen.queryByRole('button', { name: /Add a domain/ })).toBeNull();
  });

  it('a deep link while the service is down or the read failed opens nothing and says so', async () => {
    serveNetwork({
      'GET /api/domains': () => json({ error: 'domains service unreachable', domains: mockDomains() }, 503),
    });
    const { container } = renderNetwork(<DomainsCard link={{ token: 'team-b.example.org' }} />);
    await screen.findByText(LINK_DOWN);
    expect(LINK_DOWN).toBe("The domains service isn't answering: this link can't be opened now.");
    expect(container.querySelector('#domains')!.textContent).toContain(LINK_DOWN);
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(container.querySelector('[data-flash]')).toBeNull();
    cleanup();

    serveNetwork({
      'GET /api/domains': () => json({ error: 'domains service unreachable', domains: [] }, 503),
    });
    renderNetwork(<DomainsCard link={{ add: { name: 'team-c.example.org', provider: 'cloudflare' } }} />);
    await screen.findByText(LINK_DOWN);
    expect(screen.queryByRole('dialog')).toBeNull();
    cleanup();

    serveNetwork({ 'GET /api/domains': () => json({ error: 'boom' }, 500) });
    renderNetwork(<DomainsCard link={{ add: { name: 'team-c.example.org', provider: null } }} />);
    await screen.findByText(LINK_DOWN);
    expect(screen.queryByRole('dialog')).toBeNull();
    // The failed read keeps its own error and Try again.
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
  });

  it('empty, a failed read and impersonation', async () => {
    serveNetwork({ 'GET /api/domains': () => json(null) }, { impersonating: true });
    const { container } = renderNetwork(<DomainsCard />);
    await screen.findByText('No added domains.');
    const add = screen.getByRole('button', { name: /Add a domain…/ });
    expect(add).toBeDisabled();
    expect(add).toHaveAttribute('title', READ_ONLY_REASON);
    expect(container.querySelector('[data-domain-dns-main]')).not.toBeNull();
    cleanup();

    let fail = true;
    serveNetwork({
      'GET /api/domains': () => (fail ? json({ error: 'boom' }, 500) : json(mockDomains())),
    });
    renderNetwork(<DomainsCard />);
    const err = await screen.findByRole('alert');
    expect(err.textContent).toContain("The domains couldn't be loaded: 500 boom.");
    fail = false;
    await userEvent.click(within(err).getByRole('button', { name: 'Try again' }));
    await screen.findByText('team-b.example.org');
  });

  it('phone cards and the menu as a bottom sheet', async () => {
    stubWide(false);
    serveNetwork();
    const { container } = renderNetwork(<DomainsCard />);
    await screen.findByText('team-b.example.org');
    expect(container.querySelector('table')).toBeNull();
    const cards = [...container.querySelectorAll<HTMLElement>('[data-domain-card]')];
    expect(cards.map((c) => c.getAttribute('data-domain-card'))).toEqual([MAIN, 'team-b.example.org', 'photos.family.net']);
    expect(cards[0]!.textContent).toContain('main');
    expect(cards[0]!.textContent).toContain('Records set on the server');
    expect(within(cards[0]!).getAllByRole('button').map((b) => b.textContent)).toEqual(['DNS…']);
    expect(cards[1]!.textContent).toContain('cloudflare · records not ok · HTTPS until —');
    expect(cards[1]!.textContent).toContain(CAA_ERROR);
    expect(cards[2]!.textContent).toContain('porkbun · records ok · HTTPS until 19 Mar 2027');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // DNS… opens the plan as a sheet.
    await userEvent.click(within(cards[1]!).getByRole('button', { name: 'DNS…' }));
    const plan = await screen.findByRole('dialog', { name: 'DNS plan of team-b.example.org' });
    expect(plan.textContent).toContain('Settings → Network');
    await userEvent.click(within(plan).getAllByRole('button', { name: 'Close' })[0]!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    // ⋯ is a bottom sheet with 44 px rows.
    await userEvent.click(within(cards[1]!).getByRole('button', { name: 'More actions for team-b.example.org' }));
    const menu = await screen.findByRole('dialog', { name: 'team-b.example.org' });
    const token = menu.querySelector<HTMLButtonElement>('[data-domain-token="team-b.example.org"]')!;
    const del = menu.querySelector<HTMLButtonElement>('[data-domain-delete="team-b.example.org"]')!;
    expect(token.textContent).toContain('Replace token…');
    expect(del.textContent).toContain('Remove…');
    for (const b of [token, del]) expect(b.className).toContain('min-h-[var(--pc-touch)]');
    await userEvent.click(token);
    const sheet = await screen.findByRole('dialog', { name: 'Replace the DNS provider token' });
    expect(sheet.querySelector('[data-token-row="team-b.example.org"]')).not.toBeNull();
  });
});
