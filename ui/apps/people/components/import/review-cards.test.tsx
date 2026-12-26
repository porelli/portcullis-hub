/**
 * Plan 9a Task 5: the review on a phone: one card per row, Edit row… /
 * Fix… opening the full-screen edit-row sheet with each issue under its
 * own field.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/render-people';
import { renderReview } from '../../test/import-kit';

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), prefetch: vi.fn() }),
  usePathname: () => '/',
  useSearchParams: () => new URLSearchParams(''),
}));

beforeEach(() => stubWide(false));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = (cls: string, user: string) =>
  [...document.querySelectorAll(`.pd-imp-cards > .${cls}`)].find(
    (c) => c.querySelector('code')?.textContent === user
  ) as HTMLElement;

describe('<ReviewCards>', () => {
  it('phone cards with Edit row and per-field issues', async () => {
    const { container, held } = renderReview('alice');
    await screen.findByRole('heading', { name: 'Import review: people.csv' });
    expect(document.querySelector('table')).toBeNull();
    const zoe = card('pd-imp-new', 'zoe');
    expect(zoe).toHaveTextContent('new');
    expect(zoe).toHaveTextContent('Zoe Park · zoe@example.org · Oslo · work');
    expect(zoe).toHaveTextContent('gets a setup link');
    const bob = card('pd-imp-changed', 'bob');
    expect(bob.querySelector('p')).toHaveTextContent(
      'City current value: Milan → Lyon · Team current value: family → family|guests'
    );
    const gina = card('pd-imp-changed', 'gina');
    expect(gina).toHaveTextContent('2 problems');
    expect(gina).toHaveTextContent('Problem: email: not an email address');
    const frank = card('pd-imp-missing', 'frank');
    expect(within(frank).getByRole('checkbox', { name: 'Remove frank' })).not.toBeChecked();
    expect(within(bob).getByRole('button', { name: 'Edit row…' })).toBeInTheDocument();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(within(gina).getByRole('button', { name: 'Fix…' }));
    const dlg = await screen.findByRole('dialog', { name: 'Edit row 3' });
    const email = within(dlg).getByLabelText('email') as HTMLInputElement;
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(email).toHaveAttribute('data-on', 'imp-cell');
    expect(email).toHaveAccessibleDescription('Problem: email: not an email address');
    expect(within(dlg).getByLabelText('City')).toHaveAccessibleDescription(
      "Problem: city: “Rome” isn't one of Milan, Lyon, Oslo"
    );
    expect(within(dlg).getByLabelText('Team')).not.toHaveAttribute('aria-invalid');
    expect((await axe(dlg, AXE_RULES)).violations).toEqual([]);
    await userEvent.clear(email);
    await userEvent.type(email, 'gina@example.org');
    await userEvent.click(within(dlg).getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The edit was dispatched: the re-check follows.
    await waitFor(() => expect(held).toHaveLength(1));
    expect(held[0]!.body.rows[2]![2]).toBe('gina@example.org');
  });
});
