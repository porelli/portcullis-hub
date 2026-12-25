/**
 * Plan 7g Task 4: the sources table (was index.html sourcesHtml): a row per
 * source with the default badge, the cleaned URL as text, the credentials
 * badge and the last sync; Remove… on every row but the default one; the
 * stacked cards below md; the empty state. Review Focus 1: a hostile URL is
 * only ever text.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import { stubWide } from '../../../test/test-render';
import { SourcesTable } from './sources-table';
import { DEFAULT_URL, MINE_ERROR, axeClean, found, mockLast, mockSources, renderSources, serveSources, source } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const HOSTILE = '"><img src=x onerror=alert(1)>';

describe('<SourcesTable>', () => {
  it('rows with default badge, cleaned URL and last sync', async () => {
    serveSources();
    const list = [
      ...mockSources(),
      source({ name: 'private', url: 'https://git.example.org/me/t.git', credentials: true }),
      source({ name: 'odd', url: HOSTILE }),
    ];
    const { container } = renderSources(<SourcesTable list={list} last={mockLast()} />);
    const box = await found('#sources-list');
    expect(box).not.toBeNull();
    const rows = [...box.querySelectorAll('tr[data-name]')];
    expect(rows.map((r) => r.getAttribute('data-name'))).toEqual(['portcullis', 'my-templates', 'private', 'odd']);
    const heads = [...box.querySelectorAll('th')].map((t) => t.textContent);
    expect(heads).toEqual(['Source', 'Git URL', 'Last sync', 'Actions']);

    const def = rows[0] as HTMLElement;
    expect(def.querySelector('b')?.textContent).toBe('portcullis');
    expect(within(def).getByText('default')).toBeTruthy();
    const url = def.querySelector('code')!;
    expect(url.textContent).toBe(DEFAULT_URL);
    expect(url.getAttribute('title')).toBe(DEFAULT_URL);
    // Last sync's after commit, 12 characters.
    expect(def.textContent).toContain('updated to 3f4edb3e1a2c');
    expect(def.querySelector('[data-src-remove]')).toBeNull();

    const mine = rows[1] as HTMLElement;
    expect(within(mine).queryByText('default')).toBeNull();
    expect(mine.textContent).toContain('kept the previous version');
    expect(mine.textContent).toContain(MINE_ERROR);
    expect(within(mine).queryByText('credentials stay on the Hub')).toBeNull();

    // Remove… on every row but the default one.
    expect([...box.querySelectorAll('[data-src-remove]')].map((b) => b.getAttribute('data-src-remove'))).toEqual([
      'my-templates',
      'private',
      'odd',
    ]);
    expect(box.querySelector('[data-src-remove="my-templates"]')!.textContent).toBe('Remove…');

    // credentials: the badge and nothing else; no last sync result: "—".
    const priv = rows[2] as HTMLElement;
    expect(within(priv).getByText('credentials stay on the Hub')).toBeTruthy();
    expect(within(priv).getByText('—')).toBeTruthy();

    // A hostile URL in a fixture: one text node, never markup, never a link.
    const odd = rows[3] as HTMLElement;
    expect(odd.querySelector('code')!.textContent).toBe(HOSTILE);
    expect(container.querySelector('img')).toBeNull();
    expect(box.querySelector('a')).toBeNull();
    await axeClean(container);
  });

  it('below md each source is a stacked card', async () => {
    stubWide(false);
    serveSources();
    const { container } = renderSources(<SourcesTable list={mockSources()} last={mockLast()} />);
    await found('#sources-list');
    const cards = [...container.querySelectorAll('#sources-list [data-name]')];
    expect(cards.map((c) => c.getAttribute('data-name'))).toEqual(['portcullis', 'my-templates']);
    expect(container.querySelector('table')).toBeNull();
    const mine = cards[1] as HTMLElement;
    expect(mine.querySelector('code')!.textContent).toBe('https://git.example.org/me/templates.git');
    expect(mine.textContent).toContain(MINE_ERROR);
    expect(mine.querySelector('[data-src-remove="my-templates"]')).not.toBeNull();
    expect(cards[0]!.querySelector('[data-src-remove]')).toBeNull();
    expect(within(cards[0] as HTMLElement).getByText('default')).toBeTruthy();
    await axeClean(container);
  });

  it('no sources', async () => {
    serveSources({ sources: [] });
    const { container } = renderSources(<SourcesTable list={[]} last={null} />);
    const empty = await found('#sources-list #no-sources');
    expect(empty).not.toBeNull();
    expect(empty.textContent).toBe('No template sources configured.');
    await axeClean(container);
  });

  it('impersonating: Remove… is off with the reason, the rows stay', async () => {
    serveSources({ impersonating: true });
    const { container } = renderSources(<SourcesTable list={mockSources()} last={mockLast()} />);
    const remove = await found<HTMLButtonElement>('[data-src-remove="my-templates"]');
    await waitFor(() => expect(remove.disabled).toBe(true));
    expect(screen.getAllByText('Read-only while impersonating').length).toBeGreaterThan(0);
    expect(container.querySelectorAll('tr[data-name]')).toHaveLength(2);
  });
});
