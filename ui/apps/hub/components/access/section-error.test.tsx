/**
 * Plan 6 Task 6: <SectionError error onRetry what>, one Access read that
 * failed: "The <what> couldn't be loaded: <status> <message>." with Try
 * again, as role="alert".
 */
import { describe, it, expect, vi, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ApiError } from '@portcullis/api';
import { AXE_RULES } from '../../test/test-render';
import { SectionError } from './section-error';

afterEach(cleanup);

describe('<SectionError>', () => {
  it('says what failed with the status, and Try again retries', async () => {
    const onRetry = vi.fn();
    const { container } = render(
      <SectionError what="SSH settings" error={new ApiError('ssh: store down.', 500)} onRetry={onRetry} />
    );
    const alert = screen.getByRole('alert');
    expect(alert.textContent).toContain('The SSH settings couldn’t be loaded: 500 ssh: store down.');
    expect(alert.textContent).not.toContain('down..');
    await userEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('an error without a status shows its message only', () => {
    render(<SectionError what="hosts" error={new Error('Failed to fetch')} onRetry={() => {}} />);
    expect(screen.getByRole('alert').textContent).toContain('The hosts couldn’t be loaded: Failed to fetch.');
  });
});
