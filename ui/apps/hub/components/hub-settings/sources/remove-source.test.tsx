/**
 * Plan 7g Task 4: removing a source (was index.html removeSource, a
 * window.confirm), from a row's Remove…: "Remove the source <name>?" with
 * the apps it disables, Cancel focused, Remove red. Remove POSTs {name};
 * a refusal stays in the dialog. Review Focus 2: the mail provider's
 * source answers in_use by instance:stalwart, shown with the link to the
 * instance; nothing else happens.
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor } from '@testing-library/react';
import { json } from '../../../../../packages/ui/test/session-fixture';
import { linkHref, stubWide } from '../../../test/test-render';
import { SourcesTable } from './sources-table';
import { axeClean, found, mockLast, mockSources, renderSources, serveSources, source, writes } from './test-helpers';

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const removeOf = (name: string) => document.querySelector<HTMLButtonElement>(`[data-src-remove="${name}"]`)!;

const IN_USE = 'source mail is used by the mail provider: stalwart';

describe('removeSource', () => {
  it('remove asks with the apps it disables; Cancel sends nothing', async () => {
    const sent = serveSources({ routes: { 'POST /api/sources/remove': () => json({ status: 'removed' }) } });
    const list = [...mockSources(), source({ name: 'spare', url: 'https://git.example.org/me/spare.git' })];
    const { baseElement } = renderSources(<SourcesTable list={list} last={mockLast()} />);
    await found('#sources-list');

    fireEvent.click(removeOf('my-templates'));
    const dlg = await screen.findByRole('dialog', { name: 'Remove the source my-templates?' });
    expect(dlg.textContent).toContain('Apps from this source are disabled: recipes, wiki-team. Their data stays.');
    expect([...dlg.querySelectorAll('code')].map((c) => c.textContent)).toEqual(['recipes', 'wiki-team']);
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    const remove = screen.getByRole('button', { name: 'Remove' });
    await waitFor(() => expect(document.activeElement).toBe(cancel));
    expect(remove.className).toContain('bg-danger');
    await axeClean(baseElement);
    fireEvent.click(cancel);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([]);

    // No app from it: the old words.
    fireEvent.click(removeOf('spare'));
    const spare = await screen.findByRole('dialog', { name: 'Remove the source spare?' });
    expect(spare.textContent).toContain('Apps from this source will be disabled.');
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await screen.findByText('Source "spare" removed');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(writes(sent)).toEqual([{ method: 'POST', path: '/api/sources/remove', body: { name: 'spare' } }]);
  });

  it("the mail provider's source is refused in the dialog", async () => {
    const sent = serveSources({
      routes: {
        'POST /api/sources/remove': () =>
          new Response(JSON.stringify({ error: IN_USE }), {
            status: 409,
            headers: {
              'Content-Type': 'application/json',
              'X-Portcullis-Error-Kind': 'in_use',
              'X-Portcullis-Error-By': 'instance:stalwart',
            },
          }),
      },
    });
    const list = [mockSources()[0]!, source({ name: 'mail', url: 'https://git.example.org/mail.git', apps: ['stalwart'] })];
    const { baseElement } = renderSources(<SourcesTable list={list} last={mockLast()} />);
    await found('#sources-list');
    fireEvent.click(removeOf('mail'));
    await screen.findByRole('dialog', { name: 'Remove the source mail?' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    const note = await waitFor(() => {
      const n = document.querySelector<HTMLElement>('[role="dialog"] [data-in-use]');
      expect(n).not.toBeNull();
      return n!;
    });
    expect(note.textContent).toContain(IN_USE);
    expect(linkHref(note.querySelector('a')!)).toBe('/apps/instance/?id=stalwart');
    // The dialog stays, with one alert; nothing else was sent; no success toast.
    expect(screen.getByRole('dialog', { name: 'Remove the source mail?' })).toBeTruthy();
    expect(baseElement.querySelectorAll('[role="dialog"] [role="alert"]')).toHaveLength(1);
    expect(writes(sent)).toEqual([{ method: 'POST', path: '/api/sources/remove', body: { name: 'mail' } }]);
    expect(screen.queryByText('Source "mail" removed')).toBeNull();
    expect(screen.getByRole('button', { name: 'Remove' })).not.toBeDisabled();
    await axeClean(baseElement);
    // The link closes the dialog before it navigates.
    fireEvent.click(note.querySelector('a')!);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('any other refusal shows its text and keeps the dialog', async () => {
    serveSources({ routes: { 'POST /api/sources/remove': () => json({ error: 'source busy: try again' }, 409) } });
    renderSources(<SourcesTable list={mockSources()} last={mockLast()} />);
    await found('#sources-list');
    fireEvent.click(removeOf('my-templates'));
    await screen.findByRole('dialog', { name: 'Remove the source my-templates?' });
    fireEvent.click(screen.getByRole('button', { name: 'Remove' }));
    await waitFor(() => expect(document.querySelector('[role="dialog"] [role="alert"]')?.textContent).toBe('source busy: try again'));
    expect(screen.getByRole('dialog')).toBeTruthy();
  });
});
