import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { Toaster } from '@portcullis/ui';
import { MaintenanceWindowForm } from './maintenance-window-form';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() =>
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: query.includes('min-width: 768px'),
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
  }))
);

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function serve(put: () => Response = () => json({ window_start: '03:00', window_end: '05:00', security_days: 7 })) {
  const puts: unknown[] = [];
  mockApi({
    'GET /api/session': () => json(makeSession()),
    'GET /api/settings/updates': () => json({ window_start: '02:00', window_end: '05:00', security_days: 14 }),
    'PUT /api/settings/updates': async (req) => {
      puts.push(await req.json());
      return put();
    },
  });
  return puts;
}

function renderForm() {
  return renderWithSession(
    <>
      <MaintenanceWindowForm />
      <Toaster />
    </>
  );
}

const input = (id: string) => document.querySelector<HTMLInputElement>(id)!;

async function loaded() {
  await waitFor(() => expect(input('#upd-win-start')).toHaveValue('02:00'));
}

async function set(id: string, value: string) {
  await userEvent.clear(input(id));
  if (value) await userEvent.type(input(id), value);
}

describe('<MaintenanceWindowForm>', () => {
  it('window form validates HH:MM and 1–90 and PUTs', async () => {
    const puts = serve();
    renderForm();
    await loaded();
    expect(input('#upd-win-start')).toHaveAttribute('data-upd-win-start');
    expect(input('#upd-win-end')).toHaveAttribute('data-upd-win-end');
    expect(input('#upd-sec-days')).toHaveAttribute('data-upd-sec-days');
    expect(input('#upd-sec-days')).toHaveValue(14);
    expect(screen.getByText('Doctor warns when a security fix waits longer.')).toBeTruthy();
    const save = document.querySelector<HTMLButtonElement>('[data-upd-settings-save]')!;
    expect(save).toHaveTextContent('Save');

    // "3:00": an inline error, no request.
    await set('#upd-win-start', '3:00');
    await userEvent.click(save);
    expect(await screen.findByText('Use HH:MM, 24-hour (for example 03:00).')).toBeTruthy();
    expect(input('#upd-win-start')).toHaveAttribute('aria-invalid', 'true');
    expect(puts).toEqual([]);

    // Days outside 1–90, or not whole: an inline error, no request.
    await set('#upd-win-start', '03:00');
    for (const bad of ['0', '91', '1.5', '']) {
      await set('#upd-sec-days', bad);
      await userEvent.click(save);
      expect(await screen.findByText('A whole number of days, 1 to 90.')).toBeTruthy();
    }
    expect(puts).toEqual([]);

    await set('#upd-sec-days', '7');
    await userEvent.click(save);
    await waitFor(() => expect(puts).toEqual([{ window_start: '03:00', window_end: '05:00', security_days: 7 }]));
    expect(await screen.findByText('Update settings saved')).toBeTruthy();
    expect(screen.queryByText('A whole number of days, 1 to 90.')).toBeNull();
  });

  it('a server error shows inline', async () => {
    serve(() => json({ error: 'window_end must differ from window_start' }, 400));
    renderForm();
    await loaded();
    await userEvent.click(document.querySelector('[data-upd-settings-save]')!);
    expect(await screen.findByRole('alert')).toHaveTextContent('window_end must differ from window_start');
  });
});
