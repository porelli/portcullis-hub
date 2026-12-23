import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { SectionNav } from './section-nav';
import { AXE_RULES } from '../../test/test-render';

afterEach(cleanup);

describe('<SectionNav>', () => {
  it('links each section in place, desktop only', async () => {
    const { container } = render(
      <>
        <SectionNav
          sections={[
            { id: 's-a', title: 'Deliveries' },
            { id: 's-b', title: 'General' },
          ]}
        />
        <section id="s-a">
          <h2 tabIndex={-1}>Deliveries</h2>
        </section>
        <section id="s-b">
          <h2 tabIndex={-1}>General</h2>
        </section>
      </>,
    );
    const nav = screen.getByRole('navigation', { name: 'Settings sections' });
    expect(nav).toHaveClass('hidden', 'md:flex');
    const links = Array.from(nav.querySelectorAll('a'));
    expect(links.map((a) => [a.textContent, a.getAttribute('href')])).toEqual([
      ['Deliveries', '#s-a'],
      ['General', '#s-b'],
    ]);
    const before = window.location.href;
    await userEvent.click(links[1]!);
    // The section's heading has the focus; the URL is the page's own.
    expect(document.activeElement).toBe(document.querySelector('#s-b h2'));
    expect(window.location.href).toBe(before);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('nothing for a single section', () => {
    const { container } = render(<SectionNav sections={[{ id: 'x', title: 'Deliveries' }]} />);
    expect(container).toBeEmptyDOMElement();
  });
});
