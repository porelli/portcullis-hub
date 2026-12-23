import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { screen, cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { FAMILY } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';
import { NEWEST, Pane, ended, frameBackups, panelOf, rowOf } from './test-helpers';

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

const RESTORE_AS = 'POST /api/instances/restore';

async function openPanel() {
  const row = await rowOf(NEWEST);
  await userEvent.click(within(row).getByRole('button', { name: 'Restore as new…' }));
  const panel = await panelOf(NEWEST);
  const input = panel.querySelector<HTMLInputElement>('#inst-restore-id')!;
  return { panel, input };
}

describe('<RestoreAsPanel>', () => {
  it('restore as new refusal lands at #inst-restore-id', async () => {
    const sent = servePage({
      backups: { [FAMILY]: frameBackups },
      routes: { [RESTORE_AS]: () => json({ error: 'instance nextcloud-copy already exists', field: 'id' }, 409) },
    });
    const { container } = renderPage(<Pane />);
    const { panel, input } = await openPanel();

    // The drawn lines and the field, pre-filled with "<template>-" and focused.
    expect(within(panel).getByText('Restore into a new instance')).toBeInTheDocument();
    for (const line of [
      'Its data, settings, policies and custom override come from the backup.',
      'Templates with fixed hostnames (e.g. a Matrix server name) are refused: restore into the same instance instead.',
    ]) {
      expect(within(panel).getByText(line)).toBeInTheDocument();
    }
    expect(within(panel).getByLabelText('New instance id')).toBe(input);
    expect(input.value).toBe('nextcloud-');
    expect(input).toHaveAttribute('maxlength', '31');
    await waitFor(() => expect(input).toHaveFocus());
    const buttons = within(panel).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['Cancel', 'Restore into the new instance']);
    expect(buttons[1]).toHaveAttribute('data-bk-go-new', NEWEST);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // An invalid id is caught before anything is sent.
    await userEvent.clear(input);
    await userEvent.type(input, 'Nextcloud Copy');
    await userEvent.click(within(panel).getByRole('button', { name: 'Restore into the new instance' }));
    const bad = await within(panel).findByRole('alert');
    expect(bad).toHaveTextContent('the instance id must match ^[a-z][a-z0-9-]{0,30}$');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input.getAttribute('aria-describedby')).toContain(bad.id);
    expect(sent.filter((s) => s.method === 'POST')).toEqual([]);

    // A taken id: the server's field "id" refusal shows under the input; the panel and the value stay.
    await userEvent.clear(input);
    await userEvent.type(input, 'nextcloud-copy');
    await userEvent.click(within(panel).getByRole('button', { name: 'Restore into the new instance' }));
    await waitFor(() =>
      expect(sent.filter((s) => s.method === 'POST')).toEqual([
        expect.objectContaining({ path: '/api/instances/restore', body: { archive: NEWEST, id: 'nextcloud-copy' } }),
      ])
    );
    const taken = await within(panel).findByText('instance nextcloud-copy already exists');
    expect(taken).toHaveAttribute('role', 'alert');
    expect(input.getAttribute('aria-describedby')).toContain(taken.id);
    expect(input.parentElement!.contains(taken) || input.nextElementSibling === taken).toBe(true);
    expect(await panelOf(NEWEST)).toBe(panel);
    expect(input.value).toBe('nextcloud-copy');
    expect(within(panel).getByRole('button', { name: 'Restore into the new instance' })).toBeEnabled();
  });

  it('a refusal about something else shows in the panel, not at the field', async () => {
    servePage({
      backups: { [FAMILY]: frameBackups },
      routes: { [RESTORE_AS]: () => json({ error: 'nextcloud has fixed hostnames: restore into the same instance' }, 400) },
    });
    renderPage(<Pane />);
    const { panel, input } = await openPanel();
    await userEvent.type(input, 'copy');
    await userEvent.click(within(panel).getByRole('button', { name: 'Restore into the new instance' }));
    const alert = await within(panel).findByRole('alert');
    expect(alert).toHaveTextContent('nextcloud has fixed hostnames');
    expect(input).not.toHaveAttribute('aria-invalid', 'true');
  });

  it('restore as new success offers Open <target>', async () => {
    const sent = servePage({
      backups: { [FAMILY]: frameBackups },
      routes: {
        [RESTORE_AS]: () => json({ op_id: 'op-ra', op: 'restore', instance: 'nextcloud-copy', poll: '' }, 202),
        'GET /api/instances/nextcloud-copy/op': () => json(ended('op-ra', 'restore', { result: {} })),
      },
    });
    renderPage(<Pane />);
    const { panel, input } = await openPanel();
    await userEvent.type(input, 'copy');
    await userEvent.click(within(panel).getByRole('button', { name: 'Restore into the new instance' }));
    // The sheet follows the new instance's op.
    await waitFor(() =>
      expect(sent.some((s) => s.path === '/api/instances/nextcloud-copy/op' && s.query.includes('op_id=op-ra'))).toBe(true)
    );
    const p = await panelOf(NEWEST);
    await waitFor(() => expect(p).toHaveTextContent('Restored into nextcloud-copy.'));
    expect(p).not.toHaveTextContent('Pre-restore backup');
    // The sheet is modal: close it, then the page reads again.
    await userEvent.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const open = within(p).getByRole('link', { name: 'Open nextcloud-copy' });
    expect(open).toHaveAttribute('data-open-instance', 'nextcloud-copy');
    expect(linkHref(open)).toBe('/apps/instance/?id=nextcloud-copy');
    expect(await screen.findByText('Restored into nextcloud-copy')).toBeInTheDocument();
  });
});
