/**
 * Plan 7g Task 4: the Template sources card (was index.html's sources
 * section): the table, Sync all with the last sync, then the add form, in
 * the old order; the header status line; each read failing on its own.
 * Review Focus 3: a sync that takes minutes keeps Sync all busy, the status
 * reads "running…", and a failure shows inline while everything is read
 * again. TestSourcesFormsStillWork: the actions keep working after the list
 * re-renders. Impersonation: Add, Sync all and Remove… send nothing.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { act, cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { stubWide } from '../../../test/test-render';
import { SectionStatusLine, SectionStatusProvider } from '../section-status';
import { SourcesSection } from './sources-section';
import { axeClean, deferred, freezeDate, mockLast, reads, renderSources, serveSources, writes } from './test-helpers';

beforeEach(() => {
  stubWide(true);
  freezeDate();
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const q = <T extends Element = HTMLElement>(sel: string) => document.querySelector<T>(sel);
const syncBtn = () => q<HTMLButtonElement>('[data-src-sync]')!;

function renderCard() {
  return renderSources(
    <SectionStatusProvider>
      <SectionStatusLine />
      <SourcesSection />
    </SectionStatusProvider>
  );
}

describe('<SourcesSection>', () => {
  it('one card: the table, the sync block, then the add form; the status line', async () => {
    serveSources();
    const { container } = renderCard();
    const card = await screen.findByRole('region', { name: 'Template sources' });
    expect(card.id).toBe('sources');
    expect(card.textContent).toContain('The git repositories the Marketplace’s templates come from.');
    await waitFor(() => expect(q('#sources-list tr[data-name]')).not.toBeNull());
    await waitFor(() => expect(q('#source-sync-status [data-src-state]')).not.toBeNull());
    const order = ['#sources-list', '[data-src-sync]', '#source-sync-status', '#source-name', '#source-url', '[data-src-add]'].map((s) =>
      q(s)!
    );
    for (let i = 1; i < order.length; i++) {
      expect(order[i - 1]!.compareDocumentPosition(order[i]!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
    expect(card.textContent).toContain('Pulls every repository. The Hub also syncs at every start and on ./portcullis upgrade.');
    await waitFor(() => expect(q('[data-settings-status]')?.textContent).toBe('2 template sources · last sync 22 Dec, 06:00: incomplete'));
    await axeClean(container);
  });

  it('sync all: busy, toast, everything read again; a failure inline', async () => {
    let answer = deferred<Response>();
    const sent = serveSources({ routes: { 'POST /api/sources/sync': () => answer.promise } });
    renderCard();
    await waitFor(() => expect(reads(sent, '/api/sources')).toBe(1));
    await waitFor(() => expect(reads(sent, '/api/sources/sync')).toBe(1));
    expect(syncBtn().textContent).toBe('Sync all sources');

    fireEvent.click(syncBtn());
    await waitFor(() => expect(syncBtn().textContent).toBe('Syncing…'));
    expect(syncBtn().disabled).toBe(true);
    expect(syncBtn().getAttribute('aria-busy')).toBe('true');
    expect(q('#source-sync-status [data-src-state]')!.textContent).toBe('running…');
    // It can't be clicked again.
    fireEvent.click(syncBtn());
    expect(writes(sent)).toEqual([{ method: 'POST', path: '/api/sources/sync', body: {} }]);
    answer.resolve(json({ status: 'synced', last: mockLast({ ok: true, trigger: 'api' }) }));
    await screen.findByText('All sources synced');
    await waitFor(() => expect(syncBtn().textContent).toBe('Sync all sources'));
    await waitFor(() => expect(reads(sent, '/api/sources')).toBe(2));
    await waitFor(() => expect(reads(sent, '/api/sources/sync')).toBe(2));
    expect(q('[data-src-sync-error]')).toBeNull();

    // A failure: inline under the button (role="alert"), never a toast; still read again.
    answer = deferred<Response>();
    fireEvent.click(syncBtn());
    answer.resolve(json({ error: 'a sync is already running' }, 409));
    const err = await waitFor(() => {
      const e = q('[data-src-sync-error]');
      expect(e).not.toBeNull();
      return e!;
    });
    expect(err.getAttribute('role')).toBe('alert');
    expect(err.textContent).toBe('a sync is already running');
    expect(screen.getAllByText('a sync is already running')).toHaveLength(1);
    expect(syncBtn().compareDocumentPosition(err) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await waitFor(() => expect(reads(sent, '/api/sources')).toBe(3));
    await waitFor(() => expect(reads(sent, '/api/sources/sync')).toBe(3));
    expect(syncBtn().disabled).toBe(false);
  });

  it('add, sync and remove still work after the list re-renders', async () => {
    const sent = serveSources({
      routes: {
        'POST /api/sources/add': () => json({ status: 'added' }),
        'POST /api/sources/sync': () => json({ status: 'synced', last: mockLast() }),
        'POST /api/sources/remove': () => json({ status: 'removed' }),
      },
    });
    const { client } = renderCard();
    await waitFor(() => expect(q('[data-src-remove="my-templates"]')).not.toBeNull());
    for (let i = 0; i < 3; i++) {
      await act(() => client.refetchQueries({ queryKey: ['sources'] }));
    }
    await waitFor(() => expect(reads(sent, '/api/sources')).toBe(4));

    fireEvent.change(q('#source-name')!, { target: { value: 'team' } });
    fireEvent.change(q('#source-url')!, { target: { value: 'https://git.example.org/team.git' } });
    fireEvent.click(q('[data-src-add]')!);
    await screen.findByText('Source "team" added');
    fireEvent.click(syncBtn());
    await screen.findByText('All sources synced');
    fireEvent.click(q('[data-src-remove="my-templates"]')!);
    await screen.findByRole('dialog', { name: 'Remove the source my-templates?' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByText('Source "my-templates" removed');
    expect(writes(sent).map((w) => w.path)).toEqual(['/api/sources/add', '/api/sources/sync', '/api/sources/remove']);
  });

  it('a failing read shows its error with Try again in place; the other still renders', async () => {
    let fail = true;
    const sent = serveSources({
      routes: { 'GET /api/sources': () => (fail ? json({ error: 'hub busy' }, 503) : json([])) },
    });
    renderCard();
    const err = await waitFor(() => {
      const e = q('[data-src-load-error="list"]');
      expect(e).not.toBeNull();
      return e!;
    });
    expect(err.getAttribute('role')).toBe('alert');
    expect(err.textContent).toContain('503 hub busy');
    // The sync status still renders.
    await waitFor(() => expect(q('#source-sync-status [data-src-state]')?.textContent).toBe('incomplete'));
    fail = false;
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(q('#no-sources')).not.toBeNull());
    expect(reads(sent, '/api/sources')).toBe(2);
  });

  it('a failing sync read shows its error in place; the list still renders', async () => {
    serveSources({ routes: { 'GET /api/sources/sync': () => json({ error: 'hub busy' }, 503) } });
    renderCard();
    await waitFor(() => expect(q('[data-src-load-error="sync"]')).not.toBeNull());
    expect(q('#sources-list tr[data-name="my-templates"]')).not.toBeNull();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeTruthy();
    await waitFor(() => expect(q('[data-settings-status]')?.textContent).toBe('2 template sources'));
  });

  it('impersonating: Add, Sync all and Remove… are off and send nothing; the lists stay', async () => {
    const sent = serveSources({ impersonating: true });
    renderCard();
    await waitFor(() => expect(q<HTMLButtonElement>('[data-src-sync]')!.disabled).toBe(true));
    expect(q<HTMLButtonElement>('[data-src-add]')!.disabled).toBe(true);
    await waitFor(() => expect(q<HTMLButtonElement>('[data-src-remove="my-templates"]')!.disabled).toBe(true));
    expect(screen.getAllByText('Read-only while impersonating').length).toBeGreaterThan(0);
    fireEvent.click(syncBtn());
    fireEvent.click(q('[data-src-remove="my-templates"]')!);
    fireEvent.submit(q<HTMLInputElement>('#source-name')!.form!);
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(writes(sent)).toEqual([]);
    expect(q('#sources-list tr[data-name="portcullis"]')).not.toBeNull();
    expect(q('#source-sync-status [data-src-state]')).not.toBeNull();
  });
});
