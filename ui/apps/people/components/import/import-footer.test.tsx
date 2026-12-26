/**
 * Plan 9a Task 5: the import footer (web/directory.js renderImportFooter,
 * importApply). Review Focus 1: Apply stays disabled while a re-check is
 * pending or a ticked row has an issue, and an answer to an older edit
 * never enables it. Removals ask first; Cancel asks to discard.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/render-people';
import { fixedAnswer, fixedReview, renderReview } from '../../test/import-kit';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const applyBtn = () => document.querySelector('[data-act="imp-apply"]') as HTMLButtonElement;
const why = () => document.querySelector('.pd-imp-foot [role="status"]')?.textContent;

describe('<ImportFooter>', () => {
  it('apply blocked with the reason; a stale answer never enables it', async () => {
    const { container, held, api } = renderReview('alice');
    const email = await screen.findByRole('textbox', { name: 'Row 3 email' });
    expect(applyBtn()).toBeDisabled();
    expect(applyBtn()).toHaveAttribute('aria-disabled', 'true');
    expect(applyBtn()).toHaveTextContent('Apply 3 changes');
    expect(why()).toBe(
      "2 problems to fix first (gina: email: not an email address; gina: city: “Rome” isn't one of Milan, Lyon, Oslo)"
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // An edit: checking at once, the re-check 400 ms after the last edit.
    await userEvent.clear(email);
    await userEvent.type(email, 'gina@example.org');
    expect(why()).toBe('checking your edits…');
    expect(document.querySelector('.pd-effect')).toHaveTextContent('recomputing…');
    expect(held).toHaveLength(0);
    await waitFor(() => expect(held).toHaveLength(1));
    expect(held[0]!.body.rows[2]![2]).toBe('gina@example.org');
    expect(api.writes()[0]!.contentType).toBe('application/json');

    // Another edit before the answer: the first answer is stale.
    const city = screen.getByLabelText('Row 3 city');
    await userEvent.clear(city);
    await userEvent.type(city, 'Oslo');
    await act(async () => held[0]!.release(fixedReview()));
    expect(why()).toBe('checking your edits…');
    expect(applyBtn()).toBeDisabled();
    await waitFor(() => expect(held).toHaveLength(2));
    await act(async () => held[1]!.release(fixedReview()));
    await waitFor(() => expect(applyBtn()).toBeEnabled());
    expect(why()).toBe('');
    expect(applyBtn()).not.toHaveAttribute('aria-disabled');
  });

  it('apply with a removal asks first', async () => {
    const { api } = renderReview(
      'alice',
      {
        'POST /api/directory/import/apply': () =>
          json({
            rows: [
              {
                user: 'zoe',
                ok: true,
                invite: { url: 'https://setup.example.org/i/z', expires_at: '2026-12-29T10:20:00Z' },
              },
              { user: 'bob', ok: true },
              { user: 'gina', ok: true },
              { user: 'frank', ok: false, error: 'frank is in a permission group: only an admin removes him' },
            ],
          }),
      },
      fixedAnswer()
    );
    await screen.findByRole('textbox', { name: 'Row 1 username' });
    await userEvent.click(document.querySelector('[data-key="m:frank"]') as HTMLInputElement);
    expect(applyBtn()).toHaveTextContent('Apply 4 changes');
    await userEvent.click(applyBtn());
    let dlg = await screen.findByRole('dialog', { name: 'Apply also removes 1 person?' });
    expect(dlg).toHaveTextContent('Apply also removes frank from LLDAP and Keycloak. This can’t be undone.');
    expect(within(dlg).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(api.writes()).toEqual([]);

    await userEvent.click(applyBtn());
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Apply and remove 1' }));
    expect(await screen.findByRole('heading', { name: 'Import applied: people.csv' })).toBeInTheDocument();
    const w = api.writes();
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toBe('/api/directory/import/apply');
    const rows = (w[0]!.body as { rows: unknown[] }).rows;
    expect(rows).toEqual([
      {
        user: 'zoe',
        create: true,
        display_name: 'Zoe Park',
        email: 'zoe@example.org',
        attrs: { city: ['Oslo'], team: ['work'] },
      },
      { user: 'bob', attrs: { city: ['Lyon'], team: ['family', 'guests'] } },
      { user: 'gina', email: 'gina.example.org', attrs: { city: ['Rome'] } },
      { user: 'frank', remove: true },
    ]);
    // Not all applied: no success toast, the results say why.
    expect(screen.queryByText('3 of 4 rows applied')).toBeNull();
    expect(screen.getByText('frank is in a permission group: only an admin removes him')).toBeInTheDocument();
  });

  it('cancel asks to discard', async () => {
    const { onClose } = renderReview('alice');
    await screen.findByRole('textbox', { name: 'Row 1 username' });
    const cancel = document.querySelector('[data-act="imp-cancel"]') as HTMLButtonElement;
    await userEvent.click(cancel);
    let dlg = await screen.findByRole('dialog', { name: 'Discard this import review?' });
    expect(dlg).toHaveTextContent('Nothing was changed.');
    expect(within(dlg).getByRole('button', { name: 'Keep reviewing' })).toHaveFocus();
    await userEvent.click(within(dlg).getByRole('button', { name: 'Keep reviewing' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('heading', { name: 'Import review: people.csv' })).toBeInTheDocument();
    await userEvent.click(cancel);
    dlg = await screen.findByRole('dialog');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(1));
  });

  it('while impersonating Apply and add row are disabled; the review reads', async () => {
    renderReview('imp', {}, fixedAnswer());
    await screen.findByRole('heading', { name: 'Import review: people.csv' });
    for (const act of ['imp-apply', 'imp-add']) {
      const b = document.querySelector(`[data-act="${act}"]`) as HTMLButtonElement;
      expect(b).toBeDisabled();
      expect(b).toHaveAttribute('title', READ_ONLY_REASON);
    }
    expect(document.querySelector('[data-act="imp-download"]')).toBeEnabled();
    expect(screen.getByText('1 new · 2 changed · 1 not in file · 3 unchanged (hidden)')).toBeInTheDocument();
  });
});
