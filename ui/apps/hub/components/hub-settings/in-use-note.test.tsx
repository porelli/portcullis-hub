/**
 * Plan 7.0 Task 5: an in_use refusal names its users (Review Focus 3:
 * a hostile id renders as text, never as markup or a link).
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { ApiError } from '@portcullis/api';
import { InUseNote } from './in-use-note';
import { refusalOf } from '../../lib/hub-settings/refusal';
import { AXE_RULES, linkHref } from '../../test/test-render';

afterEach(cleanup);

const HOSTILE = 'x"><img src=x>';

function inUse(by?: { kind: string; id: string }[]) {
  const err = new ApiError('This shared folder is in use.', 409, 'in_use');
  if (by) err.by = by;
  return refusalOf(err);
}

describe('<InUseNote>', () => {
  it('refs as links or text, hostile ids as text', async () => {
    const { container } = render(
      <InUseNote
        refusal={inUse([
          { kind: 'instance', id: 'nextcloud' },
          { kind: 'grant', id: 'g1' },
          { kind: 'instance', id: HOSTILE },
          { kind: 'gadget', id: 'w1' },
        ])}
      />
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('This shared folder is in use.');
    expect(alert.textContent).toContain('Used by:');
    const items = alert.querySelectorAll('li');
    expect(items).toHaveLength(4);

    // Known kinds on Hub routes: links.
    // next/link (in-app navigation); jsdom drops the export's trailing slash.
    expect(linkHref(screen.getByRole('link', { name: /nextcloud/ }))).toBe('/apps/instance/?id=nextcloud');
    expect(linkHref(screen.getByRole('link', { name: /g1/ }))).toBe('/access/?section=ssh&sub=grants');

    // The hostile id: its text, no element, no link.
    expect(items[2]!.textContent).toContain(HOSTILE);
    expect(items[2]!.querySelector('a')).toBeNull();
    expect(container.querySelector('img')).toBeNull();

    // An unknown kind: text only.
    expect(items[3]!.textContent).toContain('w1');
    expect(items[3]!.querySelector('a')).toBeNull();
    expect(screen.getAllByRole('link')).toHaveLength(2);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('no users: just the text', async () => {
    const { container, rerender } = render(<InUseNote refusal={inUse()} />);
    expect(screen.getByRole('alert').textContent).toBe('This shared folder is in use.');
    expect(screen.queryByText('Used by:')).toBeNull();
    rerender(<InUseNote refusal={{ ...inUse(), by: undefined as never }} />);
    expect(screen.getByRole('alert').textContent).toBe('This shared folder is in use.');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
