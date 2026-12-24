import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { IMPERSONATING, json, makeSession, newQueryClient } from '../../../../packages/ui/test/session-fixture';
import { ended } from '../backups-tab/test-helpers';
import { ArchivesSection } from './archives-section';
import { ARCHIVES, NOW, arch, runningOp, serveArchives } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/backups',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const section = () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-bk-archives]');
    if (!el || el.querySelector('[data-bk-loading]')) throw new Error('loading');
    return el;
  });

describe('<ArchivesSection>', () => {
  it('empty list and no-match states', async () => {
    const onBackUp = vi.fn();
    serveArchives({ list: [] });
    const { container } = renderPage(<ArchivesSection onBackUp={onBackUp} />);
    let s = await section();
    expect(within(s).getByRole('heading', { level: 2, name: 'Instance archives' })).toBeInTheDocument();
    expect(s).toHaveTextContent("Every archive under the Hub's backups directory, deleted instances' included.");
    // No archive: no filters, the empty state in data-bk-list.
    expect(s.querySelector('[data-bk-filters]')).toBeNull();
    const empty = s.querySelector<HTMLElement>('[data-bk-list] [data-bk-empty]')!;
    expect(within(empty).getByRole('heading', { name: 'No instance backups yet' })).toBeInTheDocument();
    expect(empty).toHaveTextContent('Back up an app here, on its Backups tab, or turn on scheduled backups.');
    await userEvent.click(within(empty).getByRole('button', { name: 'Back up an instance…' }));
    expect(onBackUp).toHaveBeenCalledTimes(1);
    expect(linkHref(within(empty).getByRole('link', { name: 'Turn on scheduled backups' }))).toBe('/settings/?section=servers');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // No match: the filters in words, then Clear the filters.
    serveArchives();
    renderPage(<ArchivesSection />);
    s = await section();
    await waitFor(() => expect(s.querySelector('[data-bk-filters]')).toBeTruthy());
    await userEvent.click(within(s).getByRole('button', { name: 'before restore' }));
    await userEvent.click(within(s).getByRole('checkbox', { name: 'Deleted instances only' }));
    const list = s.querySelector<HTMLElement>('[data-bk-list]')!;
    expect(within(list).getByRole('heading', { name: 'No archive matches the filters' })).toBeInTheDocument();
    expect(list).toHaveTextContent('Reason: before restore · Deleted instances only');
    expect(list.querySelector('[data-bk-table]')).toBeNull();
    await userEvent.click(within(list).getByRole('button', { name: 'Clear the filters' }));
    await waitFor(() => expect(list.querySelectorAll('[data-bk-row]')).toHaveLength(8));
    expect(within(s).getByRole('button', { name: 'before restore' })).toHaveAttribute('aria-pressed', 'false');
    expect(within(s).getByRole('checkbox', { name: 'Deleted instances only' })).not.toBeChecked();
  });

  it('from the empty state, a running backup that ends reads the list again', async () => {
    let over = false;
    const fresh = arch('immich', '2026-12-18T1100', { reason: 'manual' });
    const sent = serveArchives({
      list: () => (over ? [fresh] : []),
      routes: {
        'GET /api/instances/ops': () =>
          json(over ? { immich: { ...runningOp('backup', 'op-bk'), running: false, ok: true } } : { immich: runningOp('backup', 'op-bk') }),
      },
    });
    const client = newQueryClient();
    renderPage(<ArchivesSection />, {}, client);
    const s = await section();
    await waitFor(() => expect(s.querySelector('[data-bk-empty]')).toBeTruthy());
    await waitFor(() => expect(sent.some((r) => r.path === '/api/instances/ops')).toBe(true));
    const reads = () => sent.filter((r) => r.path === '/api/backups').length;
    expect(reads()).toBe(1);

    over = true;
    await act(() => client.invalidateQueries({ queryKey: ['instance-ops'] }));
    await waitFor(() => expect(s.querySelector(`[data-bk-row="${CSS.escape(fresh.archive)}"]`)).toBeTruthy());
    expect(s.querySelector('[data-bk-empty]')).toBeNull();
    expect(reads()).toBe(2);

    // Only ops that can change the archive list: an enable's end reads nothing; an update's does.
    act(() => client.setQueryData(['op-record', 'jellyfin', 'op-en'], ended('op-en', 'enable')));
    await new Promise((r) => setTimeout(r, 20));
    expect(reads()).toBe(2);
    act(() => client.setQueryData(['op-record', 'nextcloud', 'op-up'], ended('op-up', 'update')));
    await waitFor(() => expect(reads()).toBe(3));
    // A database upgrade and a move write archives too.
    act(() => client.setQueryData(['op-record', 'vik', 'op-db'], ended('op-db', 'db_upgrade')));
    await waitFor(() => expect(reads()).toBe(4));
    act(() => client.setQueryData(['op-record', 'grafana', 'op-mv'], ended('op-mv', 'move')));
    await waitFor(() => expect(reads()).toBe(5));
  });

  it('writes are read-only while impersonating; the filters still work', async () => {
    serveArchives({ session: makeSession({ impersonation: IMPERSONATING }) });
    renderPage(<ArchivesSection />);
    const s = await section();
    await waitFor(() => expect(s.querySelectorAll('[data-bk-row]').length).toBe(8));
    expect(within(s).getByText(READ_ONLY_REASON)).toBeInTheDocument();
    for (const b of within(s).getAllByRole('button', { name: /^(Restore here…|Restore as new…|Delete backup )/ })) {
      expect(b).toBeDisabled();
    }
    await userEvent.click(within(s).getByRole('checkbox', { name: 'Deleted instances only' }));
    expect(s.querySelectorAll('[data-bk-row]')).toHaveLength(ARCHIVES.filter((b) => !b.instance_exists).length);
    expect(screen.queryByRole('button', { name: 'Show all' })).toBeNull();
  });
});
