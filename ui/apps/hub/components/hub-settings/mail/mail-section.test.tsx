/**
 * Plan 7d Task 7: the Mail section in the old root #mail-settings-root
 * (TestSettingsMailPanel's panel, the old mail.js render()): the sr-only
 * heading, the jump links, the five cards in order and the status line;
 * the kube state with only the server card and the closed state with the
 * forms kept; a failed settings read with Try again, and a failed status
 * read that leaves the provider row out but never the forms.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { MailSettingsGetView, MailSettingsView, MailStatusView } from '@portcullis/api';
import { MailSection } from '../sections/mail';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { MAIL_JUMPS } from './mail-section';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { mailPanelView, mailProvider, mailStatus } from '../../../test/fixtures/mail-settings';
import { json, makeSession, type Route } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const CARD_IDS = ['mail-server', 'mail-domains', 'mail-settings', 'mail-sensitive', 'mail-former'];

const getView = (v: MailSettingsView): MailSettingsGetView => ({ ...v, fresh_auth: null }) as MailSettingsGetView;

function serve(settings: Route, status: Route) {
  return servePage({
    session: makeSession(),
    routes: {
      'GET /api/nav-counts': () => json({}),
      'GET /api/mail/settings': settings,
      'GET /api/mail/status': status,
    },
  });
}

/** The section, once the session is in (renderPage's SessionProvider). */
async function mount() {
  const out = renderPage(
    <SectionStatusProvider>
      <SectionStatusLine />
      <MailSection query={new URLSearchParams()} />
    </SectionStatusProvider>
  );
  await waitFor(() => expect(out.container.querySelector('#mail-settings-root')).not.toBeNull());
  const root = out.container.querySelector<HTMLElement>('#mail-settings-root')!;
  return { ...out, root };
}

const statusText = (c: HTMLElement) => c.querySelector('[data-settings-status]')!.textContent;
const cardIds = (root: HTMLElement) => [...root.querySelectorAll('section[id]')].map((s) => s.id);

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('<MailSection>', () => {
  it('renders in #mail-settings-root with the cards in order and the status line', async () => {
    const v = mailPanelView();
    const st: MailStatusView = mailStatus(mailProvider({ mode: 'automatic' }));
    serve(
      () => json(getView(v)),
      () => json(st)
    );
    const { container, root } = await mount();
    expect([...container.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(['mail-settings-root']);
    expect(within(root).getByRole('heading', { level: 2, name: 'Mail' })).toBeTruthy();
    await within(root).findByRole('region', { name: 'Former accounts' });
    // The jump links, then the five cards in that order.
    const nav = within(root).getByRole('navigation', { name: 'On this page' });
    expect(
      within(nav)
        .getAllByRole('link')
        .map((a) => [a.textContent, a.getAttribute('href')])
    ).toEqual([
      ['Mail server', '#mail-server'],
      ['Domains', '#mail-domains'],
      ['Spam, limits, sizes', '#mail-settings'],
      ['Relay and keys', '#mail-sensitive'],
      ['Former accounts', '#mail-former'],
    ]);
    expect(MAIL_JUMPS.map((j) => j.id)).toEqual(CARD_IDS);
    expect(cardIds(root)).toEqual(CARD_IDS);
    expect(
      nav.compareDocumentPosition(root.querySelector('#mail-server')!) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    // The wired server card with the provider's row; the forms with the view.
    expect(root.querySelector('[data-mail-state]')).toHaveAttribute('data-mail-state', 'wired');
    expect(root.querySelector('[data-mail-label]')!.textContent).toBe('<img src=x onerror=alert(1)>');
    expect(root.querySelector('[data-mail-settings]')).not.toBeNull();
    expect(root.querySelector('[data-mail-domain="team-b.example.net"]')).not.toBeNull();
    expect(root.querySelector('[data-mail-sensitive]')).not.toBeNull();
    expect(root.querySelectorAll('img, script')).toHaveLength(0);
    // The status line: mailStatusLine(v, status), the hostile label as text.
    await waitFor(() =>
      expect(statusText(container)).toBe(
        '<img src=x onerror=alert(1)> <b>1</b> is the mail server · mail on for 1 of 2 domains'
      )
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('kube renders only the server card; closed keeps the forms', async () => {
    // kube: the note in the server card, no other card, no form.
    serve(
      () => json(getView(mailPanelView({ kubernetes: true }))),
      () => json(mailStatus(null))
    );
    let m = await mount();
    await waitFor(() => expect(m.root.querySelector('[data-mail-kube]')).not.toBeNull());
    expect(m.root).toHaveTextContent("Mail isn't available on Kubernetes yet");
    expect(cardIds(m.root)).toEqual(['mail-server']);
    expect(m.root.querySelector('[data-mail-settings]')).toBeNull();
    expect(m.root.querySelector('form, input, select, textarea')).toBeNull();
    expect(within(m.root).queryByRole('navigation', { name: 'On this page' })).toBeNull();
    await waitFor(() => expect(statusText(m.container)).toBe("Mail isn't available on Kubernetes yet"));
    expect((await axe(m.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // closed: the server card's off state and the other four cards.
    serve(
      () => json(getView(mailPanelView({ mail: 'off' }))),
      () => json(mailStatus(null, { mail: 'off' }))
    );
    m = await mount();
    await within(m.root).findByRole('region', { name: 'Former accounts' });
    expect(m.root.querySelector('[data-mail-state]')).toHaveAttribute('data-mail-state', 'closed');
    expect(
      within(m.root.querySelector<HTMLElement>('[data-mail-off]')!).getByRole('heading', { name: 'Mail is off' })
    ).toBeTruthy();
    expect(cardIds(m.root)).toEqual(CARD_IDS);
    expect(m.root.querySelector('[data-mail-settings]')).not.toBeNull();
    expect(within(m.root).getByRole('navigation', { name: 'On this page' })).toBeTruthy();
    await waitFor(() => expect(statusText(m.container)).toBe('Mail is off'));
  });

  it('a settings read error shows Try again', async () => {
    let fail = true;
    const sent = serve(
      () => (fail ? json({ error: 'boom' }, 500) : json(getView(mailPanelView()))),
      () => json(mailStatus(null))
    );
    const { container, root } = await mount();
    const alert = await within(root).findByRole('alert');
    expect(alert.textContent).toBe("Mail settings couldn't be loaded: 500 boom.Try again");
    expect(root.querySelector('section[id]')).toBeNull();
    expect(statusText(container)).toBe('Loading…');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await within(root).findByRole('region', { name: 'Former accounts' });
    expect(within(root).queryByRole('alert')).toBeNull();
    expect(cardIds(root)).toEqual(CARD_IDS);
    expect(sent.filter((s) => s.path === '/api/mail/settings')).toHaveLength(2);
    expect(sent.filter((s) => s.method !== 'GET')).toEqual([]);
    await waitFor(() => expect(statusText(container)).toBe('No mail server is wired'));
  });

  it('a failed status read leaves the provider row out, never the forms', async () => {
    serve(
      () => json(getView(mailPanelView())),
      () => json({ error: 'provider down' }, 502)
    );
    const { container, root } = await mount();
    await within(root).findByRole('region', { name: 'Former accounts' });
    expect(cardIds(root)).toEqual(CARD_IDS);
    expect(root.querySelector('[data-mail-state]')).toHaveAttribute('data-mail-state', 'none');
    expect(root.querySelector('[data-mail-label]')).toBeNull();
    expect(root.querySelector('[data-mail-settings]')).not.toBeNull();
    expect(root.querySelector('[data-mail-sensitive]')).not.toBeNull();
    expect(within(root).queryByRole('alert')).toBeNull();
    expect(screen.getByText('No former accounts.')).toBeTruthy();
    await waitFor(() => expect(statusText(container)).toBe('No mail server is wired'));
  });
});
