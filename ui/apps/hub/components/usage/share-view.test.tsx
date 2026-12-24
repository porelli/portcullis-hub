/**
 * Plan 5 Task 11: <ShareView> (ported from web/share.js). The node test
 * TestShareTooltipSelectNode's assertions (tooltip by hover, focus and
 * tap; selection; a second click drills), drill and back with focus,
 * the window toggle and the server picker, and a selection that survives
 * a poll (Review Focus 3).
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { StorageView } from '@portcullis/api';
import { NINE, ext, nineApps, storage, view } from '../../test/fixtures/share';
import { AXE_RULES } from '../../test/test-render';
import { ShareView, type ShareViewProps } from './share-view';

afterEach(cleanup);

const NOW = new Date('2026-12-22T12:00:00Z');

function props(o: Partial<ShareViewProps> = {}): ShareViewProps {
  const v = view();
  v.apps[1]!.name = 'Be<ta> "q"';
  const st: StorageView = { ...ext(storage()), measured_at: '2026-12-22T09:00:00Z' };
  return { view: v, storage: st, window: 'last', server: 'primary', onWindow: vi.fn(), onServer: vi.fn(), now: NOW, ...o };
}

const cardOf = (c: HTMLElement, title: string) =>
  [...c.querySelectorAll<HTMLElement>('[data-share-card]')].find((n) => n.getAttribute('data-share-card') === title)!;
const sliceOf = (card: HTMLElement, key: string) => card.querySelector<SVGPathElement>(`path[data-share-key="${key}"]`)!;
const rowOf = (card: HTMLElement, key: string) => card.querySelector<HTMLElement>(`tr[data-share-row="${key}"]`)!;
const boxOf = (card: HTMLElement) => card.querySelector<HTMLElement>('[data-share-tipbox]')!;
const cls = (n: Element) => (n.getAttribute('class') || '').split(/\s+/);

describe('<ShareView>', () => {
  it('tooltip and selection by hover, focus and tap; second click drills', async () => {
    const { container } = render(<ShareView {...props()} />);
    const root = container.querySelector('[data-share]') as HTMLElement;
    expect(root.querySelectorAll('[data-share-card]').length).toBeGreaterThanOrEqual(4);
    const card = cardOf(root, 'Memory');
    // Every slice has its row.
    for (const p of card.querySelectorAll('path[data-share-key]')) expect(rowOf(card, p.getAttribute('data-share-key')!)).toBeTruthy();
    const box = boxOf(card);
    expect(box.hidden).toBe(true);

    // Hover: the tooltip (text only), placed by the slice's side; its row is marked.
    fireEvent.mouseEnter(sliceOf(card, 'app:b'));
    expect([box.querySelector('strong')!.textContent, box.querySelector('.share-tip-sub')!.textContent, box.getAttribute('class'), box.hidden]).toEqual([
      'Be<ta> "q"',
      '1.0 GiB · 6 %',
      'share-tip share-tip-right',
      false,
    ]);
    expect(cls(rowOf(card, 'app:b'))).toContain('share-hot');
    fireEvent.mouseLeave(sliceOf(card, 'app:b'));
    expect([box.hidden, cls(rowOf(card, 'app:b')).includes('share-hot')]).toEqual([true, false]);

    // Focus (the first donut's app slices are in the tab order).
    const cpu = cardOf(root, 'CPU');
    act(() => sliceOf(cpu, 'app:a').focus());
    expect(boxOf(cpu).hidden).toBe(false);
    expect(boxOf(cpu).querySelector('strong')!.textContent).toBe('Alpha <b>');
    act(() => sliceOf(cpu, 'app:a').blur());
    expect(boxOf(cpu).hidden).toBe(true);

    // A click (or a tap) selects: the others dim, its row is marked, the tooltip shows.
    fireEvent.click(sliceOf(card, 'free'));
    expect([cls(sliceOf(card, 'free')).includes('share-sel'), cls(rowOf(card, 'free')).includes('share-sel'), cls(card.querySelector('svg')!).includes('share-has-sel')]).toEqual([
      true,
      true,
      true,
    ]);
    expect(rowOf(card, 'free').getAttribute('aria-current')).toBe('true');
    expect(box.hidden).toBe(false);
    // The same click again clears it.
    fireEvent.click(sliceOf(card, 'free'));
    expect(card.querySelectorAll('.share-sel')).toHaveLength(0);
    // A row selects its slice.
    fireEvent.click(rowOf(card, 'core').querySelector('td')!);
    expect([cls(sliceOf(card, 'core')).includes('share-sel'), cls(rowOf(card, 'core')).includes('share-sel')]).toEqual([true, true]);
    // Escape clears.
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(card.querySelectorAll('.share-sel')).toHaveLength(0);

    // An app's slice: the first tap selects it ("Click again: its containers"), the second drills.
    fireEvent.pointerDown(sliceOf(card, 'app:a'), { pointerType: 'touch' });
    fireEvent.click(sliceOf(card, 'app:a'));
    expect(cls(sliceOf(card, 'app:a'))).toContain('share-sel');
    expect(box.hidden).toBe(false);
    expect(box.textContent).toContain('Click again: its containers');
    expect(screen.queryByText(/by container/)).toBeNull();
    fireEvent.click(sliceOf(card, 'app:a'));
    expect(screen.getByRole('heading', { name: 'Alpha <b> by container' })).toBeTruthy();

    // Enter on a slice acts as a click.
    cleanup();
    const again = render(<ShareView {...props()} />);
    const mem = cardOf(again.container, 'Memory');
    fireEvent.keyDown(sliceOf(mem, 'app:b'), { key: 'Enter' });
    expect(cls(sliceOf(mem, 'app:b'))).toContain('share-sel');
    fireEvent.keyDown(sliceOf(mem, 'app:b'), { key: ' ' });
    expect(screen.getByRole('heading', { name: 'Be<ta> "q" by container' })).toBeTruthy();
    expect(again.container.querySelector('[style]')).toBeNull();
  });

  it('drill and back restores focus', async () => {
    const user = userEvent.setup();
    const { container } = render(<ShareView {...props()} />);
    const mem = cardOf(container, 'Memory');
    await user.click(within(mem).getByRole('button', { name: 'Alpha <b>' }));
    const back = screen.getByRole('button', { name: '← All apps' });
    expect(back.hasAttribute('data-share-back')).toBe(true);
    expect(document.activeElement).toBe(back);
    expect(screen.getByRole('heading', { name: 'Alpha <b> by container' })).toBeTruthy();
    // The app's containers, one card per metric and its storage.
    expect([...container.querySelectorAll('[data-share-card]')].map((n) => n.getAttribute('data-share-card'))).toEqual(['CPU', 'Memory', 'Disk IO', 'Network', 'Storage']);
    expect(rowOf(cardOf(container, 'Memory'), 'web.1')).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await user.click(back);
    const name = document.activeElement as HTMLElement;
    expect(name.tagName).toBe('BUTTON');
    expect(name.getAttribute('data-share-app')).toBe('a');
    expect(screen.queryByRole('button', { name: '← All apps' })).toBeNull();
  });

  it('window toggle and server picker', async () => {
    const user = userEvent.setup();
    const p = props();
    const { container, rerender } = render(<ShareView {...p} />);
    const wins = [...container.querySelectorAll<HTMLButtonElement>('button[data-share-window]')];
    expect(wins.map((b) => [b.textContent, b.getAttribute('data-share-window'), b.getAttribute('aria-pressed')])).toEqual([
      ['Last sample', 'last', 'true'],
      ['1 h average', '1h', 'false'],
    ]);
    await user.click(wins[1]!);
    expect(p.onWindow).toHaveBeenCalledWith('1h');
    // The other window asked for and not read yet: the old figures stay, with the reason.
    rerender(<ShareView {...p} window="1h" />);
    expect(container.querySelector('button[data-share-window="1h"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByRole('status').textContent).toBe('Reading the 1 h average…');

    const select = container.querySelector<HTMLSelectElement>('select[data-share-server]')!;
    expect(screen.getByLabelText('Server')).toBe(select);
    expect([...select.options].map((o) => [o.value, o.textContent])).toEqual([
      ['primary', 'hub-1 (primary)'],
      ['w1', 'worker <one>'],
    ]);
    await user.selectOptions(select, 'w1');
    expect(p.onServer).toHaveBeenCalledWith('w1');

    // On the worker: its own cards; its disk IO is not measured.
    rerender(<ShareView {...p} server="w1" />);
    expect(cardOf(container, 'Disk IO').querySelector('.share-why')!.textContent).toMatch(/^not measured/);
    expect([...container.querySelectorAll('[data-share-card]')].map((n) => n.getAttribute('data-share-card'))).toEqual([
      'CPU',
      'Memory',
      'Disk IO',
      'Network',
      'Engine data · 100 B',
    ]);

    // A host with a why: its text in place of CPU, memory and IO.
    const v = view();
    v.hosts.w1!.why = 'w1 is unreachable';
    rerender(<ShareView {...p} view={v} server="w1" />);
    expect(container.querySelector('[data-share-why]')!.textContent).toBe('w1 is unreachable');
    expect([...container.querySelectorAll('[data-share-card]')].map((n) => n.getAttribute('data-share-card'))).toEqual(['Network', 'Engine data · 100 B']);

    // One host: no picker.
    const one = view();
    delete (one.hosts as Record<string, unknown>).w1;
    rerender(<ShareView {...p} view={one} />);
    expect(container.querySelector('[data-share-server]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('storage: the measurement age, a card per disk, and Loading… while unread', async () => {
    const p = props();
    const { container, rerender } = render(<ShareView {...p} />);
    expect(screen.getByRole('heading', { name: 'Storage' })).toBeTruthy();
    expect(screen.getByText('From the last storage measurement (3 h ago). Measure again under Storage.')).toBeTruthy();
    const titles = [...container.querySelectorAll('[data-share-card]')].map((n) => n.getAttribute('data-share-card'));
    expect(titles.slice(0, 4)).toEqual(['CPU', 'Memory', 'Disk IO', 'Network']);
    expect(titles.slice(4)).toEqual([
      'Docker data (/var/lib/docker) · 1000 B',
      'Shared folders (/srv/media) · 500 B',
      'Disk 8:17 (/mnt/data) · 100 B',
      'Portcullis data · 100 B',
    ]);
    expect(container.querySelector('[data-share-wait]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    rerender(<ShareView {...p} storage={undefined} />);
    expect(container.querySelector('[data-share-wait]')!.textContent).toBe('Loading…');
    expect(container.querySelectorAll('[data-share-card]')).toHaveLength(4);
  });

  it('selection survives a poll', () => {
    // Nine apps (the colour tests' poll); their memory order swaps on the second poll.
    const first = nineApps(NINE);
    const p = props({ view: first.v, storage: { ...ext(first.st), measured_at: '2026-12-22T09:00:00Z' } });
    const sticky = new Map<string, number>();
    const { container, rerender } = render(<ShareView {...p} sticky={sticky} />);
    const mem = () => cardOf(container, 'Memory');
    /** Every card's app → colour class, checking no colour repeats within a card's donut. */
    const colours = () => {
      const out = new Map<string, string>();
      for (const card of container.querySelectorAll<HTMLElement>('[data-share-card]')) {
        const seen = new Set<string>();
        for (const path of card.querySelectorAll('path[data-share-key^="app:"]')) {
          const c = cls(path).find((x) => /^cat-[1-7]$/.test(x));
          if (!c) continue;
          expect(seen.has(c), 'repeat of ' + c + ' in ' + card.getAttribute('data-share-card')).toBe(false);
          seen.add(c);
          const app = path.getAttribute('data-share-key')!.slice(4);
          if (out.has(app)) expect(c, app + ' across donuts').toBe(out.get(app));
          out.set(app, c);
        }
      }
      return out;
    };
    const before = colours();
    fireEvent.click(rowOf(mem(), 'app:a4').querySelector('td')!);
    expect(cls(sliceOf(mem(), 'app:a4'))).toContain('share-sel');

    // The next poll: the memory order is reversed (a9 has the most; a1 and a2 fold).
    const second = nineApps([...NINE].reverse());
    rerender(<ShareView {...p} sticky={sticky} view={second.v} storage={{ ...ext(second.st), measured_at: '2026-12-22T09:00:00Z' }} />);
    const keys = [...mem().querySelectorAll('path[data-share-key^="app:"]')].map((n) => n.getAttribute('data-share-key'));
    expect(keys.slice(0, 2)).toEqual(['app:a9', 'app:a8']);
    const after = colours();
    // Each app named in both polls keeps its slot (a4, the selected one, too).
    for (const id of ['a3', 'a4', 'a5', 'a6', 'a7']) expect(after.get(id), id).toBe(before.get(id));
    // Still selected, by key: its slice and its row, and nothing else.
    expect(cls(sliceOf(mem(), 'app:a4'))).toContain('share-sel');
    expect(cls(rowOf(mem(), 'app:a4'))).toContain('share-sel');
    expect(mem().querySelectorAll('.share-sel')).toHaveLength(2);
    // Its tooltip too, with the new figure (rank 5: 95,000,000 B).
    const box = boxOf(mem());
    expect(box.hidden).toBe(false);
    expect(box.querySelector('strong')!.textContent).toBe('A4');
    expect(box.querySelector('.share-tip-sub')!.textContent).toMatch(/^90\.6 MiB · /);
    expect(box.textContent).toContain('Click again: its containers');
  });

  it('← All apps: an app with no legend name any more puts focus on the first card, never on body', async () => {
    const user = userEvent.setup();
    const p = props();
    const { container, rerender } = render(<ShareView {...p} />);
    await user.click(within(cardOf(container, 'Memory')).getByRole('button', { name: 'Alpha <b>' }));
    // The next poll: Alpha is gone.
    const next = view();
    next.apps = next.apps.filter((g) => g.instance !== 'a');
    rerender(<ShareView {...p} view={next} />);
    expect(screen.getByText('This app has no figures any more.')).toBeTruthy();
    await user.click(screen.getByRole('button', { name: '← All apps' }));
    const at = document.activeElement as HTMLElement;
    expect(at).not.toBe(document.body);
    expect(at.textContent).toBe('CPU');
    expect(at.closest('[data-share-card]')!.getAttribute('data-share-card')).toBe('CPU');

    // No card at all (a host without figures): the share root itself.
    cleanup();
    const again = render(<ShareView {...p} />);
    await user.click(within(cardOf(again.container, 'Memory')).getByRole('button', { name: 'Alpha <b>' }));
    const none = view();
    none.apps = none.apps.filter((g) => g.instance !== 'a');
    delete (none.hosts as Record<string, unknown>).primary;
    again.rerender(<ShareView {...p} view={none} />);
    await user.click(screen.getByRole('button', { name: '← All apps' }));
    expect(document.activeElement).toBe(again.container.querySelector('[data-share]'));
    expect(document.activeElement!.getAttribute('tabindex')).toBe('-1');
  });
});
