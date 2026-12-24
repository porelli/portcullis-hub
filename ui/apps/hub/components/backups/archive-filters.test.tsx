import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { REASONS, REASON_WORDS } from '../../lib/backups/model';
import { ArchivesSection } from './archives-section';
import { ARCHIVES, NOW, serveArchives } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/backups',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  window.history.replaceState(null, '', '/backups/');
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  window.history.replaceState(null, '', '/');
});

const rows = () => [...document.querySelectorAll<HTMLElement>('[data-bk-row]')].map((r) => r.getAttribute('data-bk-row'));
const filters = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-bk-filters]');
    if (!el) throw new Error('no filters');
    return el;
  });
/** The section with its ?instance= (the page's useQueryParam) as state; the button stands for a link to immich. */
function Harness({ initial }: { initial: string }) {
  const [instance, set] = React.useState(initial);
  return (
    <>
      <button type="button" onClick={() => set('immich')}>
        Open immich&apos;s archives
      </button>
      <ArchivesSection instance={instance} />
    </>
  );
}

const total = () => document.querySelector('[data-bk-total]')?.textContent;

describe('<ArchiveFilters>', () => {
  it('chips toggle aria-pressed and send API keys', async () => {
    serveArchives();
    const { container } = renderPage(<ArchivesSection />);
    const f = await filters();
    const group = f.querySelector<HTMLElement>('[data-bk-f-reasons]')!;
    expect(group).toHaveAttribute('role', 'group');
    const chips = [...group.querySelectorAll<HTMLButtonElement>('[data-bk-f-reason]')];
    // Every reason in the old order, in words, keyed by the API's reason.
    expect(chips.map((c) => c.getAttribute('data-bk-f-reason'))).toEqual([...REASONS]);
    expect(chips.map((c) => c.textContent)).toEqual(REASONS.map((r) => REASON_WORDS[r]));
    expect(chips.every((c) => c.getAttribute('aria-pressed') === 'false')).toBe(true);

    const update = within(group).getByRole('button', { name: 'before update' });
    expect(update).toHaveAttribute('data-bk-f-reason', 'update');
    await userEvent.click(update);
    expect(update).toHaveAttribute('aria-pressed', 'true');
    expect(rows()).toEqual(ARCHIVES.filter((b) => b.reason === 'update').map((b) => b.archive));
    expect(total()).toBe('1 archive · 2.4 GiB · 1 instance');

    const before = within(group).getByRole('button', { name: 'before DB upgrade' });
    await userEvent.click(before);
    expect(rows()).toEqual(ARCHIVES.filter((b) => b.reason === 'update' || b.reason === 'db_upgrade').map((b) => b.archive));

    // Again: off.
    await userEvent.click(update);
    await userEvent.click(before);
    expect(update).toHaveAttribute('aria-pressed', 'false');
    expect(rows()).toHaveLength(8);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('instance filter from the URL, with an unknown id listed', async () => {
    window.history.replaceState(null, '', '/backups/?instance=foo');
    serveArchives();
    const { container } = renderPage(<Harness initial="foo" />);
    const f = await filters();
    const select = within(f).getByRole('combobox', { name: 'Instance' }) as HTMLSelectElement;
    expect(select).toHaveAttribute('data-bk-f-instance');
    // "every instance" first, the unknown id next (unmarked), then the archives' ids, "(deleted)" on gitea.
    expect([...select.options].map((o) => o.textContent)).toEqual([
      'every instance',
      'foo',
      'gitea (deleted)',
      'immich',
      'jellyfin',
      'nextcloud-family',
      'paperless',
      'vaultwarden',
    ]);
    expect(select.value).toBe('foo');
    // The chip, and no archive matches.
    expect(f.querySelector('[data-bk-f-chip]')).toHaveTextContent('Instance: foo');
    expect(screen.getByRole('heading', { name: 'No archive matches the filters' })).toBeInTheDocument();
    expect(screen.getByText('Instance: foo', { selector: 'p' })).toBeInTheDocument();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Choosing an instance filters and writes ?instance=.
    await userEvent.selectOptions(select, 'nextcloud-family');
    expect(window.location.search).toBe('?instance=nextcloud-family');
    expect(rows()).toEqual(ARCHIVES.filter((b) => b.instance === 'nextcloud-family').slice(0, 8).map((b) => b.archive));
    expect(f.querySelector('[data-bk-f-chip]')).toHaveTextContent('Instance: nextcloud-family');

    // The chip's × shows every instance and drops ?instance=.
    await userEvent.click(within(f).getByRole('button', { name: 'Show every instance' }));
    expect(window.location.search).toBe('');
    expect(select.value).toBe('');
    expect(f.querySelector('[data-bk-f-chip]')).toBeNull();
    expect(total()).toBe('14 archives · 38.5 GiB · 6 instances');

    // A new ?instance= (a link) replaces the filter.
    await userEvent.click(screen.getByRole('button', { name: "Open immich's archives" }));
    await waitFor(() => expect(rows()).toEqual(ARCHIVES.filter((b) => b.instance === 'immich').map((b) => b.archive)));
  });

  it('deleted only', async () => {
    serveArchives();
    renderPage(<ArchivesSection />);
    const f = await filters();
    const box = within(f).getByRole('checkbox', { name: 'Deleted instances only' });
    expect(box).toHaveAttribute('data-bk-f-deleted');
    await userEvent.click(box);
    expect(rows()).toEqual(ARCHIVES.filter((b) => !b.instance_exists).map((b) => b.archive));
    expect(total()).toBe('2 archives · 2.1 GiB · 1 instance');
    await userEvent.click(box);
    expect(rows()).toHaveLength(8);
  });
});
