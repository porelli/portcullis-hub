/**
 * Plan 7.0 Task 4: <SettingsTabs> (the old data-settings-tab buttons,
 * web/index.html:1011–1018 and web/settingsnav.js): the eight tabs in the
 * old order with their ids and aria, the keyboard (TestSettingsKeyboardNode),
 * a pick replacing the URL, and the attention counts with their words.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { NavCounts, SettingsAttention } from '@portcullis/api';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { AXE_RULES } from '../../test/test-render';
import { SECTIONS, type SectionId } from '../../lib/hub-settings/sections';
import { SettingsTabs } from './settings-tabs';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const none = { count: 0, tone: '' as const, reasons: [] as string[], items: [] };

/** One attention item (the badge counts the items). */
const ITEM = (key: string) => ({ key, tone: 'warn' as const, title: key, action: 'a', href: '', link: '', at: null });

// The mockup's counts: Network 1 and Mail 1, both amber.
const MOCKUP: NavCounts = {
  backups: null,
  doctor: null,
  settings: {
    count: 2,
    tone: 'warn',
    tabs: {
      ...(Object.fromEntries(SECTIONS.map(([id]) => [id, none])) as unknown as SettingsAttention['tabs']),
      network: { count: 1, tone: 'warn', reasons: ['1 domain needs attention'], items: [ITEM('domain:team-b.example.org')] },
      mail: { count: 1, tone: 'warn', reasons: ['a void of the mail passwords is owed'], items: [ITEM('mail_void')] },
    },
  },
};

function serve(counts: NavCounts = { backups: null, doctor: null, settings: null }) {
  return mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/nav-counts': () => json(counts),
  });
}

/** The tabs with their selection held as the page holds it. */
function Harness({ start = 'signin' as SectionId, onPick }: { start?: SectionId; onPick?: (s: SectionId) => void }) {
  const [current, setCurrent] = React.useState<SectionId>(start);
  return (
    <>
      <SettingsTabs
        current={current}
        onPick={(s) => {
          onPick?.(s);
          setCurrent(s);
        }}
      />
      {/* The shown tab's panel, as the page draws it. */}
      <div role="tabpanel" id={`settings-${current}`} aria-labelledby={`settings-tab-${current}`} />
    </>
  );
}

/** Renders, once the session has loaded. */
async function show(ui: React.ReactElement) {
  const r = renderWithSession(ui);
  await waitFor(() => {
    if (!document.querySelector('[role="tablist"]')) throw new Error('not rendered yet');
  });
  return r;
}

const tab = (id: string) => document.querySelector<HTMLButtonElement>(`#settings-tab-${id}`)!;

describe('<SettingsTabs>', () => {
  it('eight tabs in order with ids and aria', async () => {
    serve();
    const { container } = await show(<Harness start="mail" />);
    const list = within(container).getByRole('tablist', { name: 'Settings sections' });
    const tabs = within(list).getAllByRole('tab');
    expect(tabs.map((t) => [t.id, t.getAttribute('data-settings-tab'), t.getAttribute('aria-controls'), t.textContent])).toEqual([
      ['settings-tab-signin', 'signin', 'settings-signin', 'Sign-in'],
      ['settings-tab-network', 'network', 'settings-network', 'Network'],
      ['settings-tab-storage', 'storage', 'settings-storage', 'Storage'],
      ['settings-tab-mail', 'mail', 'settings-mail', 'Mail'],
      ['settings-tab-ai', 'ai', 'settings-ai', 'AI'],
      ['settings-tab-servers', 'servers', 'settings-servers', 'Servers'],
      ['settings-tab-ssh', 'ssh', 'settings-ssh', 'SSH'],
      ['settings-tab-sources', 'sources', 'settings-sources', 'Template sources'],
    ]);
    for (const t of tabs) {
      expect(t.tagName).toBe('BUTTON');
      const on = t.id === 'settings-tab-mail';
      expect(t.getAttribute('aria-selected')).toBe(String(on));
      expect(t.tabIndex).toBe(on ? 0 : -1);
      // Each carries its icon, hidden from assistive tech.
      const icon = t.querySelector('svg');
      expect(icon?.getAttribute('aria-hidden')).toBe('true');
    }
    // Below md the strip scrolls sideways inside itself.
    expect(list.className).toMatch(/overflow-x-auto/);
    expect(list.className).toMatch(/snap-x/);
    await waitFor(() => expect(document.querySelector('[data-settings-count]')).toBeNull());
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('scrolls the current tab into view on mount', async () => {
    serve();
    const into = vi.fn();
    Element.prototype.scrollIntoView = into;
    await show(<Harness start="sources" />);
    expect(into).toHaveBeenCalled();
    expect(into.mock.contexts[0]).toBe(tab('sources'));
    delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
  });

  it('arrow keys wrap, Home and End jump, other keys pass', async () => {
    serve();
    const picks: SectionId[] = [];
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    await show(<Harness onPick={(s) => picks.push(s)} />);

    const key = (from: string, k: string) => {
      tab(from).focus();
      return fireEvent.keyDown(tab(from), { key: k });
    };
    const shown = () => document.querySelector('[role="tab"][aria-selected="true"]')!.getAttribute('data-settings-tab');

    // ArrowRight from signin → network.
    key('signin', 'ArrowRight');
    await waitFor(() => expect(shown()).toBe('network'));
    expect(document.activeElement).toBe(tab('network'));
    expect(tab('network').tabIndex).toBe(0);
    expect(tab('signin').tabIndex).toBe(-1);

    // ArrowLeft from signin → sources (wraps).
    await userEvent.click(tab('signin'));
    await waitFor(() => expect(shown()).toBe('signin'));
    key('signin', 'ArrowLeft');
    await waitFor(() => expect(shown()).toBe('sources'));
    expect(document.activeElement).toBe(tab('sources'));

    // ArrowRight from sources → signin (wraps).
    key('sources', 'ArrowRight');
    await waitFor(() => expect(shown()).toBe('signin'));

    // Home from ssh → signin.
    await userEvent.click(tab('ssh'));
    await waitFor(() => expect(shown()).toBe('ssh'));
    key('ssh', 'Home');
    await waitFor(() => expect(shown()).toBe('signin'));
    expect(document.activeElement).toBe(tab('signin'));

    // End from mail → sources.
    await userEvent.click(tab('mail'));
    await waitFor(() => expect(shown()).toBe('mail'));
    key('mail', 'End');
    await waitFor(() => expect(shown()).toBe('sources'));
    expect(document.activeElement).toBe(tab('sources'));

    // Any other key does nothing and isn't prevented.
    const before = picks.length;
    expect(key('sources', 'x')).toBe(true);
    expect(key('sources', 'Enter')).toBe(true);
    expect(picks.length).toBe(before);
    expect(shown()).toBe('sources');

    // A click on storage: /settings/?section=storage, replaced, never pushed.
    window.history.replaceState(null, '', '/settings/?section=sources&add=example.org');
    await userEvent.click(tab('storage'));
    await waitFor(() => expect(shown()).toBe('storage'));
    expect(window.location.pathname + window.location.search).toBe('/settings/?section=storage');
    expect(replace.mock.lastCall?.slice(1)).toEqual(['', '/settings/?section=storage']);
    expect(push).not.toHaveBeenCalled();
    expect(picks).toEqual(['network', 'signin', 'sources', 'signin', 'ssh', 'signin', 'mail', 'sources', 'storage']);
  });

  it('tab counts with words', async () => {
    serve(MOCKUP);
    const { container } = await show(<Harness />);
    const network = await waitFor(() => {
      const el = document.querySelector<HTMLElement>('[data-settings-count="network"]');
      if (!el) throw new Error('no network count');
      return el;
    });
    const mail = document.querySelector<HTMLElement>('[data-settings-count="mail"]')!;
    for (const [el, words, id] of [
      [network, '1 domain needs attention', 'network'],
      [mail, 'a void of the mail passwords is owed', 'mail'],
    ] as const) {
      expect(tab(id).contains(el)).toBe(true);
      expect(el.getAttribute('data-tone')).toBe('warn');
      expect(el.className).toMatch(/text-warn-text/);
      const count = el.querySelector('[aria-hidden="true"]')!;
      expect(count.textContent).toBe('1');
      expect(el.querySelector('.sr-only')!.textContent).toBe(words);
      // Never a title alone.
      expect(el.hasAttribute('title')).toBe(false);
    }
    // The tab's name: its label, then the words (the count digit is hidden).
    expect(within(container).getByRole('tab', { name: 'Network 1 domain needs attention' })).toBe(tab('network'));
    // No badge on the others, nothing reads "0".
    expect([...document.querySelectorAll('[data-settings-count]')].map((e) => e.getAttribute('data-settings-count'))).toEqual([
      'network',
      'mail',
    ]);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a red count is red, and a count without reasons still has words', async () => {
    serve({
      ...MOCKUP,
      settings: {
        ...MOCKUP.settings!,
        tabs: { ...MOCKUP.settings!.tabs, servers: { count: 2, tone: 'danger', reasons: [], items: [ITEM('server_offline:a'), ITEM('server_offline:b')] } },
      },
    });
    await show(<Harness />);
    const el = await waitFor(() => {
      const e = document.querySelector<HTMLElement>('[data-settings-count="servers"]');
      if (!e) throw new Error('no servers count');
      return e;
    });
    expect(el.getAttribute('data-tone')).toBe('danger');
    expect(el.className).toMatch(/text-danger-text/);
    expect(el.querySelector('.sr-only')!.textContent).toBe('2 need attention');
  });
});
