import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { SectionError } from './section-error';
import { AXE_RULES } from '../../test/test-render';

afterEach(cleanup);

describe('<SectionError>', () => {
  it('says what failed, that the others still load, and Try again retries', async () => {
    const retry = vi.fn();
    const { container } = render(<SectionError error={new Error('HTTP <502>')} onRetry={retry} />);
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent("Can't be read: HTTP <502>. The other sections still load.");
    expect(alert.querySelector('b')).toBeNull();
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(retry).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('a message ending in a full stop gets no second one', () => {
    render(<SectionError error={new Error('the agent answered 502.')} onRetry={() => {}} />);
    expect(screen.getByRole('alert')).toHaveTextContent("Can't be read: the agent answered 502. The other sections still load.");
  });
});
