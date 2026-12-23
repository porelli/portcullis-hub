import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { InstanceHeader } from './instance-header';
import { AXE_RULES, recordFor, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, familyInstance } from '../../test/fixtures/instance';
import { fixtureInstance } from '../../test/fixtures/apps';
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

const q = (sel: string) => document.querySelector<HTMLElement>(sel);
const find = (sel: string) =>
  waitFor(() => {
    const el = q(sel);
    if (!el) throw new Error('no ' + sel);
    return el;
  });
// next/link drops the trailing slash outside the export (trailingSlash is the build's).
const href = (el: Element) => el.getAttribute('href')!.replace(/\/(\?|$)/, '$1');

describe('<InstanceHeader>', () => {
  it('header: name h1, mono id, host link, status, actions', async () => {
    servePage();
    const { container } = renderPage(<InstanceHeader inst={familyInstance} />);
    const head = await find('[data-page-head]');
    expect(head).toBeTruthy();

    // The crumbs: Apps / Nextcloud (the Apps list filtered to it).
    const crumbs = within(head).getByRole('navigation', { name: 'Breadcrumb' });
    await waitFor(() => expect(crumbs).toHaveTextContent('Apps / Nextcloud'));
    const apps = within(crumbs).getByRole('link', { name: 'Apps' });
    expect(apps).toHaveAttribute('data-goto-tab', 'apps');
    expect(href(apps)).toBe('/apps');
    expect(href(within(crumbs).getByRole('link', { name: 'Nextcloud' }))).toBe('/apps?filter=nextcloud');

    // Plan 2 Task 10b: the h1 is the name (cut, with a title), the mono id under it.
    const h1 = within(head).getByRole('heading', { level: 1, name: 'Nextcloud · Family' });
    expect(h1).toHaveAttribute('title', 'Nextcloud · Family');
    expect(h1.className).toContain('truncate');
    expect(within(head).getByText(FAMILY, { selector: '.font-mono' })).toBeTruthy();

    // The main address (the first router's), opening in a new tab.
    const host = within(head).getByRole('link', { name: 'family.example.org ↗' });
    expect(host).toHaveAttribute('href', 'https://family.example.org');
    expect(host).toHaveAttribute('target', '_blank');

    // The status badge in words.
    expect(within(head).getByText('running · 4 of 5')).toBeTruthy();

    // The actions: Open app, Disable (InstanceActions), ⋯.
    const open = within(head).getByRole('link', { name: 'Open app' });
    expect(open).toHaveAttribute('href', 'https://family.example.org');
    expect(open).toHaveAttribute('target', '_blank');
    expect(within(head).getByRole('button', { name: 'Disable' })).toHaveAttribute('data-inst-toggle', FAMILY);
    expect(within(head).getByRole('button', { name: 'More actions for Nextcloud · Family' })).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('bypass buttons sit by the status and open their details; no web host means no Open app', async () => {
    servePage();
    renderPage(<InstanceHeader inst={fixtureInstance('samba')} />);
    const head = await find('[data-page-head]');
    const b = within(head).getByRole('button', { name: 'Open on the VPN: whole host' });
    expect(b).toHaveAttribute('data-bypass-toggle', 'page-samba-0');
    expect(q('[data-bypass-details="page-samba-0"]')).not.toBeVisible();
    await userEvent.click(b);
    expect(q('[data-bypass-details="page-samba-0"]')).toBeVisible();
    expect(within(head).queryByRole('link', { name: 'Open app' })).toBeNull();
    await userEvent.click(b); // the open set is shared: close it again
  });

  it('a running operation words the status badge with its step', async () => {
    servePage({ lastop: { [FAMILY]: { ...recordFor(FAMILY, 'op-r', 'restart'), running: true } } });
    renderPage(<InstanceHeader inst={familyInstance} />);
    await waitFor(() => expect(q('[data-page-head]')).toHaveTextContent('Restarting · step 1 of 1'));
  });

  it('⋯ menu items, Delete opens the delete launcher', async () => {
    const sent = servePage({
      routes: {
        [`POST /api/instances/${FAMILY}/backups`]: () =>
          json({ op_id: 'op-bk', op: 'backup', instance: FAMILY, poll: '' }, 202),
        [`GET /api/instances/${FAMILY}/op`]: () => json(recordFor(FAMILY, 'op-bk', 'backup')),
      },
    });
    const del = { open: vi.fn() };
    renderPage(<InstanceHeader inst={familyInstance} />, { del });
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Nextcloud · Family' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitem').map((m) => m.textContent)).toEqual([
      'Back up now',
      'Logs',
      'Expert',
      'Delete instance…',
    ]);
    expect(href(within(menu).getByRole('menuitem', { name: 'Logs' }))).toBe(`/apps/instance?id=${FAMILY}&tab=logs`);
    expect(href(within(menu).getByRole('menuitem', { name: 'Expert' }))).toBe(`/apps/instance?id=${FAMILY}&tab=expert`);
    expect(within(menu).getByRole('menuitem', { name: 'Delete instance…' }).className).toContain('text-danger-text');
    await userEvent.click(within(menu).getByRole('menuitem', { name: 'Delete instance…' }));
    expect(del.open).toHaveBeenCalledWith(FAMILY);

    // Back up now posts, then opens the progress sheet on its op.
    await userEvent.click(await screen.findByRole('button', { name: 'More actions for Nextcloud · Family' }));
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Back up now' }));
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'POST')).toEqual([
        expect.objectContaining({ path: `/api/instances/${FAMILY}/backups` }),
      ])
    );
    await waitFor(() =>
      expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=op-bk'))).toBe(true)
    );
  });
});
