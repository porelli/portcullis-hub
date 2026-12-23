import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';
import { BEFORE_UPDATE, OP, Pane, ended, frameBackups, panelOf, rowOf } from './test-helpers';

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

const PRE = `${FAMILY}/2026-12-23T0901.tar.zst`;
const RESTORE = `POST /api/instances/${FAMILY}/restore`;

describe('<RestorePanel>', () => {
  it('restore here posts {archive} and opens the sheet', async () => {
    const sent = servePage({
      backups: { [FAMILY]: frameBackups },
      routes: {
        [RESTORE]: () => json({ op_id: 'op-rs', op: 'restore', instance: FAMILY, poll: '' }, 202),
        [OP]: () =>
          json(ended('op-rs', 'restore', { result: { pre_restore_backup: PRE }, warnings: ['office: start took 40 s'] })),
      },
    });
    const { container } = renderPage(<Pane />);
    const row = await rowOf(BEFORE_UPDATE);
    await userEvent.click(within(row).getByRole('button', { name: 'Restore here…' }));
    const panel = await panelOf(BEFORE_UPDATE);

    // The drawn words.
    expect(panel.querySelector('[data-bk-title]')?.textContent).toBe(`Restore ${BEFORE_UPDATE} into ${FAMILY}?`);
    for (const line of [
      "Its volumes, env, custom override, settings and policies are replaced by the backup's (volumes the backup lacks are emptied).",
      'Its current hostnames and label are kept.',
      'A pre-restore backup is taken first (the instance is stopped); if any step fails it is put back.',
      'An enabled instance is started again afterwards.',
    ]) {
      expect(within(panel).getByText(line)).toBeInTheDocument();
    }
    // Cancel comes first and has the focus; the replace button is red.
    const buttons = within(panel).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', `Replace the data of ${FAMILY}`]);
    await waitFor(() => expect(buttons[0]).toHaveFocus());
    const go = buttons[1]!;
    expect(go).toHaveAttribute('data-bk-go-same', BEFORE_UPDATE);
    expect(go.className).toContain('bg-danger');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(go);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'POST')).toEqual([
        expect.objectContaining({ path: `/api/instances/${FAMILY}/restore`, body: { archive: BEFORE_UPDATE } }),
      ])
    );
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    await waitFor(() => expect(sent.some((s) => s.path === `/api/instances/${FAMILY}/op` && s.query.includes('op_id=op-rs'))).toBe(true));

    // The outcome, its warnings, and the toast.
    const p = await panelOf(BEFORE_UPDATE);
    await waitFor(() => expect(p).toHaveTextContent(`Restored into ${FAMILY}. Pre-restore backup: ${PRE}.`));
    expect(within(p).getByText('office: start took 40 s')).toBeInTheDocument();
    expect(within(p).queryByRole('link', { name: /^Open/ })).toBeNull();
    expect(await screen.findByText(`Restored into ${FAMILY}`)).toBeInTheDocument();
  });

  it('a refused restore is inline and the buttons work again', async () => {
    const sent = servePage({
      backups: { [FAMILY]: frameBackups },
      routes: { [RESTORE]: () => json({ error: 'nextcloud-family is busy' }, 409) },
    });
    renderPage(<Pane />);
    const row = await rowOf(BEFORE_UPDATE);
    await userEvent.click(within(row).getByRole('button', { name: 'Restore here…' }));
    const panel = await panelOf(BEFORE_UPDATE);
    await userEvent.click(within(panel).getByRole('button', { name: `Replace the data of ${FAMILY}` }));
    expect(await within(panel).findByRole('alert')).toHaveTextContent('nextcloud-family is busy');
    expect(within(panel).getByRole('button', { name: `Replace the data of ${FAMILY}` })).toBeEnabled();
    expect(sent.filter((s) => s.path.endsWith('/op'))).toEqual([]);
  });
});
