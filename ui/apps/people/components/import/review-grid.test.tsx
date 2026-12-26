/**
 * Plan 9a Task 5: the review grid (web/directory.js renderImport's table):
 * ticks and their keys, edits with the edited note, ↺ keep current, the
 * datalists, and issues marking their own cell by field.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/render-people';
import { renderReview } from '../../test/import-kit';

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

// A list field's input (list=) is a combobox: find cells by their label.
const cell = (n: number, col: string) => screen.getByLabelText(`Row ${n} ${col}`) as HTMLInputElement;
const rowOf = (el: Element) => el.closest('tr') as HTMLElement;

describe('<ReviewGrid>', () => {
  it('ticks, edits, keep current, datalists', async () => {
    const { container } = renderReview('alice');
    await screen.findByRole('textbox', { name: 'Row 1 username' });
    expect(screen.getAllByRole('columnheader').map((h) => h.textContent)).toEqual([
      'Apply',
      'username',
      'Status',
      'name',
      'email',
      'City',
      'Team',
    ]);
    const zoe = document.querySelector('[data-on="imp-tick"][data-key="0"]') as HTMLInputElement;
    expect(zoe).toBeChecked();
    expect(zoe).toHaveAccessibleName('Apply zoe');
    expect(within(rowOf(zoe)).getByText('new · gets a setup link')).toBeInTheDocument();
    const frank = document.querySelector('[data-on="imp-tick"][data-key="m:frank"]') as HTMLInputElement;
    expect(frank).not.toBeChecked();
    expect(frank).toHaveAccessibleName('Remove frank');
    expect(rowOf(frank)).toHaveTextContent('tick to remove this person (Frank Ito)');
    await userEvent.click(frank);
    expect(within(rowOf(frank)).getByText('not in file · will be removed').tagName).toBe('B');

    // bob's City: Milan now, Lyon in the file.
    const city = cell(2, 'city');
    expect(city).toHaveAttribute('data-on', 'imp-cell');
    expect(city).toHaveAttribute('list', 'pd-dl-city');
    const td = city.closest('td') as HTMLElement;
    expect(td.querySelector('s')).toHaveTextContent('current value: Milan');
    await userEvent.clear(city);
    await userEvent.type(city, 'Oslo');
    expect(td).toHaveTextContent('(edited; file said Lyon)');
    await userEvent.click(within(td).getByRole('button', { name: 'Keep the current city of bob' }));
    expect(city.value).toBe('Milan');
    expect(td).toHaveTextContent('(kept current; file said Lyon)');
    expect(td.querySelector('[data-act="imp-keep"]')).toBeNull();

    const dl = document.getElementById('pd-dl-city') as HTMLDataListElement | null;
    // The datalists are drawn by <ImportReview>, next to the grid.
    expect([...(dl?.querySelectorAll('option') ?? [])].map((o) => o.value)).toEqual(['Milan', 'Lyon', 'Oslo']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('issues mark their cell by field', async () => {
    renderReview('alice');
    const email = await screen.findByRole('textbox', { name: 'Row 3 email' });
    expect(email).toHaveAttribute('aria-invalid', 'true');
    expect(cell(3, 'city')).toHaveAttribute('aria-invalid', 'true');
    expect(cell(3, 'team')).not.toHaveAttribute('aria-invalid');
    expect(cell(3, 'display_name')).not.toHaveAttribute('aria-invalid');
    expect(email).toHaveAccessibleDescription('Problem: email: not an email address');
    expect(cell(3, 'city')).toHaveAccessibleDescription("Problem: city: “Rome” isn't one of Milan, Lyon, Oslo");
    const prob = rowOf(email).nextElementSibling as HTMLElement;
    expect(prob).toHaveClass('pd-imp-probrow');
    expect(prob.querySelectorAll('[aria-hidden="true"]')).toHaveLength(2);
    expect([...prob.querySelectorAll('[id]')].map((d) => d.textContent)).toEqual([
      '⚠Problem: email: not an email address',
      "⚠Problem: city: “Rome” isn't one of Milan, Lyon, Oslo",
    ]);
  });
});
