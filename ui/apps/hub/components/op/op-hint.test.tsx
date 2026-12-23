import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { OpHint } from './op-hint';
import { PORT_HINT } from './test-fixtures';
import { ConfirmProvider } from '@portcullis/ui';
import { LeaveGuardProvider, useLeaveGuard } from '../instance/leave-guard';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
}));

afterEach(() => {
  cleanup();
  push.mockReset();
  document.querySelectorAll('[data-test-ports]').forEach((el) => el.remove());
  vi.restoreAllMocks();
});

const openSettings = () => document.querySelector<HTMLButtonElement>('[data-open-ports]');

describe('<OpHint>', () => {
  it('hint: Open Settings only with hint_action', async () => {
    // The mockup's "port 9980" record: the hint, then Open Settings.
    const { container, rerender } = render(
      <OpHint record={{ hint: PORT_HINT, hint_action: 'ports' }} instance="nextcloud-family" />
    );
    expect(container).toHaveTextContent(PORT_HINT);
    expect(openSettings()).toHaveTextContent('Open Settings');
    expect(openSettings()).toHaveAttribute('data-open-ports', 'nextcloud-family');
    expect((await axe(container, { rules: { 'color-contrast': { enabled: false } } })).violations).toEqual([]);

    // A hint without the action is plain text.
    rerender(<OpHint record={{ hint: 'Try again in a minute.' }} instance="nextcloud-family" />);
    expect(container).toHaveTextContent('Try again in a minute.');
    expect(openSettings()).toBeNull();

    // No instance to open (a batch's inline details): plain text too.
    rerender(<OpHint record={{ hint: PORT_HINT, hint_action: 'ports' }} />);
    expect(container).toHaveTextContent(PORT_HINT);
    expect(openSettings()).toBeNull();

    // No hint: nothing.
    rerender(<OpHint record={{}} instance="nextcloud-family" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('a long hint wraps', () => {
    const long = 'Port 9980 '.repeat(40);
    render(<OpHint record={{ hint: long, hint_action: 'ports' }} instance="nextcloud-family" />);
    const text = screen.getByText(long.trim());
    expect(text.className).toMatch(/overflow-wrap:anywhere/);
  });

  it('Open Settings scrolls to Host ports', async () => {
    const onLeave = vi.fn();
    render(<OpHint record={{ hint: PORT_HINT, hint_action: 'ports' }} instance="nextcloud-family" onLeave={onLeave} />);
    await userEvent.click(openSettings()!);
    expect(onLeave).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/apps/instance/?id=nextcloud-family&tab=settings'));

    // The Settings tab draws its Host ports section a moment later.
    const section = document.createElement('section');
    section.setAttribute('data-ports', '');
    section.setAttribute('data-test-ports', '');
    const scroll = vi.fn();
    section.scrollIntoView = scroll;
    document.body.appendChild(section);
    await waitFor(() => expect(scroll).toHaveBeenCalledTimes(1));
    expect(section).toHaveAttribute('data-opt-flash');
  });

  it('a settings hint opens the Settings tab', async () => {
    const onLeave = vi.fn();
    render(
      <OpHint record={{ hint: 'Set the mail domain first.', hint_action: 'settings' }} instance="gitea" onLeave={onLeave} />
    );
    await userEvent.click(openSettings()!);
    expect(onLeave).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(push).toHaveBeenCalledWith('/apps/instance/?id=gitea&tab=settings'));
  });
});

describe('<OpHint> behind the leave guard', () => {
  it('Stay keeps the sheet open and flashes nothing; Leave closes it and opens Settings', async () => {
    const onLeave = vi.fn();
    function Dirty() {
      useLeaveGuard('label:nextcloud-family', true, 'Nextcloud · Family');
      return null;
    }
    render(
      <ConfirmProvider>
        <LeaveGuardProvider>
          <Dirty />
          <OpHint record={{ hint: PORT_HINT, hint_action: 'ports' }} instance="nextcloud-family" onLeave={onLeave} />
        </LeaveGuardProvider>
      </ConfirmProvider>
    );
    await userEvent.click(openSettings()!);
    await userEvent.click(await screen.findByRole('button', { name: 'Stay' }));
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Stay' })).toBeNull());
    expect(onLeave).not.toHaveBeenCalled();
    expect(push).not.toHaveBeenCalled();

    await userEvent.click(openSettings()!);
    await userEvent.click(await screen.findByRole('button', { name: 'Leave' }));
    await waitFor(() => expect(onLeave).toHaveBeenCalledTimes(1));
    expect(push).toHaveBeenCalledWith('/apps/instance/?id=nextcloud-family&tab=settings');
  });
});
