/**
 * Plan 7.0 Task 4: <SettingsPage> at /settings/ (the old #tab-settings,
 * web/index.html:1009–1110 and web/settingsnav.js): the header, the tabs,
 * only the shown section mounted (fresh on each visit), the frames with the
 * old mount roots, deep links reaching the section once, and the leave
 * guard on a tab switch (Review Focus 1). Old links to a section that isn't
 * one land on Sign-in, replaced (Review Focus 6).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ConfirmProvider } from '@portcullis/ui';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { AXE_RULES, stubWide } from '../../test/test-render';
import SettingsRoute from '../../app/settings/page';
import { SECTIONS, type SectionId } from '../../lib/hub-settings/sections';
import { LeaveGuardProvider, useLeaveGuard } from '../instance/leave-guard';
import { useSectionQuery } from './section-query';
import { useSectionStatus } from './section-status';
import { SECTION_COMPONENTS, type SectionComponents, type SectionProps } from './sections';
import { SettingsPage } from './settings-page';

vi.mock('next/navigation', () => ({
  // As Next does: history.replaceState updates useSearchParams.
  useSearchParams: () => new URLSearchParams(window.location.search),
  usePathname: () => '/settings',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  stubWide(true);
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/nav-counts': () => json({ backups: null, doctor: null, settings: null }),
  });
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const IDS = SECTIONS.map(([id]) => id);
const at = (url: string) => window.history.replaceState(null, '', url);
const here = () => window.location.pathname + window.location.search;
const tab = (id: string) => document.querySelector<HTMLButtonElement>(`#settings-tab-${id}`)!;
const frames = () => [...document.querySelectorAll('[data-settings-section]')].map((f) => f.getAttribute('data-settings-section'));

/** A registry of stubs counting their mounts and recording their query. */
function spyRegistry() {
  const mounts: Record<string, number> = {};
  const queries: Record<string, string[]> = {};
  const reg = {} as Record<SectionId, React.ComponentType<SectionProps>>;
  for (const id of IDS) {
    reg[id] = function Stub({ query }: SectionProps) {
      const q = useSectionQuery(id, query);
      React.useEffect(() => {
        mounts[id] = (mounts[id] ?? 0) + 1;
        (queries[id] ??= []).push(q.toString());
      }, [q]);
      return <p data-stub={id}>{id}</p>;
    };
  }
  return { reg: reg as SectionComponents, mounts, queries };
}

/** The Hub's providers the page leans on: the confirm and the leave guard (hub-shell's). */
const Shell = ({ children }: { children: React.ReactNode }) => (
  <ConfirmProvider>
    <LeaveGuardProvider>{children}</LeaveGuardProvider>
  </ConfirmProvider>
);

/** Renders inside the shell's providers, once the session has loaded. */
async function show(page: React.ReactElement) {
  const r = renderWithSession(<Shell>{page}</Shell>);
  await waitFor(() => {
    if (!document.querySelector('[role="tablist"]')) throw new Error('not rendered yet');
  });
  return r;
}

describe('<SettingsPage>', () => {
  it('only the shown section mounts, and each visit mounts it fresh', async () => {
    // A fresh module: no section shown yet in this page load.
    vi.resetModules();
    const { SettingsPage: Fresh } = await import('./settings-page');
    const sections = await import('../../lib/hub-settings/sections');
    expect(sections.lastSection()).toBeNull();

    // '' with none shown → Sign-in, and the URL is left alone.
    let s = spyRegistry();
    at('/settings/');
    let r = await show(<Fresh sections={s.reg} />);
    expect(frames()).toEqual(['signin']);
    expect(here()).toBe('/settings/');
    r.unmount();

    // updates, bogus → Sign-in, replaced with ?section=signin.
    for (const bad of ['updates', 'bogus']) {
      s = spyRegistry();
      at(`/settings/?section=${bad}`);
      const push = vi.spyOn(window.history, 'pushState');
      r = await show(<Fresh sections={s.reg} />);
      expect(frames()).toEqual(['signin']);
      await waitFor(() => expect(here()).toBe('/settings/?section=signin'));
      expect(push).not.toHaveBeenCalled();
      expect(s.mounts).toEqual({ signin: 1 });
      r.unmount();
    }

    // mail mounts mail only.
    s = spyRegistry();
    at('/settings/?section=mail');
    r = await show(<Fresh sections={s.reg} />);
    await waitFor(() => expect(s.mounts).toEqual({ mail: 1 }));
    expect(frames()).toEqual(['mail']);
    expect(document.querySelectorAll('[data-stub]').length).toBe(1);

    // Away and back: mail again mounts it again (its queries refetch).
    await userEvent.click(tab('storage'));
    await waitFor(() => expect(frames()).toEqual(['storage']));
    expect(document.querySelector('[data-stub="mail"]')).toBeNull();
    await userEvent.click(tab('mail'));
    await waitFor(() => expect(s.mounts).toEqual({ mail: 2, storage: 1 }));
    expect(frames()).toEqual(['mail']);
    // A click on the shown tab mounts nothing new.
    await userEvent.click(tab('mail'));
    expect(s.mounts).toEqual({ mail: 2, storage: 1 });
    r.unmount();

    // '' after mail → mail.
    s = spyRegistry();
    at('/settings/');
    r = await show(<Fresh sections={s.reg} />);
    expect(frames()).toEqual(['mail']);
    expect(here()).toBe('/settings/');
    r.unmount();
  });

  it('frames hold the old roots in order', async () => {
    const expected: Record<SectionId, string[]> = {
      signin: ['signin-root'],
      network: ['domains-root', 'localnets-root', 'vpn-settings-root'],
      storage: ['folders-root'],
      mail: ['mail-settings-root'],
      ai: ['ai-root'],
      servers: ['servers-root'],
      ssh: ['ssh-settings-root'],
      sources: [],
    };
    const plans: Record<SectionId, string> = {
      signin: '7a',
      network: '7b',
      storage: '7c',
      mail: '7d',
      ai: '7e',
      servers: '7f',
      ssh: '7g',
      sources: '7g',
    };
    for (const id of IDS) {
      at(`/settings/?section=${id}`);
      const { container, unmount } = renderWithSession(
        <Shell>
          <SettingsRoute />
        </Shell>
      );
      const root = await waitFor(() => {
        const el = container.querySelector('#tab-settings');
        if (!el?.querySelector('[data-settings-section]')) throw new Error('no frame');
        return el;
      });
      expect(within(root as HTMLElement).getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
      const frame = root.querySelector<HTMLElement>(`#settings-${id}`)!;
      expect(frame.tagName).toBe('SECTION');
      expect(frame.getAttribute('data-settings-section')).toBe(id);
      expect(frame.getAttribute('role')).toBe('tabpanel');
      expect(frame.getAttribute('aria-labelledby')).toBe(`settings-tab-${id}`);
      // The old roots, in the old order, inside their frame.
      expect([...frame.querySelectorAll('[id$="-root"]')].map((e) => e.id)).toEqual(expected[id]);
      if (id === 'sources') expect(frame.querySelector('[data-sources-root]')).toBeTruthy();
      expect(within(frame).getByRole('heading', { name: `Built in Plan ${plans[id]}` })).toBeTruthy();
      // Only that frame.
      expect(frames()).toEqual([id]);
      expect((await axe(container, AXE_RULES)).violations).toEqual([]);
      unmount();
    }
  });

  it('deep links reach the section once', async () => {
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');

    let s = spyRegistry();
    at('/settings/?section=network&add=example.org&provider=hetzner');
    let r = await show(<SettingsPage sections={s.reg} />);
    await waitFor(() => expect(s.queries.network).toEqual(['section=network&add=example.org&provider=hetzner']));
    await waitFor(() => expect(here()).toBe('/settings/?section=network'));
    expect(s.mounts).toEqual({ network: 1 });
    r.unmount();

    s = spyRegistry();
    at('/settings/?section=ai&provider=openai&field=api_key');
    r = await show(<SettingsPage sections={s.reg} />);
    await waitFor(() => expect(s.queries.ai).toEqual(['section=ai&provider=openai&field=api_key']));
    const q = new URLSearchParams(s.queries.ai![0]);
    expect([q.get('provider'), q.get('field')]).toEqual(['openai', 'api_key']);
    await waitFor(() => expect(here()).toBe('/settings/?section=ai'));
    // A pick later gives the next section only its own section.
    await userEvent.click(tab('network'));
    await waitFor(() => expect(s.queries.network).toEqual(['section=network']));
    r.unmount();

    s = spyRegistry();
    at('/settings/?section=bogus');
    r = await show(<SettingsPage sections={s.reg} />);
    expect(frames()).toEqual(['signin']);
    await waitFor(() => expect(here()).toBe('/settings/?section=signin'));
    r.unmount();

    s = spyRegistry();
    at('/settings/?section=ssh');
    r = await show(<SettingsPage sections={s.reg} />);
    expect(frames()).toEqual(['ssh']);
    expect(here()).toBe('/settings/?section=ssh');
    r.unmount();

    expect(push).not.toHaveBeenCalled();
    expect(replace).toHaveBeenCalled();
  });

  it('a dirty card guards the tab switch', async () => {
    function DirtySignIn() {
      useLeaveGuard('limits', true, 'Sign-in');
      return <p data-stub="signin">2 changes</p>;
    }
    const reg = { ...spyRegistry().reg, signin: DirtySignIn } as SectionComponents;
    at('/settings/?section=signin');
    await show(<SettingsPage sections={reg} />);
    expect(frames()).toEqual(['signin']);

    // A click on Network asks first, with Stay focused.
    await userEvent.click(tab('network'));
    let dlg = await waitFor(() => within(document.body).getByRole('dialog'));
    expect(within(dlg).getByRole('heading', { name: 'Leave Sign-in?' })).toBeTruthy();
    expect(within(dlg).getByText('Its unsaved changes are lost.')).toBeTruthy();
    await waitFor(() => expect(document.activeElement).toBe(within(dlg).getByRole('button', { name: 'Stay' })));

    // Stay keeps Sign-in, its draft and the URL.
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
    expect(frames()).toEqual(['signin']);
    expect(document.querySelector('[data-stub="signin"]')!.textContent).toBe('2 changes');
    expect(tab('signin').getAttribute('aria-selected')).toBe('true');
    expect(here()).toBe('/settings/?section=signin');

    // An arrow key on the tablist asks too; Stay puts the focus back.
    tab('signin').focus();
    fireEvent.keyDown(tab('signin'), { key: 'ArrowRight' });
    dlg = await waitFor(() => within(document.body).getByRole('dialog'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
    expect(frames()).toEqual(['signin']);
    expect(here()).toBe('/settings/?section=signin');
    await waitFor(() => expect(document.activeElement).toBe(tab('signin')));

    // Leave switches.
    await userEvent.click(tab('network'));
    dlg = await waitFor(() => within(document.body).getByRole('dialog'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(frames()).toEqual(['network']));
    expect(here()).toBe('/settings/?section=network');
    // Its source went with it: the next switch doesn't ask.
    await userEvent.click(tab('storage'));
    await waitFor(() => expect(frames()).toEqual(['storage']));
    expect(within(document.body).queryByRole('dialog')).toBeNull();
  });

  it("a Leave through the sidebar's /settings/ visits the section fresh: its draft is gone", async () => {
    // The sidebar's Settings link (next/link: a push to /settings/, the page
    // kept mounted and re-rendered with the new search).
    let mounts = 0;
    function DirtyNetwork() {
      const [n] = React.useState(() => ++mounts);
      useLeaveGuard('domains', true, 'Network');
      return <p data-stub="network">{`visit ${n}: 2 changes`}</p>;
    }
    const reg = { ...spyRegistry().reg, network: DirtyNetwork } as SectionComponents;
    function Harness() {
      const [, rerender] = React.useState(0);
      return (
        <>
          <a
            href="/settings/"
            onClick={(e) => {
              e.preventDefault();
              window.history.pushState(null, '', '/settings/');
              rerender((x) => x + 1);
            }}
          >
            Settings
          </a>
          <SettingsPage sections={reg} />
        </>
      );
    }
    at('/settings/?section=network');
    await show(<Harness />);
    const link = within(document.body).getByRole('link', { name: 'Settings' });
    const text = () => document.querySelector('[data-stub="network"]')!.textContent;
    expect(text()).toBe('visit 1: 2 changes');

    // Stay: nothing moves.
    await userEvent.click(link);
    let dlg = await waitFor(() => within(document.body).getByRole('dialog'));
    expect(within(dlg).getByRole('heading', { name: 'Leave Network?' })).toBeTruthy();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(within(document.body).queryByRole('dialog')).toBeNull());
    expect(here()).toBe('/settings/?section=network');
    expect(text()).toBe('visit 1: 2 changes');

    // Leave: /settings/ shows Network (the last one shown), mounted fresh.
    await userEvent.click(link);
    dlg = await waitFor(() => within(document.body).getByRole('dialog'));
    await userEvent.click(within(dlg).getByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(text()).toBe('visit 2: 2 changes'));
    expect(here()).toBe('/settings/');
    expect(frames()).toEqual(['network']);
    expect(tab('network').getAttribute('aria-selected')).toBe('true');
  });

  it('the header: Settings, then the section status line', async () => {
    const STATUS = 'SSH access is on · certificates last 8 h by default';
    function SSH() {
      useSectionStatus(STATUS);
      return <p data-stub="ssh">ssh</p>;
    }
    const reg = { ...SECTION_COMPONENTS, ssh: SSH } as SectionComponents;
    at('/settings/?section=signin');
    const { container } = await show(<SettingsPage sections={reg} />);
    const status = () => container.querySelector('[data-settings-status]')!.textContent;
    expect(within(container).getByRole('heading', { level: 1, name: 'Settings' })).toBeTruthy();
    expect(status()).toBe('Loading…');
    await userEvent.click(tab('ssh'));
    await waitFor(() => expect(status()).toBe(STATUS));
    await userEvent.click(tab('sources'));
    await waitFor(() => expect(status()).toBe('Loading…'));
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
