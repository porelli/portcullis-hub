/**
 * Plan 7d Task 5: <GroupsInput> (the domains' free-text groups field, ruling
 * 7: no picker): commas to chips (as text) to a trimmed array; ✕ on a chip
 * removes that name.
 */
import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { GroupsInput, splitGroups } from './groups-input';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

function Harness({ initial, onChange }: { initial: string[]; onChange: (g: string[]) => void }) {
  const [v, setV] = React.useState(initial);
  return (
    <GroupsInput
      value={v}
      aria-label="Groups"
      placeholder="nobody (added domain)"
      onChange={(g) => {
        setV(g);
        onChange(g);
      }}
    />
  );
}

describe('<GroupsInput>', () => {
  it('commas to chips to an array', async () => {
    expect(splitGroups(' a, ,b ,, c ')).toEqual(['a', 'b', 'c']);
    expect(splitGroups('')).toEqual([]);

    const onChange = vi.fn();
    const { container } = render(<Harness initial={['team_b<x>']} onChange={onChange} />);
    const input = screen.getByRole('textbox', { name: 'Groups' });
    expect(input).toHaveAttribute('data-mail-groups');
    expect(input).toHaveAttribute('placeholder', 'nobody (added domain)');
    expect(input).toHaveValue('team_b<x>');
    // The hostile name is a chip of text, never markup.
    const chips = container.querySelector('[data-mail-group-chips]')!;
    expect(within(chips as HTMLElement).getByText('team_b<x>')).toBeTruthy();
    expect(chips.innerHTML).not.toContain('<x>');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.clear(input);
    await userEvent.type(input, 'family, kids,, staff ,');
    // The trailing comma is kept in the field while typing.
    expect(input).toHaveValue('family, kids,, staff ,');
    expect(onChange).toHaveBeenLastCalledWith(['family', 'kids', 'staff']);
    expect(
      Array.from(container.querySelectorAll('[data-mail-group-chip]')).map((c) =>
        c.getAttribute('data-mail-group-chip')
      )
    ).toEqual(['family', 'kids', 'staff']);

    // ✕ on a chip removes that name.
    await userEvent.click(screen.getByRole('button', { name: 'Remove kids' }));
    expect(onChange).toHaveBeenLastCalledWith(['family', 'staff']);
    expect(input).toHaveValue('family, staff');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('disabled: no chip removal', () => {
    render(<GroupsInput value={['a']} onChange={() => {}} placeholder="" aria-label="Groups" disabled />);
    expect(screen.getByRole('textbox', { name: 'Groups' })).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Remove a' })).toBeDisabled();
  });
});
