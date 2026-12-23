import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { Instance } from '../../app/apps/instance/instance';
import { TabBar, TabPanel } from './tab-bar';
import { TAB_LABELS } from '../../lib/instance/tabs';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

afterEach(() => {
  cleanup();
  search = '';
  vi.unstubAllGlobals();
  // jsdom has none: the phone-scroll test adds it.
  delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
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

describe('<TabBar>', () => {
  it('tab bar: data-ptab / data-ipane, aria-current, phone scroll', async () => {
    stubWide(false);
    const scrolled: string[] = [];
    Element.prototype.scrollIntoView = function (this: Element) {
      scrolled.push(this.getAttribute('data-ptab') || '');
    };
    servePage();

    for (const tab of ['settings', 'expert', 'logs'] as const) {
      search = `?id=${FAMILY}&tab=${tab}`;
      const { container } = renderPage(<Instance />);
      // The old page's ids hold it: #tab-instance #instance-page.
      const pane = await find(`#tab-instance #instance-page [data-ipane="${tab}"]`);
      expect(pane).toHaveAttribute('role', 'tabpanel');
      expect(document.querySelectorAll('[data-ipane]')).toHaveLength(1);

      const strip = screen.getByRole('tablist', { name: 'Instance sections' });
      const tabs = [...strip.querySelectorAll<HTMLAnchorElement>('[data-ptab]')];
      // nextcloud: no database, file sharing, AI, VPN, mail or availability.
      expect(tabs.map((t) => t.dataset.ptab)).toEqual(['overview', 'updates', 'backups', 'access', 'settings', 'logs', 'groups', 'usage', 'expert']);
      expect(tabs.map((t) => t.textContent)).toEqual(tabs.map((t) => TAB_LABELS[t.dataset.ptab as keyof typeof TAB_LABELS]));
      for (const t of tabs) {
        const on = t.dataset.ptab === tab;
        expect(t).toHaveAttribute('role', 'tab');
        expect(href(t)).toBe(`/apps/instance?id=${FAMILY}&tab=${t.dataset.ptab}`);
        expect(t.getAttribute('aria-current')).toBe(on ? 'page' : null);
        expect(t).toHaveAttribute('aria-selected', String(on));
      }
      expect(pane).toHaveAttribute('aria-labelledby', q(`[data-ptab="${tab}"]`)!.id);

      // Phone: the strip scrolls sideways, with a fade at the right edge, and
      // the active tab is scrolled into view.
      expect(strip.className).toContain('overflow-x-auto');
      expect(q('[data-tab-fade]')!.className).toMatch(/right-0.*md:hidden|md:hidden.*right-0/);
      expect(scrolled).toContain(tab);
      // heading-order stays off while some tabs are still "built in Plan …" placeholders (an h3 under no h2).
      expect((await axe(container, { rules: { ...AXE_RULES.rules, 'heading-order': { enabled: false } } })).violations).toEqual(
        []
      );
      cleanup();
    }
  });

  it('renders the given tabs only, in order', async () => {
    servePage();
    renderPage(
      <>
        <TabBar id="x" tabs={['overview', 'mail', 'expert']} active="mail" />
        <TabPanel tab="mail">body</TabPanel>
      </>
    );
    const strip = await screen.findByRole('tablist');
    expect([...strip.querySelectorAll('[data-ptab]')].map((t) => t.textContent)).toEqual(['Overview', 'Mail', 'Expert']);
    expect(q('[data-ptab="mail"]')).toHaveAttribute('aria-controls', 'ipane-mail');
    expect(q('[data-ipane="mail"]')).toHaveAttribute('id', 'ipane-mail');
  });
});
