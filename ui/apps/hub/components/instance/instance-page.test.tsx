import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { redirectLegacyHash } from '@portcullis/routes';
import { InstancePage } from './instance-page';
import { useLeaveGuard } from './leave-guard';
import { TAB_KEYS } from '../../lib/instance/tabs';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY, pageInstances } from '../../test/fixtures/instance';
import { emptyPreview, familyPanel, familySignIn } from '../../test/fixtures/settings';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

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

/** The id and tab of the URL a legacy hash lands on. */
const landing = (hash: string) => {
  const to = redirectLegacyHash({ hash, search: '' }, { app: 'hub' });
  if (!to) throw new Error('no landing for ' + hash);
  const u = new URL(to, 'http://hub.test');
  return { path: u.pathname, id: u.searchParams.get('id')!, tab: u.searchParams.get('tab'), search: u.search };
};

describe('<InstancePage>', () => {
  it('?tab=delete opens the delete launcher over Overview', async () => {
    stubWide(true);
    servePage();
    const del = { open: vi.fn() };
    const { container } = renderPage(<InstancePage id={FAMILY} tab="delete" />, { del });
    await find('[data-ipane="overview"]');
    await waitFor(() => expect(del.open).toHaveBeenCalledWith(FAMILY));
    expect(del.open).toHaveBeenCalledTimes(1);
    expect(q('[data-ptab="overview"]')).toHaveAttribute('aria-current', 'page');
    // delete is no tab, and no unknown-tab note.
    expect(q('[data-ptab="delete"]')).toBeNull();
    expect(q('[data-tab-note]')).toBeNull();
    // The page's order: header, flash, notices, tabs.
    const order = [
      ...container.querySelectorAll('[data-page-head], [data-inst-notices], [role="tablist"], [data-ipane]'),
    ].map((e) => e.getAttribute('role') || [...e.attributes].find((a) => a.name.startsWith('data-'))!.name);
    expect(order).toEqual(['data-page-head', 'data-inst-notices', 'tablist', 'tabpanel']);
    // The Overview's cards (h2) under the name (h1): heading-order holds.
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('?tab=delete opens per instance: a move from one id to another opens it again', async () => {
    stubWide(true);
    servePage();
    const del = { open: vi.fn() };
    let go: (id: string) => void = () => {};
    function Moving() {
      const [id, set] = React.useState(FAMILY);
      go = set;
      return <InstancePage id={id} tab="delete" />;
    }
    renderPage(<Moving />, { del });
    await waitFor(() => expect(del.open).toHaveBeenCalledWith(FAMILY));
    act(() => go('nextcloud'));
    await waitFor(() => expect(q('[data-page-head] h1')).toHaveTextContent('Nextcloud · Home'));
    await waitFor(() => expect(del.open).toHaveBeenCalledWith('nextcloud'));
    expect(del.open.mock.calls).toEqual([[FAMILY], ['nextcloud']]);
  });

  it('an unknown ?tab= shows Overview with an inline note', async () => {
    stubWide(true);
    servePage();
    renderPage(<InstancePage id={FAMILY} tab="bogus" />);
    await find('[data-ipane="overview"]');
    expect(q('[data-tab-note]')).toHaveTextContent('No tab bogus for this app: showing Overview');
  });

  it('the registry: Updates is Plan 2’s card, the others say which plan builds them', async () => {
    stubWide(true);
    servePage();
    // Overview is Task 4's cards.
    renderPage(<InstancePage id={FAMILY} tab="overview" />);
    const overview = await find('[data-ipane="overview"]');
    expect(overview.querySelector('[data-overview]')).toBeTruthy();
    expect(overview).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Groups is Task 7's tab.
    renderPage(<InstancePage id={FAMILY} tab="groups" />);
    const groups = await find('[data-ipane="groups"]');
    await waitFor(() => expect(groups.querySelector('[data-grp-card="users"]')).toBeTruthy());
    expect(groups).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Access is Task 8's tab.
    servePage({
      routes: {
        'GET /api/vpn': () =>
          json({ mode: 'admin', builtin: null, providers: [], reach: {}, failed_closed: [], public_enrol: false }),
      },
    });
    renderPage(<InstancePage id={FAMILY} tab="access" />);
    const access = await find('[data-ipane="access"]');
    await waitFor(() => expect(access.querySelector('[data-reach-section] [data-reach-mode]')).toBeTruthy());
    expect(access).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Logs is Task 9's tab.
    servePage({ routes: { [`GET /api/templates/logs/${FAMILY}`]: () => json({ lines: [], services: [] }) } });
    renderPage(<InstancePage id={FAMILY} tab="logs" />);
    const logs = await find('[data-ipane="logs"]');
    await waitFor(() => expect(logs.querySelector('[data-log-lines]')).toHaveTextContent('No log lines.'));
    expect(logs).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Settings is 3c Task 8's tab.
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/settings`]: () => json(familyPanel),
        [`GET /api/instances/${FAMILY}/signin`]: () => json(familySignIn),
        [`POST /api/instances/${FAMILY}/settings/preview`]: () => json(emptyPreview),
      },
    });
    renderPage(<InstancePage id={FAMILY} tab="settings" />);
    const settings = await find('[data-ipane="settings"]');
    await waitFor(() => expect(settings.querySelector('form[data-ps-form] [data-ps-bar]')).toBeTruthy());
    expect(settings).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Expert is 3c Task 9's tab.
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/env`]: () => json({ rows: [] }),
        [`GET /api/templates/compose/${FAMILY}`]: () =>
          json({
            compose: '',
            hub_override: '',
            user_override: '',
            enabled: false,
            rules: [],
            files: [],
            services: [],
          }),
      },
    });
    renderPage(<InstancePage id={FAMILY} tab="expert" />);
    const expert = await find('[data-ipane="expert"]');
    await waitFor(() => expect(expert.querySelector('[data-env-box]')).toBeTruthy());
    await waitFor(() => expect(expert.querySelector('[data-x-override]')).toBeTruthy());
    expect(expert).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Backups is 3e Task 3's tab.
    servePage();
    renderPage(<InstancePage id={FAMILY} tab="backups" />);
    const backups = await find('[data-ipane="backups"]');
    await waitFor(() => expect(backups.querySelector('[data-bk-row]')).toBeTruthy());
    expect(backups).not.toHaveTextContent('This tab is built in Plan');
    cleanup();
    // Every tab this fixture shows is built (3f's AI, VPN and Mail tabs
    // don't apply to it).
    const cases: [string, string][] = [];
    for (const [tab, title] of cases) {
      renderPage(<InstancePage id={FAMILY} tab={tab} />);
      const pane = await find(`[data-ipane="${tab}"]`);
      expect(pane).toHaveTextContent(title);
      cleanup();
    }
  });

  it('instance deleted while open shows the missing page', async () => {
    stubWide(true);
    const without = pageInstances.filter((i) => i.id !== FAMILY);
    servePage({ instances: (n) => (n === 0 ? pageInstances : without) });
    // A dirty tab elsewhere on the page (3c's Settings draft).
    function Draft() {
      useLeaveGuard('settings', true, 'Nextcloud · Family');
      return null;
    }
    const { client } = renderPage(
      <>
        <Draft />
        <InstancePage id={FAMILY} tab={null} />
      </>
    );
    expect(await screen.findByRole('heading', { level: 1, name: 'Nextcloud · Family' })).toBeTruthy();

    // The next ['instances'] poll lacks it: nothing throws.
    await client.refetchQueries({ queryKey: ['instances'] });
    const h = await screen.findByRole('heading', { level: 1, name: /There is no instance/ });
    expect(h).toHaveTextContent('There is no instance ' + FAMILY + '.');
    expect(q('[data-page-head]')).toBeNull();
    expect(q('[role="tablist"]')).toBeNull();

    // Back to Apps leaves without the leave dialog: the draft was forgotten.
    let followed = false;
    const stop = (e: MouseEvent) => {
      if (!e.defaultPrevented) followed = true;
      e.preventDefault(); // jsdom can't navigate
    };
    window.addEventListener('click', stop);
    try {
      await userEvent.click(screen.getByRole('link', { name: 'Back to Apps' }));
    } finally {
      window.removeEventListener('click', stop);
    }
    expect(followed).toBe(true);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('old hashes #apps/nextcloud and #apps/nextcloud/logs land on the page and tab', async () => {
    stubWide(true);
    // The route /^apps\/([a-z0-9-]+)(?:\/([a-z]+)(?:\/([A-Za-z0-9_.-]+))?)?$/ in legacy.json.
    expect(landing('#apps/nextcloud')).toMatchObject({ path: '/apps/instance/', id: 'nextcloud', tab: null });
    expect(landing('#apps/nextcloud/logs')).toMatchObject({ path: '/apps/instance/', id: 'nextcloud', tab: 'logs' });

    servePage();
    for (const hash of ['#apps/nextcloud', '#apps/nextcloud/logs']) {
      const { id, tab } = landing(hash);
      renderPage(<InstancePage id={id} tab={tab} />);
      const want = tab ?? 'overview';
      await find(`[data-ipane="${want}"]`);
      expect(q(`[data-ptab="${want}"]`)).toHaveAttribute('aria-current', 'page');
      expect(q('[data-tab-note]')).toBeNull();
      cleanup();
    }

    // #apps/<id>/delete: Overview with the delete dialog open.
    const { id, tab } = landing('#apps/nextcloud/delete');
    const del = { open: vi.fn() };
    renderPage(<InstancePage id={id} tab={tab} />, { del });
    await find('[data-ipane="overview"]');
    await waitFor(() => expect(del.open).toHaveBeenCalledWith('nextcloud'));
  });

  it('old hash #apps/<id>/settings/<field> lands on the Settings tab at the option', async () => {
    stubWide(true);
    Element.prototype.scrollIntoView = vi.fn();
    // The third segment of /^apps\/([a-z0-9-]+)(?:\/([a-z]+)(?:\/([A-Za-z0-9_.-]+))?)?$/ (web/index.html:1332),
    // the doctor's `\/settings\/[A-Za-z0-9_.-]{1,128}` links (web/doctor.js:209). One and two segments too.
    expect(landing('#apps/' + FAMILY)).toMatchObject({ id: FAMILY, tab: null });
    expect(landing('#apps/' + FAMILY + '/settings')).toMatchObject({
      id: FAMILY,
      tab: 'settings',
      search: '?id=' + FAMILY + '&tab=settings',
    });
    const to = redirectLegacyHash({ hash: '#apps/' + FAMILY + '/settings/max_upload', search: '' }, { app: 'hub' })!;
    const u = new URL(to, 'http://hub.test');
    expect(u.pathname).toBe('/apps/instance/');
    expect([u.searchParams.get('id'), u.searchParams.get('tab'), u.searchParams.get('opt')]).toEqual([
      FAMILY,
      'settings',
      'max_upload',
    ]);
    servePage({
      routes: {
        [`GET /api/instances/${FAMILY}/settings`]: () => json(familyPanel),
        [`GET /api/instances/${FAMILY}/signin`]: () => json(familySignIn),
        [`POST /api/instances/${FAMILY}/settings/preview`]: () => json(emptyPreview),
      },
    });
    renderPage(<InstancePage id={FAMILY} tab={u.searchParams.get('tab')} opt={u.searchParams.get('opt')} />);
    const box = await find('[data-ipane="settings"] [data-opt="max_upload"][data-opt-flash]');
    expect(box.scrollIntoView).toHaveBeenCalled();
    expect(q('[data-ptab="settings"]')).toHaveAttribute('aria-current', 'page');
    expect(q('[data-opt-note]')).toBeNull();
  });

  it("doctor links' tab names all exist", () => {
    // The doctor's link pattern (internal/doctor/links.go LinkHashPattern).
    const src = readFileSync(join(__dirname, '..', '..', '..', '..', '..', 'internal', 'doctor', 'links.go'), 'utf8');
    const m = /const LinkHashPattern = .*?apps\/\[a-z0-9\]\+\(\?:-\[a-z0-9\]\+\)\*\(\?:\/\(\?:([a-z|]+)\)/.exec(src);
    expect(m, 'LinkHashPattern in internal/doctor/links.go').toBeTruthy();
    const names = m![1]!.split('|');
    expect(names).toEqual([
      'overview',
      'settings',
      'groups',
      'filesharing',
      'logs',
      'usage',
      'backups',
      'ai',
      'vpn',
      'mail',
      'expert',
    ]);
    for (const n of names) {
      expect(TAB_KEYS).toContain(n);
      // And each lands on its tab.
      expect(landing('#apps/nextcloud/' + n)).toMatchObject({ id: 'nextcloud', tab: n });
    }
  });
});
