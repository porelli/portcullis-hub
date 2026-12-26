/**
 * Plan 9a Task 5: the import results (web/directory.js importResultsHtml).
 * Review Focus 5: the setup links are shown once with Copy and dropped on
 * Done and on pagehide; Done reads the directory again.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { DIRECTORY_KEY } from '@portcullis/ui';
import { ImportResults } from './import-results';
import type { ImportResult } from '../../lib/import';
import { AXE_RULES, renderPeople, serve, stubWide } from '../../test/render-people';
import { newQueryClient } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const URL_ = 'https://setup.example.org/i/Zq8v3vM';
const RESULTS: ImportResult[] = [
  { user: 'zoe', ok: true, invite: { url: URL_, expires_at: '2026-12-29T10:20:00Z' } },
  { user: 'bob', ok: true },
  { user: 'frank', ok: false, error: 'frank is in a permission group: only an admin removes him' },
];

function Harness() {
  const [r, setR] = React.useState<ImportResult[] | null>(RESULTS);
  return r ? <ImportResults file="people.csv" results={r} onDone={() => setR(null)} /> : <p>the list</p>;
}

const holding = () => [...document.querySelectorAll('input')].some((i) => i.value === URL_);

describe('<ImportResults>', () => {
  it('links once with Copy, dropped on Done and pagehide', async () => {
    const writeText = vi.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    serve('alice');
    const client = newQueryClient();
    const inval = vi.spyOn(client, 'invalidateQueries');
    const { container } = renderPeople(<Harness />, client);
    expect(await screen.findByRole('heading', { name: 'Import applied: people.csv' })).toBeInTheDocument();
    expect(screen.getByText('Rows were applied one at a time')).toBeInTheDocument();
    expect(screen.getByRole('note')).toHaveTextContent('Copy the setup links now: they won’t be shown again.');
    const link = screen.getByLabelText('Invite link for zoe') as HTMLInputElement;
    expect(link.id).toBe('pd-inv-0');
    expect(link).toHaveAttribute('readonly');
    expect(link.value).toBe(URL_);
    expect(screen.getByText('expires 29 Dec 2026, 10:20')).toBeInTheDocument();
    const copy = document.querySelector('[data-act="copy-input"]') as HTMLButtonElement;
    expect(copy).toHaveAttribute('data-input', 'pd-inv-0');
    await userEvent.click(copy);
    expect(writeText).toHaveBeenCalledWith(URL_);
    const frank = screen.getByText('frank').closest('tr') as HTMLElement;
    expect(within(frank).getByText('failed')).toBeInTheDocument();
    expect(frank).toHaveTextContent('frank is in a permission group: only an admin removes him');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(await screen.findByText('the list')).toBeInTheDocument();
    expect(holding()).toBe(false);
    expect(inval).toHaveBeenCalledWith({ queryKey: DIRECTORY_KEY });
    cleanup();

    // pagehide drops them too.
    serve('alice');
    renderPeople(<Harness />);
    await screen.findByLabelText('Invite link for zoe');
    expect(holding()).toBe(true);
    await act(async () => {
      window.dispatchEvent(new Event('pagehide'));
    });
    await waitFor(() => expect(holding()).toBe(false));
    expect(screen.getByText('the list')).toBeInTheDocument();
  });
});
