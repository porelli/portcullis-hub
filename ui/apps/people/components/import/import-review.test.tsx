/**
 * Plan 9a Task 5: Import CSV's upload and the review's head (web/directory.js
 * importUpload, renderImport, importDownload): the 5 MB cap, the one
 * multipart write, the counts, ignored columns, the Show filters, and the
 * download (Review Focus 4: formula cells neutralised).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { DIRECTORY_KEY } from '@portcullis/ui';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { PeopleList } from '../list/people-list';
import { directory, importAnswer } from '../../test/people-data';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';
import { renderReview } from '../../test/import-kit';
import { json } from '../../../../packages/ui/test/session-fixture';
import { api as client } from '@portcullis/api';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  history.replaceState(null, '', '/');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const shownUsers = () =>
  [...document.querySelectorAll('tbody tr')]
    .map(
      (tr) =>
        (tr.querySelector('input[aria-label$=" username"]') as HTMLInputElement | null)?.value ??
        tr.querySelector('code')?.textContent
    )
    .filter(Boolean);

describe('<ImportReview>', () => {
  it('upload, the counts, ignored columns, filters', async () => {
    let dirDown = false;
    const api = serve('alice', {
      'POST /api/directory/import/review': () => json(importAnswer()),
      'GET /api/directory': () => (dirDown ? json({ error: 'LLDAP is down' }, 503) : json(directory())),
    });
    const { container, client: qc } = renderPeople(<PeopleList />);
    await screen.findByRole('searchbox', { name: 'Search people' });
    const input = document.querySelector('input.pd-import-file') as HTMLInputElement;
    expect(input).toHaveAttribute('accept', '.csv,text/csv');

    // Over 5 MB: said inline, nothing sent.
    const big = new File(['x'], 'big.csv', { type: 'text/csv' });
    Object.defineProperty(big, 'size', { value: 6 * 1024 * 1024 });
    await userEvent.upload(input, big);
    expect(await screen.findByRole('alert')).toHaveTextContent('CSV file too large (max 5 MB)');
    expect(api.writes()).toEqual([]);

    // The one multipart write. (Vitest's fetch can't read a jsdom File's
    // bytes, so the client call is spied on here; the e2e sends it for real.)
    const post = vi.spyOn(client, 'POST').mockImplementation((async () => ({
      data: importAnswer(),
      response: new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } }),
    })) as never);
    const csv = new File(['username\nzoe\n'], 'people.csv', { type: 'text/csv' });
    await userEvent.upload(input, csv);
    expect(await screen.findByRole('heading', { name: 'Import review: people.csv' })).toBeInTheDocument();
    expect(post).toHaveBeenCalledTimes(1);
    const [path, opts] = post.mock.calls[0] as unknown as [
      string,
      { body: FormData; bodySerializer: (b: unknown) => unknown; headers?: unknown },
    ];
    expect(path).toBe('/api/directory/import/review');
    expect(opts.body).toBeInstanceOf(FormData);
    expect((opts.body.get('file') as File).name).toBe('people.csv');
    // Sent as the FormData itself: the browser writes multipart/form-data with its boundary.
    expect(opts.bodySerializer(opts.body)).toBe(opts.body);
    expect(opts.headers).toBeUndefined();
    post.mockRestore();
    expect(location.pathname + location.search).toBe('/?import=1');
    expect(screen.getByRole('navigation', { name: 'Breadcrumb' })).toHaveTextContent('People › Import');
    expect(screen.getByText('1 new · 2 changed · 1 not in file · 3 unchanged (hidden)')).toBeInTheDocument();
    expect(screen.getByText(/^Uploading changed nothing yet\./)).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Ignored columns (not a field): shoe_size');
    expect(shownUsers()).toEqual(['zoe', 'bob', 'gina', 'frank']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // The filter, and the Show boxes.
    const show = within(screen.getByRole('group', { name: 'Show rows' }));
    expect(show.getByRole('checkbox', { name: 'unchanged' })).not.toBeChecked();
    expect(document.querySelector('#pd-imp-q')).toHaveAttribute('data-on', 'imp-q');
    await userEvent.type(screen.getByRole('searchbox', { name: 'Filter rows' }), 'bo');
    expect(shownUsers()).toEqual(['bob']);
    await userEvent.clear(screen.getByRole('searchbox', { name: 'Filter rows' }));
    await userEvent.click(show.getByRole('checkbox', { name: 'changed' }));
    expect(shownUsers()).toEqual(['zoe', 'frank']);
    await userEvent.click(show.getByRole('checkbox', { name: 'unchanged' }));
    expect(shownUsers()).toEqual(['zoe', 'alice', 'carol', 'dana', 'frank']);
    expect(document.querySelector('[data-on="imp-show"][value="missing"]')).toBeChecked();
    expect(document.querySelector('.pd-effect')).toHaveTextContent(
      'Effect on rule-based groups: office_milan +0 added · users_nextcloud-family +0 added −1 removed'
    );

    // A later directory read that fails never drops the review.
    dirDown = true;
    await act(async () => {
      await qc.invalidateQueries({ queryKey: DIRECTORY_KEY });
    });
    expect(screen.getByRole('heading', { name: 'Import review: people.csv' })).toBeInTheDocument();
    expect(screen.queryByText('The directory is temporarily unavailable')).toBeNull();
  });

  it('download neutralises formulas', async () => {
    const made: Blob[] = [];
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL: vi.fn((b: Blob) => (made.push(b), 'blob:x')), revokeObjectURL: vi.fn() })
    );
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const { held } = renderReview('alice');
    const name = await screen.findByRole('textbox', { name: 'Row 1 display_name' });
    await userEvent.clear(name);
    await userEvent.type(name, '=HYPERLINK("x")');
    await userEvent.click(screen.getByRole('button', { name: 'Download CSV' }));
    expect(click).toHaveBeenCalledTimes(1);
    const a = click.mock.contexts[0] as HTMLAnchorElement;
    expect(a.download).toBe('people-reviewed.csv');
    const bytes = new Uint8Array(await made[0]!.arrayBuffer());
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]); // the BOM
    const text = new TextDecoder().decode(bytes);
    expect(text.split('\r\n')[1]).toBe('"zoe","\'=HYPERLINK(""x"")","zoe@example.org","Oslo","work"');
    expect(made[0]!.type).toBe('text/csv;charset=utf-8');
    await waitFor(() => expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:x'));
    expect(held.length).toBeLessThanOrEqual(1);
  });
});
