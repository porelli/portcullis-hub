/**
 * Plan 7.0 Task 5: a tab's jump links to its cards (mockup notes, choice
 * 1): a click scrolls to the card and marks it; scrolling keeps the mark
 * on the card at the top.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { JumpLinks } from './jump-links';
import { SettingsCard } from './settings-card';
import { AXE_RULES } from '../../test/test-render';

type Cb = (entries: Partial<IntersectionObserverEntry>[]) => void;
let observers: { cb: Cb; targets: Element[]; disconnected: boolean }[];

beforeEach(() => {
  observers = [];
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      private o: (typeof observers)[number];
      constructor(cb: Cb) {
        this.o = { cb, targets: [], disconnected: false };
        observers.push(this.o);
      }
      observe(el: Element) {
        this.o.targets.push(el);
      }
      unobserve() {}
      disconnect() {
        this.o.disconnected = true;
      }
      takeRecords() {
        return [];
      }
    }
  );
  Element.prototype.scrollIntoView = vi.fn();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ITEMS = [
  { id: 'methods', label: 'Methods' },
  { id: 'limits', label: 'Limits' },
  { id: 'templates', label: 'Templates' },
];

function Page() {
  return (
    <main>
      <JumpLinks items={ITEMS} />
      {ITEMS.map((i) => (
        <SettingsCard key={i.id} id={i.id} title={i.label} sub={`About ${i.label}.`}>
          <p>Body</p>
        </SettingsCard>
      ))}
    </main>
  );
}

const link = (name: string) => screen.getByRole('link', { name });
const current = () => screen.getAllByRole('link').filter((a) => a.getAttribute('aria-current') === 'true').map((a) => a.textContent);

describe('<JumpLinks>', () => {
  it('links scroll to their card and mark the current one', async () => {
    const { container } = render(<Page />);
    const nav = screen.getByRole('navigation', { name: 'On this page' });
    expect(nav.className).toContain('jump');
    expect(link('Methods').getAttribute('href')).toBe('#methods');
    expect(link('Templates').getAttribute('href')).toBe('#templates');
    expect(current()).toEqual(['Methods']);

    // A click scrolls its card to the top and marks it.
    fireEvent.click(link('Templates'));
    const scroll = Element.prototype.scrollIntoView as ReturnType<typeof vi.fn>;
    expect(scroll).toHaveBeenCalledWith({ block: 'start' });
    expect(scroll.mock.contexts[0]).toBe(document.getElementById('templates'));
    expect(current()).toEqual(['Templates']);

    // Scrolling: the first card in view at the top gets the mark.
    const o = observers[0]!;
    expect(o.targets.map((t) => t.id)).toEqual(['methods', 'limits', 'templates']);
    act(() =>
      o.cb([
        { target: document.getElementById('templates')!, isIntersecting: false },
        { target: document.getElementById('limits')!, isIntersecting: true },
      ])
    );
    expect(current()).toEqual(['Limits']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The cards: a labelled section with an h2 and the sub line.
    const card = document.getElementById('limits')!;
    expect(card.tagName).toBe('SECTION');
    expect(card.className).toContain('card');
    expect(screen.getByRole('region', { name: 'Limits' })).toBe(card);
    expect(card.querySelector('h2')!.textContent).toBe('Limits');
    expect(card.textContent).toContain('About Limits.');
  });

  it('a given current one; no observer is fine', () => {
    vi.stubGlobal('IntersectionObserver', undefined);
    render(<JumpLinks items={ITEMS} current="limits" />);
    expect(current()).toEqual(['Limits']);
  });
});
