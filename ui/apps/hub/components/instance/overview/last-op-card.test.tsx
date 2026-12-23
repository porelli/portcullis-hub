import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { OpRecord } from '@portcullis/api';
import { LastOpCard } from './last-op-card';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { renderPage, servePage } from '../../../test/instance-render';
import { FAMILY, familyBackups, familyEnableOk, haEnableFailed } from '../../../test/fixtures/instance';
import { shortDate } from '../../../lib/instance/format';
import { json } from '../../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = () => {
  const el = document.querySelector<HTMLElement>('#inst-lastop');
  if (!el) throw new Error('no #inst-lastop');
  return el;
};
/** The card once the session is read (the providers render nothing before). */
const shown = () => waitFor(card);

describe('<LastOpCard>', () => {
  it('last op and newest backup lines; show steps opens the sheet', async () => {
    const sent = servePage({
      lastop: { [FAMILY]: familyEnableOk },
      routes: { [`GET /api/instances/${FAMILY}/op`]: () => json(familyEnableOk) },
    });
    const { container } = renderPage(<LastOpCard id={FAMILY} />);
    await shown();
    expect(within(card()).getByRole('heading', { name: 'Last operation' })).toBeTruthy();
    const line = await waitFor(() => {
      const l = card().querySelector<HTMLElement>('[data-lastop-line]');
      if (!l) throw new Error('no line');
      return l;
    });
    expect(line).toHaveTextContent(/^enableok22 Dec 2026, 07:41show steps$/);
    const backup = await within(card()).findByText(/^Newest backup:/);
    // The first item of the list (the newest), never a later one.
    // "22 Dec 03:00" in 2026 (the year is added in another year: instance-format.test.ts).
    expect(backup).toHaveTextContent(
      'Newest backup: nextcloud-family/2026-12-22T0300.tar.zst · nightly · ' + shortDate(familyBackups[0]!.created_at) + ' · 2.4 GB'
    );
    expect(shortDate(familyBackups[0]!.created_at, new Date(2026, 11, 22))).toBe('22 Dec 03:00');
    expect(within(backup).getByText('nextcloud-family/2026-12-22T0300.tar.zst').className).toContain('font-mono');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    const show = within(card()).getByRole('button', { name: 'show steps' });
    expect(show).toHaveAttribute('data-op-show', FAMILY);
    await userEvent.click(show);
    expect(await screen.findByRole('dialog')).toBeTruthy();
    await waitFor(() =>
      expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=' + familyEnableOk.op_id))).toBe(true)
    );
  });

  it('a failed, rolled-back or running operation says so in words', async () => {
    const rolled: OpRecord = { ...haEnableFailed, rolled_back: true, hint: 'Pick another port under Settings.' };
    servePage({ lastop: { [FAMILY]: rolled } });
    renderPage(<LastOpCard id={FAMILY} />);
    await shown();
    await waitFor(() => expect(card()).toHaveTextContent('failed'));
    expect(card()).toHaveTextContent('rolled back (compose down: containers and network removed, volumes kept)');
    expect(card()).toHaveTextContent('port 8123 is already in use');
    expect(card()).toHaveTextContent('Pick another port under Settings.');
    cleanup();

    const running: OpRecord = { ...familyEnableOk, ok: false, running: true, steps: [{ key: 'start', label: 'Start', state: 'running' }] };
    servePage({ lastop: { [FAMILY]: running } });
    renderPage(<LastOpCard id={FAMILY} />);
    await shown();
    expect(await within(card()).findByRole('button', { name: 'show progress' })).toBeTruthy();
    expect(card().querySelector('[data-lastop-line]')).toHaveTextContent(/^enablerunning/);
  });

  it('no operation and no backups yet', async () => {
    servePage({ backups: { [FAMILY]: [] } });
    renderPage(<LastOpCard id={FAMILY} />);
    await shown();
    expect(await within(card()).findByText('No lifecycle operation recorded.')).toBeTruthy();
    expect(await within(card()).findByText('No backups yet.')).toBeTruthy();
    expect(within(card()).queryByRole('button')).toBeNull();
    cleanup();

    // A list that can't be read says why, next to it.
    servePage({ routes: { [`GET /api/instances/${FAMILY}/backups`]: () => json({ error: 'backups volume not mounted' }, 500) } });
    renderPage(<LastOpCard id={FAMILY} />);
    await shown();
    expect(await within(card()).findByRole('alert')).toHaveTextContent('backups volume not mounted');
  });
});
