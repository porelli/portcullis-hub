import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { CategoryChips, FilterChips, NO_FILTERS } from './mkt-chips';
import { AXE_RULES } from '../../test/test-render';

afterEach(cleanup);

const CATS = [
  { slug: 'files', label: 'Files & documents', count: 3 },
  { slug: 'mail', label: 'Mail', count: 0 },
];

describe('mkt chips', () => {
  it('category chips: All first, counts, one pressed, 44 px', async () => {
    const onChange = vi.fn();
    const { container } = render(<CategoryChips cats={CATS} total={3} value="" onChange={onChange} />);
    const group = screen.getByRole('group', { name: 'Categories' });
    const chips = Array.from(group.querySelectorAll<HTMLButtonElement>('[data-mkt-cat]'));
    expect(chips.map((c) => c.getAttribute('data-mkt-cat'))).toEqual(['', 'files', 'mail']);
    expect(chips.map((c) => c.textContent)).toEqual(['All 3', 'Files & documents 3', 'Mail 0']);
    expect(chips.map((c) => c.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false']);
    expect(chips[1]!.style.minHeight).toBe('var(--pc-touch)');
    await userEvent.click(chips[2]!);
    expect(onChange).toHaveBeenCalledWith('mail');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('filter chips: the six labels, any number pressed, Works here hidden without compat', async () => {
    const onToggle = vi.fn();
    const { rerender, container } = render(
      <FilterChips value={{ ...NO_FILTERS, sso: true, installed: true }} onToggle={onToggle} withCompat />
    );
    const group = screen.getByRole('group', { name: 'Filters' });
    const chips = Array.from(group.querySelectorAll<HTMLButtonElement>('[data-mkt-toggle]'));
    expect(chips.map((c) => [c.getAttribute('data-mkt-toggle'), c.textContent, c.getAttribute('aria-pressed')])).toEqual([
      ['works', 'Works here', 'false'],
      ['sso', 'SSO', 'true'],
      ['ai', 'AI', 'false'],
      ['multi', 'Multi-instance', 'false'],
      ['noweb', 'No web page', 'false'],
      ['installed', 'Installed', 'true'],
    ]);
    await userEvent.click(chips[2]!);
    expect(onToggle).toHaveBeenCalledWith('ai');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    rerender(<FilterChips value={NO_FILTERS} onToggle={onToggle} withCompat={false} />);
    expect(document.querySelector('[data-mkt-toggle="works"]')).toBeNull();
  });
});
