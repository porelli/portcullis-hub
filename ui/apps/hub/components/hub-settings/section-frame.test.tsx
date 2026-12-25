/**
 * Plan 7.0 Task 4: <SectionFrame> (the old <section data-settings-section>,
 * web/index.html:1021–1110) and useSectionQuery, the deep-link helper of
 * the registry contract: a section reads the page's parameters once, on
 * mount, then the URL is replaced with sectionHref(id).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, render as rtlRender } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { axe } from 'vitest-axe';
import { SESSION_QUERY_KEY, SessionProvider } from '@portcullis/ui';
import { AXE_RULES } from '../../test/test-render';
import { makeSession, newQueryClient } from '../../../../packages/ui/test/session-fixture';
import type { SectionId } from '../../lib/hub-settings/sections';
import { SectionFrame } from './section-frame';
import { useSectionQuery } from './section-query';
import { SECTION_COMPONENTS, type SectionComponents, type SectionProps } from './sections';

/**
 * The app's providers, as the sections read data: a fresh QueryClient per
 * render with the session already in it, so SessionProvider renders at
 * once. The sections' own reads never answer (fetch is stubbed below):
 * each stays in its loading state, quiet, and only its roots are checked.
 */
function Providers({ children }: { children: React.ReactNode }) {
  const [client] = React.useState(() => {
    const c = newQueryClient();
    c.setQueryData(SESSION_QUERY_KEY, makeSession());
    return c;
  });
  return (
    <QueryClientProvider client={client}>
      <SessionProvider>{children}</SessionProvider>
    </QueryClientProvider>
  );
}

const render = (ui: React.ReactElement) => rtlRender(ui, { wrapper: Providers });

beforeEach(() => {
  vi.stubGlobal(
    'fetch',
    vi.fn(() => new Promise<Response>(() => {}))
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const seen: string[] = [];

function Stub({ query }: SectionProps) {
  const q = useSectionQuery('network', query);
  seen.push(q.toString());
  return <p data-stub="">{q.get('add')}</p>;
}

const stubs = { ...SECTION_COMPONENTS, network: Stub } as SectionComponents;

describe('<SectionFrame>', () => {
  it('a tabpanel labelled by its tab, holding the registry entry', async () => {
    const { container } = render(
      <>
        <div role="tablist" aria-label="Settings sections">
          <button type="button" role="tab" id="settings-tab-mail" aria-selected="true" aria-controls="settings-mail">
            Mail
          </button>
        </div>
        <SectionFrame id="mail" query={new URLSearchParams('section=mail')} />
      </>
    );
    const f = container.querySelector('section')!;
    expect(f.id).toBe('settings-mail');
    expect(f.getAttribute('data-settings-section')).toBe('mail');
    expect(f.getAttribute('role')).toBe('tabpanel');
    expect(f.getAttribute('aria-labelledby')).toBe('settings-tab-mail');
    // The registry's mail entry, mounted inside (its own content is 7d's to test).
    expect(f.querySelector('#mail-settings-root')).not.toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('the registry: one named export per section file, each with its old roots', async () => {
    // Only the wiring and the roots: what a section draws is its own test's
    // (sections/<id>.test.tsx), so a sub-plan never edits this file.
    const files = {
      signin: ['./sections/signin', 'SigninSection', ['signin-root']],
      network: ['./sections/network', 'NetworkSection', ['domains-root', 'localnets-root', 'vpn-settings-root']],
      storage: ['./sections/storage', 'StorageSection', ['folders-root']],
      mail: ['./sections/mail', 'MailSection', ['mail-settings-root']],
      ai: ['./sections/ai', 'AiSection', ['ai-root']],
      servers: ['./sections/servers', 'ServersSection', ['servers-root']],
      ssh: ['./sections/ssh', 'SshSection', ['ssh-settings-root']],
      sources: ['./sections/sources', 'SourcesSection', []],
    } as const;
    expect(Object.keys(SECTION_COMPONENTS).sort()).toEqual(Object.keys(files).sort());
    for (const [id, [path, name, roots]] of Object.entries(files)) {
      const mod = (await import(/* @vite-ignore */ path)) as Record<string, unknown>;
      expect(SECTION_COMPONENTS[id as SectionId]).toBe(mod[name]);
      const { container, unmount } = render(<SectionFrame id={id as SectionId} query={new URLSearchParams()} />);
      expect([...container.querySelectorAll('section [id$="-root"]')].map((el) => el.id)).toEqual([...roots]);
      if (id === 'sources') expect(container.querySelectorAll('section [data-sources-root]')).toHaveLength(1);
      unmount();
    }
  });

  it('useSectionQuery reads the parameters once, then replaces the URL', () => {
    seen.length = 0;
    window.history.replaceState(null, '', '/settings/?section=network&add=example.org&provider=hetzner');
    const replace = vi.spyOn(window.history, 'replaceState');
    const push = vi.spyOn(window.history, 'pushState');
    const { rerender } = render(
      <SectionFrame id={'network' as SectionId} query={new URLSearchParams(window.location.search)} components={stubs} />
    );
    expect(document.querySelector('[data-stub]')!.textContent).toBe('example.org');
    expect(window.location.pathname + window.location.search).toBe('/settings/?section=network');
    expect(replace).toHaveBeenCalledTimes(1);
    expect(push).not.toHaveBeenCalled();
    // A later render with other parameters keeps the first ones.
    rerender(<SectionFrame id="network" query={new URLSearchParams('section=network')} components={stubs} />);
    expect(document.querySelector('[data-stub]')!.textContent).toBe('example.org');
    expect(replace).toHaveBeenCalledTimes(1);
    expect(new Set(seen)).toEqual(new Set(['section=network&add=example.org&provider=hetzner']));
  });

  it('useSectionQuery leaves a URL with nothing but the section alone', () => {
    window.history.replaceState(null, '', '/settings/');
    const replace = vi.spyOn(window.history, 'replaceState');
    render(<SectionFrame id="network" query={new URLSearchParams('')} components={stubs} />);
    expect(replace).not.toHaveBeenCalled();
    expect(window.location.pathname + window.location.search).toBe('/settings/');
  });
});
