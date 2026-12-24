/**
 * Plan 7.0 Task 4: <SectionFrame> (the old <section data-settings-section>,
 * web/index.html:1021–1110) and useSectionQuery, the deep-link helper of
 * the registry contract: a section reads the page's parameters once, on
 * mount, then the URL is replaced with sectionHref(id).
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../test/test-render';
import type { SectionId } from '../../lib/hub-settings/sections';
import { SectionFrame } from './section-frame';
import { useSectionQuery } from './section-query';
import { SECTION_COMPONENTS, type SectionComponents, type SectionProps } from './sections';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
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
    expect(f.querySelector('#mail-settings-root h3')?.textContent).toBe('Built in Plan 7d');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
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
