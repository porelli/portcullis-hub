import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CatalogEntry, DomainView, InstanceView } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AddressesCard } from './addresses-card';
import { useInstances } from '../../../lib/apps/queries';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { renderPage, servePage, type PageServe } from '../../../test/instance-render';
import { FAMILY, familyInstance, pageCatalogList, pageInstances } from '../../../test/fixtures/instance';
import { IMPERSONATING, json, makeSession } from '../../../../../packages/ui/test/session-fixture';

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

const HOSTS = `/api/instances/${FAMILY}/hosts`;
const q = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel);

const domain = (name: string, state = 'ready'): DomainView => ({
  name,
  provider: 'porkbun',
  records_ok: state === 'ready',
  cert_not_after: null,
  last_error: '',
  state,
  caa_ok: true,
  dnssec: '',
});
const DOMAINS = [domain('family.example.net'), domain('later.example.net', 'pending')];

/** The catalog with nextcloud's own hostname fixed (hosts.immutable). */
const fixedCatalog: CatalogEntry[] = pageCatalogList.map((t) =>
  t.id === 'nextcloud' ? { ...t, manifest: { ...t.manifest, hosts: { immutable: ['nextcloud'] } } } : t
);

interface Serve {
  catalog?: CatalogEntry[];
  instances?: InstanceView[] | ((n: number) => InstanceView[]);
  routes?: PageServe['routes'];
  session?: ReturnType<typeof makeSession>;
}
function serve(o: Serve = {}) {
  return servePage({
    session: o.session ?? makeSession({ domain: 'example.org' }),
    instances: o.instances,
    routes: {
      'GET /api/templates': () => json(o.catalog ?? fixedCatalog),
      'GET /api/domains': () => json(DOMAINS),
      ...o.routes,
    },
  });
}

/** The card as the page shows it: the instance read from the list. */
function Page({ id = FAMILY }: { id?: string }) {
  const { data } = useInstances();
  const inst = (data || []).find((i) => i.id === id);
  return (
    <>
      {/* The click handler stands in for next/link's own (jsdom can't navigate). */}
      <a href="/backups/" onClick={(e) => e.preventDefault()}>
        Backups
      </a>
      {inst ? <AddressesCard inst={inst} /> : null}
    </>
  );
}

async function ready() {
  const office = await screen.findByLabelText<HTMLInputElement>('office');
  await waitFor(() => expect(q<HTMLSelectElement>('#inst-move-domain')!.options.length).toBe(3));
  return { office, fixed: screen.getByLabelText<HTMLInputElement>(/^nextcloud/) };
}
const saveButton = () => screen.getByRole('button', { name: 'Save hostnames' });

describe('<AddressesCard>', () => {
  it('the live links, the rows, the move domain row and the warning as drawn', async () => {
    serve();
    const { container } = renderPage(<Page />);
    const card = await screen.findByRole('region', { name: 'Addresses' });
    await ready();
    const links = within(card).getAllByRole('link');
    expect(links.map((a) => [a.textContent, a.getAttribute('href'), a.getAttribute('target')])).toEqual([
      ['family.example.org ↗', 'https://family.example.org', '_blank'],
      ['family-office.example.org ↗', 'https://family-office.example.org', '_blank'],
    ]);
    expect(card.querySelector('#inst-hosts-editor')).toBeTruthy();
    expect(screen.getByLabelText('Move to domain')).toBe(q('#inst-move-domain'));
    expect([...q<HTMLSelectElement>('#inst-move-domain')!.options].map((o) => [o.text, o.disabled])).toEqual([
      ['example.org (main)', false],
      ['family.example.net', false],
      ['later.example.net — not ready (pending)', true],
    ]);
    expect(card).toHaveTextContent(
      'Saving applies at once: Keycloak redirect URIs, policies and share links move to the new hostnames and the instance restarts. The old hostnames stop working (no redirects).'
    );
    expect(q('#inst-hosts-result')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('each live link is a touch target (wrapped on the phone)', async () => {
    serve();
    renderPage(<Page />);
    const card = await screen.findByRole('region', { name: 'Addresses' });
    await ready();
    const links = within(card).getAllByRole('link');
    expect(links).toHaveLength(2);
    for (const a of links) {
      expect(a.style.minHeight).toBe('var(--pc-touch)');
      expect(a).toHaveClass('inline-flex', 'items-center');
    }
  });

  it('Fill hostnames uses the chosen domain and keeps fixed rows', async () => {
    const sent = serve();
    renderPage(<Page />);
    const { office, fixed } = await ready();
    await userEvent.selectOptions(q<HTMLSelectElement>('#inst-move-domain')!, 'family.example.net');
    const fill = screen.getByRole('button', { name: 'Fill hostnames' });
    expect(fill).toHaveAttribute('data-inst-fill', '1');
    await userEvent.click(fill);
    expect(office.value).toBe('office-family.family.example.net');
    expect(fixed.value).toBe('family.example.org');
    expect(fixed).toHaveAttribute('readonly');
    expect(fixed).toHaveAttribute('data-immutable', '1');
    // Filling is local: nothing is written until Save.
    expect(sent.some((s) => s.method !== 'GET')).toBe(false);
    expect(saveButton()).toBeEnabled();

    // Back on the main domain.
    await userEvent.selectOptions(q<HTMLSelectElement>('#inst-move-domain')!, 'example.org');
    await userEvent.click(fill);
    expect(office.value).toBe('office-family.example.org');
  });

  it('No changes until edited', async () => {
    serve();
    renderPage(<Page />);
    const { office } = await ready();
    const save = saveButton();
    expect(save).toHaveAttribute('data-inst-save-hosts', '1');
    expect(save).toBeDisabled();
    expect(save).toHaveAccessibleDescription('No changes.');
    await userEvent.type(office, 'x');
    expect(save).toBeEnabled();
    expect(screen.queryByText('No changes.')).toBeNull();
    // Typed back to the saved hostname: unchanged again.
    await userEvent.type(office, '{Backspace}');
    expect(save).toBeDisabled();
    expect(screen.getByText('No changes.')).toBeTruthy();
  });

  it('save puts hosts and says they are applied', async () => {
    let saved = false;
    const moved = { ...familyInstance, hosts: { ...familyInstance.hosts, office: 'work.example.org' } };
    const sent = serve({
      instances: () => pageInstances.map((i) => (saved && i.id === FAMILY ? moved : i)),
      routes: {
        [`PUT ${HOSTS}`]: () => {
          saved = true;
          return json(moved);
        },
      },
    });
    renderPage(<Page />);
    const { office } = await ready();
    const reads = () => sent.filter((s) => s.method === 'GET' && s.path === '/api/instances').length;
    const before = reads();
    await userEvent.clear(office);
    await userEvent.type(office, ' Work.Example.org ');
    await userEvent.click(saveButton());

    const ok = await within(q('#inst-hosts-result')!).findByText('Hostnames saved and applied.');
    expect(ok.closest('[role="status"]')).toBeTruthy();
    expect(sent.find((s) => s.method === 'PUT')).toEqual({
      method: 'PUT',
      path: HOSTS,
      query: '',
      body: { hosts: { nextcloud: 'family.example.org', office: 'work.example.org' } },
    });
    // The list is read again (never written by hand), and the card shows it.
    expect(reads()).toBeGreaterThan(before);
    expect(await screen.findByText('Hostnames of nextcloud-family saved')).toBeTruthy();
    expect(office.value).toBe('work.example.org');
    expect(screen.getByRole('link', { name: 'work.example.org ↗' })).toBeTruthy();
    expect(saveButton()).toBeDisabled();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('refusal shows in #inst-hosts-result and keeps the values', async () => {
    const sent = serve({
      routes: { [`PUT ${HOSTS}`]: () => json({ error: 'work.example.org is used by gitea' }, 409) },
    });
    renderPage(<Page />);
    const { office, fixed } = await ready();
    const result = q('#inst-hosts-result')!;
    expect(saveButton()).toHaveAttribute('data-inst-save-hosts', '1');
    // The result sits under the editor, before Save.
    expect(q('#inst-hosts-editor')!.compareDocumentPosition(result) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    // A hostname the Hub would refuse is said before anything is sent.
    await userEvent.clear(office);
    await userEvent.type(office, 'a.b.example.org');
    await userEvent.click(saveButton());
    expect(within(result).getByRole('alert')).toHaveTextContent(
      'office: a.b.example.org — only <label>.example.org; deeper names need an added domain'
    );
    expect(sent.some((s) => s.method === 'PUT')).toBe(false);
    expect(office).toHaveAttribute('aria-describedby', expect.stringContaining(within(result).getByRole('alert').id));

    // The Hub's refusal: under the editor, the typed values kept, the fixed row still read-only.
    await userEvent.clear(office);
    await userEvent.type(office, 'work.example.org');
    await userEvent.click(saveButton());
    expect(await within(result).findByRole('alert')).toHaveTextContent('work.example.org is used by gitea');
    expect(office.value).toBe('work.example.org');
    expect(fixed.value).toBe('family.example.org');
    expect(fixed).toHaveAttribute('readonly');
    expect(fixed).toHaveAttribute('data-immutable', '1');
    expect(saveButton()).toBeEnabled();
  });

  it('an edited host editor makes leaving ask', async () => {
    serve();
    renderPage(<Page />);
    const { office } = await ready();
    await userEvent.type(office, 'x');
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Leave Nextcloud · Family?' })).toBeTruthy();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(office.value).toBe('family-office.example.orgx');

    // Unchanged again: leaving no longer asks.
    await userEvent.type(office, '{Backspace}');
    await userEvent.click(screen.getByRole('link', { name: 'Backups' }));
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('impersonating: Fill hostnames and Save hostnames are read-only, with the reason', async () => {
    const sent = serve({ session: makeSession({ domain: 'example.org', impersonation: IMPERSONATING }) });
    renderPage(<Page />);
    const { office } = await ready();
    await userEvent.type(office, 'x');
    for (const name of ['Fill hostnames', 'Save hostnames']) {
      const b = screen.getByRole('button', { name });
      await waitFor(() => expect(b).toBeDisabled());
      expect(b.closest('[data-write-blocked]')).toHaveTextContent(READ_ONLY_REASON);
    }
    expect(sent.some((s) => s.method !== 'GET')).toBe(false);
  });

  it('vitest-axe passes', async () => {
    for (const wide of [false, true]) {
      stubWide(wide);
      serve({ routes: { [`PUT ${HOSTS}`]: () => json({ error: 'work.example.org is used by gitea' }, 409) } });
      const { container, unmount } = renderPage(<Page />);
      const { office } = await ready();
      expect((await axe(container, AXE_RULES)).violations).toEqual([]);
      // With a refusal shown, too.
      await userEvent.clear(office);
      await userEvent.type(office, 'work.example.org');
      await userEvent.click(saveButton());
      await within(q('#inst-hosts-result')!).findByRole('alert');
      expect((await axe(container, AXE_RULES)).violations).toEqual([]);
      unmount();
    }
  });

  it('a legacy template, a mail provider and an app with no web page say so', async () => {
    const legacy = fixedCatalog.map((t) => (t.id === 'nextcloud' ? { ...t, host_form: 'legacy' } : t));
    serve({ catalog: legacy });
    const { unmount } = renderPage(<Page />);
    expect(
      await screen.findByText('This template still uses ${PORTCULLIS_DOMAIN} rules: its hostnames are fixed.')
    ).toBeTruthy();
    expect(screen.getByLabelText<HTMLInputElement>(/^office/)).toHaveAttribute('readonly');
    expect(screen.queryByRole('button', { name: 'Save hostnames' })).toBeNull();
    unmount();

    serve();
    const mail = renderPage(<Page id="stalwart" />);
    const managed = await waitFor(() => {
      const m = q('[data-managed-by-portcullis]');
      if (!m) throw new Error('no note');
      return m;
    });
    expect(managed).toHaveTextContent(
      "Managed by Portcullis: mail is managed in Settings → Mail and on the Mail tab. A full administrator can open the mail server's own admin screen read-only from there."
    );
    expect(within(managed).getByRole('link', { name: 'Mail tab' }).getAttribute('href')).toMatch(
      /^\/apps\/instance\/?\?id=stalwart&tab=mail$/
    );
    mail.unmount();

    serve();
    renderPage(<Page id="gitea" />);
    expect(
      await screen.findByText('No web page: this app serves no hostnames (people use it with its own client).')
    ).toBeTruthy();
  });
});
