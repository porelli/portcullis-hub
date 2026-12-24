/**
 * Plan 5 Task 12: <ByContainer> (web/usage.js containersTableHtml;
 * usage.html's By container frames, notes §1.23): the filter box keeps
 * focus across a poll and counts "4 of 27 containers"; a DataTable with a
 * Columns… menu, Net, Disk IO and PIDs hidden by default below 1600 px;
 * the Limits words; cards below md; "No container matches.".
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../test/test-render';
import { pageView } from '../../test/fixtures/usage-page';
import { ByContainer } from './by-container';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** matchMedia: md (768) as `md`, the 1600 px column breakpoint as `xl`. */
function stubWidths(md: boolean, xl: boolean) {
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('1600px') ? xl : query.includes('768px') ? md : false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

const txt = (n: Element | null | undefined) => (n?.textContent || '').replace(/\s+/g, ' ').trim();
const heads = (c: HTMLElement) => [...c.querySelectorAll('th')].map(txt);
const NOTE = 'Net and Disk IO columns are in the column menu (hidden by default at this width).';
/** The menu is portalled to body: axe the whole document, but the bare page's landmark rule. */
const AXE_BODY = { rules: { ...AXE_RULES.rules, region: { enabled: false } } };

describe('<ByContainer>', () => {
  it('filter keeps focus and counts; columns menu', async () => {
    stubWidths(true, false);
    const user = userEvent.setup();
    const { container, rerender } = render(<ByContainer view={pageView()} />);
    const input = container.querySelector<HTMLInputElement>('input[data-usage-filter]')!;
    expect([input.type, input.placeholder, input.getAttribute('aria-label')]).toEqual(['search', 'Filter by app or service', 'Filter by app or service']);
    const count = () => txt(container.querySelector('[data-usage-count]'));
    expect(count()).toBe('12 of 12 containers');

    // Below 1600 px: Net, Disk IO and PIDs are hidden; the note says where they are.
    expect(heads(container)).toEqual(['App', 'Container', 'CPU', 'Memory', 'Limits']);
    expect(txt(container.querySelector('[data-usage-colnote]'))).toBe(NOTE);
    const rows = () => [...container.querySelectorAll<HTMLElement>('tbody tr[data-usage-ctr]')];
    expect(rows()).toHaveLength(12);

    // The filter: the app's name, its id or the service, case-insensitive.
    await user.type(input, 'IMMICH');
    expect(count()).toBe('2 of 12 containers');
    expect(rows().map((r) => txt(r.querySelector('td')))).toEqual(['Immich', 'Immich']);
    expect(document.activeElement).toBe(input);
    // A poll keeps the box, its text and its focus.
    rerender(<ByContainer view={pageView()} />);
    expect(container.querySelector('input[data-usage-filter]')).toBe(input);
    expect(document.activeElement).toBe(input);
    expect(input.value).toBe('IMMICH');
    expect(count()).toBe('2 of 12 containers');

    // The container cell and the Limits words.
    const ml = rows()[1]!;
    const cells = [...ml.querySelectorAll('td')].map(txt);
    expect(cells[1]).toBe('immich-machine-learning.1 c0de1e55aa10 · running OOM killed');
    expect(cells[4]).toBe('mem 4.0 GiB, cpu no limit, pids 1024');
    expect(txt(rows()[0]!.querySelectorAll('td')[4])).toBe('mem 2.0 GiB, cpu 2.00 CPU, pids 2048');

    // Columns…: show Net ↓/↑.
    await user.click(screen.getByRole('button', { name: 'Columns…' }));
    const menu = await screen.findByRole('menu');
    expect(within(menu).getAllByRole('menuitemcheckbox').map((i) => [txt(i), i.getAttribute('aria-checked')])).toEqual([
      ['Net ↓/↑', 'false'],
      ['Disk IO r/w', 'false'],
      ['PIDs', 'false'],
    ]);
    expect((await axe(document.body, AXE_BODY)).violations).toEqual([]);
    await user.click(within(menu).getByRole('menuitemcheckbox', { name: 'Net ↓/↑' }));
    await waitFor(() => expect(heads(container)).toEqual(['App', 'Container', 'CPU', 'Memory', 'Net ↓/↑', 'Limits']));
    // The choice survives a poll.
    rerender(<ByContainer view={pageView()} />);
    expect(heads(container)).toContain('Net ↓/↑');

    // Nothing matches.
    await user.clear(input);
    await user.type(input, 'zzz');
    expect(count()).toBe('0 of 12 containers');
    expect(txt(container.querySelector('[data-usage-none]'))).toBe('No container matches.');
    expect(container.querySelector('table')).toBeNull();
    expect(document.activeElement).toBe(input);
    expect(container.querySelector('[style]:not(input)')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('1600 px and wider: every column, no note; a done job is dimmed', () => {
    stubWidths(true, true);
    const { container } = render(<ByContainer view={pageView()} />);
    expect(heads(container)).toEqual(['App', 'Container', 'CPU', 'Memory', 'Net ↓/↑', 'Disk IO r/w', 'PIDs', 'Limits']);
    expect(container.querySelector('[data-usage-colnote]')).toBeNull();
    const job = container.querySelector<HTMLElement>('tr[data-usage-job="done"]')!;
    expect(job.hasAttribute('data-usage-dim')).toBe(true);
    expect([...job.querySelectorAll('td')].slice(2, 7).map(txt)).toEqual(['—', '—', '—', '—', '—']);
    expect(container.querySelector<HTMLElement>('tr[data-usage-job="failed"]')!.hasAttribute('data-usage-dim')).toBe(false);
  });

  it('phone: one card per container', async () => {
    stubWidths(false, false);
    const user = userEvent.setup();
    const { container } = render(<ByContainer view={pageView()} />);
    expect(container.querySelector('table')).toBeNull();
    const cards = () => [...container.querySelectorAll<HTMLElement>('[data-usage-ctr]')];
    expect(cards()).toHaveLength(12);
    await user.type(container.querySelector<HTMLInputElement>('input[data-usage-filter]')!, 'immich-server');
    expect(cards()).toHaveLength(1);
    const c = cards()[0]!;
    expect(txt(c.querySelector('[data-usage-ctr-name]'))).toBe('immich-server.1');
    expect(txt(c.querySelector('[data-usage-ctr-sub]'))).toBe('Immich · 81bb0e4a77c2 · running');
    expect([...c.querySelectorAll('dt')].map(txt)).toEqual(['CPU', 'Memory']);
    expect(txt(c.querySelector('[data-usage-limits]'))).toBe('Limits: mem 2.0 GiB, cpu 2.00 CPU, pids 2048');
    expect(container.querySelector('[style]:not(input)')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
