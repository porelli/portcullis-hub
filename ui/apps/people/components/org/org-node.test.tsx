/**
 * Plan 9d Task 2: one org chart node: a link to the person, the display
 * name and note as text, the loop's word on the page.
 */
import { describe, it, expect, afterEach, beforeAll, afterAll } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { OrgNode } from './org-node';

const AXE = { rules: { 'color-contrast': { enabled: false } } };

beforeAll(() => {
  process.env.__NEXT_TRAILING_SLASH = '1';
});
afterAll(() => {
  delete process.env.__NEXT_TRAILING_SLASH;
});
afterEach(cleanup);

describe('OrgNode', () => {
  it('opens the person; loop has its word', async () => {
    const r = render(
      <ul>
        <li>
          <OrgNode username="hugo" display="Hugo Lind" note="reports to ines" loop />
        </li>
        <li>
          <OrgNode username="a<b" display="<i>x</i>" />
        </li>
      </ul>
    );
    const hugo = screen.getByRole('link', { name: 'hugo' });
    expect(hugo).toHaveAttribute('href', '/people/?name=hugo');
    expect(hugo).toHaveAttribute('data-act', 'open-user');
    expect(hugo).toHaveAttribute('data-user', 'hugo');
    expect(hugo.style.minHeight).toBe('var(--pc-touch)');
    const li = hugo.closest('li')!;
    expect(li).toHaveTextContent('Hugo Lind');
    expect(li).toHaveTextContent('reports to ines');
    expect(li).toHaveTextContent('manager loop');
    expect(li.querySelector('[title]')).toBeNull();
    // Server text is text.
    const ab = screen.getByRole('link', { name: 'a<b' });
    expect(ab).toHaveAttribute('href', '/people/?name=a%3Cb');
    expect(ab.closest('li')).toHaveTextContent('<i>x</i>');
    expect(r.container.querySelector('i')).toBeNull();
    expect(ab.closest('li')).not.toHaveTextContent('manager loop');
    expect((await axe(r.container, AXE)).violations).toEqual([]);
  });
});
