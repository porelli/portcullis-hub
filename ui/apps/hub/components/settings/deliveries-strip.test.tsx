import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import * as React from 'react';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { UnitResult } from '@portcullis/api';
import { READ_ONLY_REASON } from '@portcullis/ui';
import { DeliveriesStrip, type DeliveriesStripProps, unitLabel } from './deliveries-strip';
import { renderEditor, serveEditors } from '../../test/editor-render';
import { AXE_RULES } from '../../test/test-render';
import { IMPERSONATING, makeSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => {
  // Now is the fixtures' day: short dates drop the year only in now's year,
  // so the real clock must not decide.
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date('2026-12-22T12:00:00Z'));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const unit = (u: string, o: Partial<UnitResult> = {}): UnitResult => ({ unit: u, ok: true, at: '2026-12-21T18:02:00', ...o });

/** The mockup's four units. */
const units: Record<string, UnitResult> = {
  'env:file': unit('env:file'),
  'file:smb.conf': unit('file:smb.conf', { message: '3 shares' }),
  'hook:sync-users': unit('hook:sync-users', { ok: false, error: 'smbpasswd: user “lea” has no Unix account yet', at: '2026-12-22T07:40:00' }),
  reload: unit('reload', { skipped: 'unchanged', at: '2026-12-22T07:40:00' }),
};

/** The strip under the session (rendered once it is read). */
async function mount(p: DeliveriesStripProps) {
  const r = renderEditor(<DeliveriesStrip {...p} />);
  const strip = await waitFor(() => {
    const s = r.container.querySelector<HTMLElement>('[data-ps-strip]');
    if (!s) throw new Error('no strip');
    return s;
  });
  return { ...r, strip };
}

describe('<DeliveriesStrip>', () => {
  it('unit labels are the old words', () => {
    expect(unitLabel('env:file')).toBe('Environment (.env, read when the app starts)');
    expect(unitLabel('env:values')).toBe('Environment values written empty');
    expect(unitLabel('file:smb.conf')).toBe('Data file smb.conf');
    expect(unitLabel('hook:sync-users')).toBe('Hook sync-users');
    expect(unitLabel('claim:quota')).toBe('Sign-in claim quota');
    expect(unitLabel('headers')).toBe('Request headers');
    expect(unitLabel('restart')).toBe('Restart');
    expect(unitLabel('other:x')).toBe('other:x');
  });

  it('renders the units with their results and times, and Retry', async () => {
    serveEditors();
    const onRetry = vi.fn();
    const { container, strip } = await mount({ deliveries: { units, pending: true, trigger: 'settings saved' }, onRetry });
    expect(strip).toHaveTextContent('Deliveries· a run is queued (settings saved)');
    const rows = Array.from(strip.querySelectorAll('[data-unit]'));
    // Sorted by unit name.
    expect(rows.map((r) => r.getAttribute('data-unit'))).toEqual(['env:file', 'file:smb.conf', 'hook:sync-users', 'reload']);
    expect(rows.map((r) => r.textContent)).toEqual([
      'Environment (.env, read when the app starts)last applied21 Dec 18:02',
      'Data file smb.conflast applied: 3 shares21 Dec 18:02',
      'Hook sync-usersfailed: smbpasswd: user “lea” has no Unix account yet22 Dec 07:40',
      'Reloadunchanged: nothing new to deliver22 Dec 07:40',
    ]);
    const retry = screen.getByRole('button', { name: 'Retry' });
    expect(retry).toHaveAttribute('data-action', 'retry');
    await userEvent.click(retry);
    expect(onRetry).toHaveBeenCalledTimes(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('nothing delivered, retrying, a refused retry inline, and read-only', async () => {
    serveEditors({}, makeSession({ impersonation: IMPERSONATING }));
    let { strip } = await mount({ deliveries: { units: {}, pending: false }, onRetry: () => {} });
    expect(strip).toHaveTextContent('Nothing delivered yet.');
    expect(strip).not.toHaveTextContent('a run is queued');
    const retry = await screen.findByRole('button', { name: 'Retry' });
    expect(retry).toBeDisabled();
    expect(retry).toHaveAttribute('title', READ_ONLY_REASON);
    cleanup();
    ({ strip } = await mount({ deliveries: { units: {}, pending: false }, retrying: true, error: 'Error 500: boom', onRetry: () => {} }));
    expect(screen.getByRole('button', { name: 'Retrying…' })).toBeDisabled();
    expect(screen.getByRole('alert')).toHaveTextContent('Error 500: boom');
  });
});
