import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { Bypass, InstanceView, VPNProviderView, VPNView } from '@portcullis/api';
import { AccessTab } from './access-tab';
import { useInstances } from '../../lib/apps/queries';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, familyInstance } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const REACH = `/api/instances/${FAMILY}/reach`;
const VPN_SENTENCE =
  'VPN-only apps answer only on the VPN entrypoint, behind sign-in and the device ↔ person binding. Switching back to the internet widens access.';

function provider(id: string, label: string, wired: boolean): VPNProviderView {
  return {
    id,
    label,
    source: 'hook',
    wired,
    stale: false,
    ranges: ['100.64.0.0/10'],
    devices: 2,
    online: 1,
    refreshed_at: null,
    last_error: '',
    compat: null,
    problems: [],
    dns_manual: false,
    dns_acked: false,
    dns_error: '',
    dns_records: [],
    static: [],
    refresh: '60s',
  };
}

/** The mockup's frame: server mode, the built-in and NetBird · Family wired, both ticked, public links on. */
function vpnView(o: Partial<VPNView> = {}): VPNView {
  return {
    mode: 'server',
    public_enrol: false,
    wg: { up: true, error: '' },
    builtin: { subnet: '10.77.0.0/24', port: 51820, devices: 3, online: 1 },
    providers: [provider('netbird', 'NetBird · Family', true), provider('tailscale', 'Tailscale', false)],
    settings: { users_group: '', devices_per_person: 10, expiry: '1y' },
    failed_closed: [],
    reach: { [FAMILY]: { mode: 'vpn', via: ['builtin', 'netbird'], public_links: true } },
    ...o,
  };
}

const sharing: Bypass = {
  kind: 'public_paths',
  hosts: ['family.example.org'],
  paths: [
    { path: '/s/', match: 'prefix' },
    { path: '/apps/files_sharing/', match: 'static' },
  ],
  tier: 'default',
  reason: 'Public exceptions are on (Settings → Public exceptions)',
};
const inst: InstanceView = { ...familyInstance, bypass: [sharing] };

/** GET /api/vpn answers what the last PUT stored (as the Hub does). */
function serve(o: { vpn?: VPNView; put?: () => Response } = {}) {
  const view = o.vpn ?? vpnView();
  return servePage({
    routes: {
      'GET /api/vpn': () => json(view),
      [`PUT ${REACH}`]:
        o.put ??
        (async (req) => {
          view.reach = { ...view.reach, [FAMILY]: await req.json() };
          return new Response(null, { status: 204 });
        }),
    },
  });
}

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const box = (id: string) => q<HTMLInputElement>(`[data-reach-via="${id}"]`)!;
const mode = () => q<HTMLSelectElement>('[data-reach-mode]')!;
const saveButton = () => screen.getByRole('button', { name: 'Save access…' });
async function ready() {
  await waitFor(() => expect(q('[data-reach-mode]')).toBeTruthy());
}

/** The tab as the page shows it, with the page's instances poll (what the save invalidates). */
function Page() {
  useInstances();
  return (
    <>
      {/* The click handler stands in for next/link's own (jsdom can't navigate). */}
      <a href="/backups/" onClick={(e) => e.preventDefault()}>
        Backups
      </a>
      <AccessTab inst={inst} />
    </>
  );
}

describe('<AccessTab>', () => {
  it('shows mode, providers and public-links', async () => {
    serve();
    const { container } = renderPage(<Page />);
    await ready();
    const section = q('[data-reach-section]')!;
    expect(within(section).getByRole('heading', { level: 2 })).toHaveTextContent('Who can reach it');
    expect(section).toHaveTextContent('Where requests may come from.');
    expect(section.querySelector('[data-reach-box] [data-reach="' + FAMILY + '"]')).toBeTruthy();
    expect(mode().id).toBe('reach-mode');
    expect(screen.getByLabelText('Reachable from')).toBe(mode());
    expect(Array.from(mode().options).map((o) => [o.value, o.textContent])).toEqual([
      ['vpn', 'only Portcullis VPNs'],
      ['internet', 'the internet (default)'],
    ]);
    expect(mode().value).toBe('vpn');
    const through = q('[data-reach-through]')!;
    expect(through).toHaveTextContent('Through');
    expect(Array.from(through.querySelectorAll('[data-reach-via]')).map((c) => c.getAttribute('data-reach-via'))).toEqual(
      ['*', 'builtin', 'netbird']
    );
    expect(screen.getByLabelText('every VPN provider')).toBe(box('*'));
    expect(screen.getByLabelText('Portcullis VPN (built-in)')).toBe(box('builtin'));
    expect(screen.getByLabelText('NetBird · Family')).toBe(box('netbird'));
    expect(box('*').checked).toBe(false);
    expect(box('builtin').checked).toBe(true);
    expect(box('netbird').checked).toBe(true);
    // An unwired provider is no choice.
    expect(q('[data-reach-via="tailscale"]')).toBeNull();
    const pl = q<HTMLInputElement>('[data-reach-public-links]')!;
    expect(screen.getByLabelText('Public links stay on the internet (server mode)')).toBe(pl);
    expect(pl.checked).toBe(true);
    expect(saveButton()).toHaveAttribute('data-reach-save', FAMILY);
    expect(section).toHaveTextContent(VPN_SENTENCE);
    expect(section.querySelector('[data-reach-result]')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('on the internet: every VPN provider ticked, no public links outside server mode, the no-VPN note', async () => {
    serve({ vpn: vpnView({ mode: 'admin', builtin: null, providers: [], reach: {} }) });
    renderPage(<Page />);
    await ready();
    expect(mode().value).toBe('internet');
    expect(box('*').checked).toBe(true);
    expect(q('[data-reach-public-links]')).toBeNull();
    expect(
      screen.getByText(
        "No VPN is wired yet: wire a VPN first (Settings → Network → VPN, or a VPN app's VPN tab)."
      )
    ).toBeInTheDocument();
  });

  it('a VPN-only instance with no provider shows no box ticked (never every provider)', async () => {
    serve({ vpn: vpnView({ reach: { [FAMILY]: { mode: 'vpn', via: [], public_links: false } } }) });
    renderPage(<Page />);
    await ready();
    expect(['*', 'builtin', 'netbird'].map((id) => box(id).checked)).toEqual([false, false, false]);
  });

  it('the confirm words and Save and restart PUTs the body', async () => {
    const sent = serve();
    renderPage(<Page />);
    await ready();

    // The mockup's dialog; Cancel has the focus and sends nothing.
    await userEvent.click(saveButton());
    let dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: `Make ${FAMILY} reachable only through the VPN?` })).toBeTruthy();
    expect(dlg).toHaveTextContent('Only through Portcullis VPN (built-in) and NetBird · Family. It restarts.');
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(sent.some((s) => s.method === 'PUT')).toBe(false);

    // Narrowed to the built-in: exactly that is sent.
    await userEvent.click(box('netbird'));
    await userEvent.click(saveButton());
    dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Only through Portcullis VPN (built-in). It restarts.');
    const reads = sent.filter((s) => s.method === 'GET' && s.path === '/api/instances').length;
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save and restart' }));
    await waitFor(() => expect(sent.filter((s) => s.method === 'PUT')).toHaveLength(1));
    expect(sent.find((s) => s.method === 'PUT')).toEqual({
      method: 'PUT',
      path: REACH,
      query: '',
      body: { mode: 'vpn', via: ['builtin'], public_links: true },
    });
    expect(await within(q('[data-reach-result]')!).findByText('Saved: the app restarts with its new access.')).toBeTruthy();
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'GET' && s.path === '/api/instances').length).toBeGreaterThan(reads)
    );

    // No provider ticked: [] (nobody), never every provider.
    await userEvent.click(box('builtin'));
    await userEvent.click(saveButton());
    dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Only through no provider (nobody can reach it). It restarts.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save and restart' }));
    await waitFor(() => expect(sent.filter((s) => s.method === 'PUT')).toHaveLength(2));
    expect(sent.filter((s) => s.method === 'PUT')[1]!.body).toEqual({ mode: 'vpn', via: [], public_links: true });

    // "every VPN provider" ticked: ['*'] alone.
    await userEvent.click(box('builtin'));
    await userEvent.click(box('*'));
    await userEvent.click(saveButton());
    dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('Only through every VPN provider. It restarts.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save and restart' }));
    await waitFor(() => expect(sent.filter((s) => s.method === 'PUT')).toHaveLength(3));
    expect(sent.filter((s) => s.method === 'PUT')[2]!.body).toEqual({ mode: 'vpn', via: ['*'], public_links: true });

    // Back to the internet: no via, the public links as ticked.
    await userEvent.selectOptions(mode(), 'internet');
    await userEvent.click(q<HTMLInputElement>('[data-reach-public-links]')!);
    await userEvent.click(saveButton());
    dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: `Make ${FAMILY} reachable from the internet?` })).toBeTruthy();
    expect(dlg).toHaveTextContent('It restarts.');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save and restart' }));
    await waitFor(() => expect(sent.filter((s) => s.method === 'PUT')).toHaveLength(4));
    expect(sent.filter((s) => s.method === 'PUT')[3]!.body).toEqual({ mode: 'internet', via: [], public_links: false });
  });

  it('any widening makes Save and restart red; a narrowing does not', async () => {
    serve({ vpn: vpnView({ reach: { [FAMILY]: { mode: 'vpn', via: ['builtin'], public_links: false } } }) });
    renderPage(<Page />);
    await ready();
    const publicLinks = () => q<HTMLInputElement>('[data-reach-public-links]')!;
    /** Opens the confirm, reads whether its approve is red, cancels. */
    const red = async () => {
      await userEvent.click(saveButton());
      const dlg = await screen.findByRole('dialog');
      const isRed = within(dlg).getByRole('button', { name: 'Save and restart' }).className.includes('bg-danger');
      await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
      return isRed;
    };

    // Narrowing (the built-in unticked: nobody) is not red.
    await userEvent.click(box('builtin'));
    expect(await red()).toBe(false);
    await userEvent.click(box('builtin'));
    // A provider the saved reach lacks is red.
    await userEvent.click(box('netbird'));
    expect(await red()).toBe(true);
    await userEvent.click(box('netbird'));
    // A subset to every VPN provider is red.
    await userEvent.click(box('*'));
    expect(await red()).toBe(true);
    await userEvent.click(box('*'));
    // Public links turning on is red.
    await userEvent.click(publicLinks());
    expect(await red()).toBe(true);
    await userEvent.click(publicLinks());
    // VPN-only to the internet is red.
    await userEvent.selectOptions(mode(), 'internet');
    expect(await red()).toBe(true);
  });

  it('refusal shows in data-reach-result', async () => {
    serve({ put: () => json({ error: 'no wired VPN provider is live: wire one first' }, 409) });
    renderPage(<Page />);
    await ready();
    await userEvent.click(box('netbird'));
    await userEvent.click(saveButton());
    const dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Save and restart' }));
    const result = q('[data-reach-result]')!;
    expect(await within(result).findByRole('alert')).toHaveTextContent('no wired VPN provider is live: wire one first');
    // The choice is kept.
    expect(box('netbird').checked).toBe(false);
    expect(box('builtin').checked).toBe(true);
    expect(mode().value).toBe('vpn');
  });

  it('what skips sign-in lists the bypass details', async () => {
    serve();
    renderPage(<Page />);
    await ready();
    const card = screen.getByRole('region', { name: 'What skips Portcullis sign-in here' });
    expect(card).toHaveTextContent("From the Hub's own router model; display only.");
    const d = card.querySelector<HTMLElement>('[data-bypass-details]')!;
    expect(d).toBeVisible();
    expect(within(d).getByRole('heading')).toHaveTextContent('Public paths: /s/… +1');
    expect(d).toHaveTextContent('Hostfamily.example.org');
    expect(d).toHaveTextContent('Paths/s/…, /apps/files_sharing/… (static files)');
    expect(d).toHaveTextContent('TLS tierdefault — a certificate if the browser has one');
    expect(d).toHaveTextContent('WhyPublic exceptions are on (Settings → Public exceptions)');
    // Display only: no toggle, no write.
    expect(within(card).queryByRole('button')).toBeNull();
  });

  it('nothing skips sign-in: says so', async () => {
    servePage({ routes: { 'GET /api/vpn': () => json(vpnView()) } });
    renderPage(<AccessTab inst={{ ...familyInstance, bypass: [] }} />);
    await ready();
    const card = screen.getByRole('region', { name: 'What skips Portcullis sign-in here' });
    expect(card).toHaveTextContent('Nothing skips Portcullis sign-in here.');
  });

  it('the VPN view refused: says why', async () => {
    servePage({ routes: { 'GET /api/vpn': () => json({ error: 'administrators only' }, 403) } });
    renderPage(<Page />);
    const box = await waitFor(() => {
      const b = q('[data-reach-box]')!;
      expect(b).toHaveTextContent('administrators only');
      return b;
    });
    expect(box.querySelector('[data-reach-mode]')).toBeNull();
  });

  it('changing the mode makes leaving ask', async () => {
    serve();
    renderPage(<Page />);
    await ready();
    await userEvent.selectOptions(mode(), 'internet');
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Leave Nextcloud · Family?' })).toBeTruthy();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(mode().value).toBe('internet');

    // Back to the saved reach: leaving no longer asks.
    await userEvent.selectOptions(mode(), 'vpn');
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});
