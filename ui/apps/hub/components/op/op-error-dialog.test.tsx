import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { ApiError } from '@portcullis/api';
import { OpErrorDialogHost, hasOpError, showOpError } from './op-error-dialog';
import { InstanceActions } from '../apps/instance-actions';
import { fixtureInstance } from '../../test/fixtures/apps';
import { renderApps, serveApps, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';

const push = vi.fn();
vi.mock('next/navigation', () => ({
  useRouter: () => ({ push, replace: vi.fn(), prefetch: vi.fn() }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  push.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const NO_CONTRAST = { rules: { 'color-contrast': { enabled: false } } };

/** The op-panel.html frame: homeassistant's enable failed on port 8123. */
function haError(): ApiError {
  return new ApiError('Bind for 0.0.0.0:8123 failed: port is already allocated', 500, undefined, undefined, undefined, {
    op: 'enable',
    output: 'Error response from daemon: driver failed programming external connectivity…',
    hint: 'Port 8123 is used by another app.',
    hint_action: 'ports',
    rolled_back: true,
  });
}

function Trigger({ err }: { err: ApiError }) {
  return (
    <button type="button" data-failing="" onClick={() => showOpError(err, 'homeassistant')}>
      Enable
    </button>
  );
}

describe('<OpErrorDialogHost> / showOpError', () => {
  it('op error dialog shows error, hint with Open Settings, output, Close', async () => {
    const { baseElement } = render(
      <>
        <Trigger err={haError()} />
        <OpErrorDialogHost />
      </>
    );
    await userEvent.click(screen.getByRole('button', { name: 'Enable' }));
    const dialog = await screen.findByRole('dialog', { name: 'homeassistant: enable failed' });
    expect(dialog.id).toBe('op-modal');
    expect(document.getElementById('op-modal-title')).toHaveTextContent('homeassistant: enable failed');
    const body = document.getElementById('op-modal-body')!;
    expect(body).toHaveTextContent(
      'Bind for 0.0.0.0:8123 failed: port is already allocated — rolled back: the previous state was put back.'
    );
    expect(body).toHaveTextContent('Port 8123 is used by another app.');
    const open = body.querySelector('[data-open-ports="homeassistant"]')!;
    expect(open).toHaveTextContent('Open Settings');
    const details = body.querySelector('details')!;
    expect(details.querySelector('summary')).toHaveTextContent('Output');
    expect(details.querySelector('pre')).toHaveTextContent('driver failed programming external connectivity');
    const actions = document.getElementById('op-modal-actions')!;
    const close = actions.querySelector<HTMLButtonElement>('[data-op-error-close]')!;
    expect(close).toHaveTextContent('Close');
    expect((await axe(baseElement, NO_CONTRAST)).violations).toEqual([]);

    // Open Settings closes the dialog and opens the Settings tab.
    await userEvent.click(open);
    await waitFor(() => expect(document.getElementById('op-modal')).toBeNull());
    await waitFor(() => expect(push).toHaveBeenCalledWith('/apps/instance/?id=homeassistant&tab=settings'));
  });

  it('Close returns focus to the button that failed', async () => {
    render(
      <>
        <Trigger err={new ApiError('compose up failed', 500, undefined, undefined, undefined, { op: 'restart' })} />
        <OpErrorDialogHost />
      </>
    );
    const failing = screen.getByRole('button', { name: 'Enable' });
    await userEvent.click(failing);
    const dialog = await screen.findByRole('dialog', { name: 'homeassistant: restart failed' });
    // Neither a hint nor an output: just the error.
    expect(dialog.querySelector('[data-open-ports]')).toBeNull();
    expect(dialog.querySelector('details')).toBeNull();
    const close = document.querySelector<HTMLButtonElement>('[data-op-error-close]')!;
    await waitFor(() => expect(close).toHaveFocus());
    await userEvent.click(close);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(failing).toHaveFocus();
  });

  it('hasOpError: only an ApiError naming its op', () => {
    expect(hasOpError(haError())).toBe(true);
    expect(hasOpError(new ApiError('refused', 409))).toBe(false);
    expect(hasOpError(new Error('boom'))).toBe(false);
  });

  it('an error without op stays inline', async () => {
    const vault = fixtureInstance('vaultwarden');
    const refuse = (body: Record<string, unknown>) => ({
      'GET /api/instances/vaultwarden/settings': () => json({ error: 'boom' }, 500),
      'POST /api/templates/enable': () => json(body, 409),
    });

    // A plain refusal: the inline alert, no dialog.
    serveApps(refuse({ error: 'another operation runs' }));
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('another operation runs');
    expect(document.getElementById('op-modal')).toBeNull();
    cleanup();

    // An OpError (it names its op): the dialog, no inline alert.
    serveApps(refuse({ error: 'compose up failed', op: 'enable', output: 'exit 1', hint: 'Port 80 is taken.', hint_action: 'ports' }));
    renderApps(<InstanceActions inst={vault} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Enable' }));
    expect(await screen.findByRole('dialog', { name: 'vaultwarden: enable failed' })).toBeTruthy();
    expect(document.querySelector('[data-inst-act] [role="alert"]')).toBeNull();
    expect(document.querySelector('[data-open-ports="vaultwarden"]')).toBeTruthy();
  });
});
