import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, within, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CatalogEntry } from '@portcullis/api';
import { MktCard } from './mkt-card';
import type { SetupLauncher } from '../apps/launchers';
import { AXE_RULES, renderApps, serveApps } from '../../test/test-render';
import { MAILCOW_REASON, mktCatalogList, mktRuntime } from '../../test/fixtures/marketplace';
import { IMPERSONATING, makeSession } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  usePathname: () => '/apps/marketplace/',
  useSearchParams: () => new URLSearchParams(''),
  useRouter: () => ({ replace: () => {}, push: () => {} }),
}));

const byId = (id: string): CatalogEntry => {
  const t = mktCatalogList.find((x) => x.id === id);
  if (!t) throw new Error('no fixture ' + id);
  return t;
};

beforeEach(() => {
  serveApps();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

async function renderCard(
  id: string,
  inUse: number,
  o: { onOpen?: (id: string) => void; setup?: SetupLauncher } = {}
) {
  const r = renderApps(<MktCard t={byId(id)} runtime={mktRuntime} inUse={inUse} onOpen={o.onOpen ?? (() => {})} />, {
    setup: o.setup,
  });
  await waitFor(() => {
    if (!r.container.querySelector('[data-mkt-card]')) throw new Error('no card yet');
  });
  return r;
}

/** next/link drops the trailing slash in jsdom; the export keeps it (trailingSlash). */
const href = (el: Element) => (el.getAttribute('href') || '').replace(/^\/apps(?=\?|$)/, '/apps/');

describe('<MktCard>', async () => {
  it('installed multi-instance card: in use, Show in Apps and Add instance, no Install', async () => {
    const setup = { open: vi.fn<SetupLauncher['open']>() };
    const onOpen = vi.fn();
    const { container } = await renderCard('nextcloud', 2, { setup, onOpen });
    const card = container.querySelector<HTMLElement>('[data-mkt-card="nextcloud"]')!;
    expect(card.getAttribute('data-id')).toBe('nextcloud');
    expect(within(card).getByText('Nextcloud')).toBeTruthy();
    expect(within(card).getByText('portcullis').getAttribute('data-source')).toBe('portcullis');
    for (const b of ['SSO', 'Group Access', 'Group Admin', 'oidc']) expect(within(card).getByText(b)).toBeTruthy();
    for (const g of ['files', 'calendar', 'office']) expect(within(card).getByText(g)).toBeTruthy();
    const foot = card.querySelector<HTMLElement>('[data-mkt-use="nextcloud"]')!;
    expect(within(foot).getByText('in use · 2 instances')).toBeTruthy();
    expect(foot.querySelector('[data-install]')).toBeNull();
    expect(foot.querySelector('[data-compat-badge]')).toBeNull();
    expect(href(foot.querySelector('[data-apps-filter="nextcloud"]')!)).toBe('/apps/?filter=nextcloud');
    await userEvent.click(foot.querySelector<HTMLElement>('[data-add-instance="nextcloud"]')!);
    expect(setup.open).toHaveBeenCalledWith('nextcloud', { another: true });
    await userEvent.click(foot.querySelector<HTMLElement>('[data-mkt-open="nextcloud"]')!);
    expect(onOpen).toHaveBeenCalledWith('nextcloud');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a single-instance card says 1 instance and has no Add instance', async () => {
    const { container } = await renderCard('paperless', 1);
    const foot = container.querySelector<HTMLElement>('[data-mkt-use="paperless"]')!;
    expect(within(foot).getByText('in use · 1 instance')).toBeTruthy();
    expect(foot.querySelector('[data-add-instance]')).toBeNull();
  });

  it('managed by Portcullis: the mail badge and the managed badge; installed shows no Install', async () => {
    const { container } = await renderCard('stalwart', 1);
    const card = container.querySelector<HTMLElement>('[data-mkt-card="stalwart"]')!;
    expect(card.querySelector('[data-mail-badge]')!.textContent).toBe('mail server');
    expect(card.querySelector('[data-managed-by-portcullis="stalwart"]')!.textContent).toBe('Managed by Portcullis');
    expect(card.querySelector('[data-install]')).toBeNull();
    expect(card.querySelector('[data-apps-filter="stalwart"]')).toBeTruthy();
  });

  it('no web page badge', async () => {
    const { container } = await renderCard('samba', 1);
    expect(container.querySelector('[data-no-web-page="samba"]')!.textContent).toBe('No web page');
  });

  it('refused: the red reason line, the compat badge, Install disabled and described by the reason', async () => {
    const { container } = await renderCard('mailcow', 0);
    const card = container.querySelector<HTMLElement>('[data-mkt-card="mailcow"]')!;
    expect(within(card).getByText('community').getAttribute('data-source')).toBe('community');
    expect(card.querySelector('[data-compat-badge="refused"]')!.textContent).toBe("can't run here");
    const why = card.querySelector<HTMLElement>('[data-mkt-why]')!;
    expect(why.textContent).toBe("Can't run under rootless Podman: " + MAILCOW_REASON);
    expect(why.className).toContain('text-danger-text');
    const install = card.querySelector<HTMLButtonElement>('[data-install="mailcow"]')!;
    expect(install.textContent).toBe('Install…');
    expect(install.disabled).toBe(true);
    expect(install.getAttribute('aria-describedby')).toBe(why.id);
  });

  it('limited: the warn badge and an enabled Install', async () => {
    const setup = { open: vi.fn<SetupLauncher['open']>() };
    const { container } = await renderCard('matrix-synapse', 0, { setup });
    expect(container.querySelector('[data-compat-badge="degraded"]')!.textContent).toBe('works, with limits');
    const install = container.querySelector<HTMLButtonElement>('[data-install="matrix-synapse"]')!;
    expect(install.disabled).toBe(false);
    await userEvent.click(install);
    expect(setup.open).toHaveBeenCalledWith('matrix-synapse');
  });

  it('impersonating: Install says read-only, Details still opens', async () => {
    serveApps({}, makeSession({ impersonation: IMPERSONATING }));
    const onOpen = vi.fn();
    const { container } = await renderCard('matrix-synapse', 0, { onOpen });
    await waitFor(() => expect(screen.getByText('Read-only while impersonating')).toBeTruthy());
    expect(container.querySelector<HTMLButtonElement>('[data-install="matrix-synapse"]')!.disabled).toBe(true);
    await userEvent.click(container.querySelector<HTMLElement>('[data-mkt-open="matrix-synapse"]')!);
    expect(onOpen).toHaveBeenCalledWith('matrix-synapse');
  });
});
