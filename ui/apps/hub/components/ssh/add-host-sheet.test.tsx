/**
 * Plan 6 Task 7: <AddHostSheet> (was ssh.js's inline Add a host form and
 * fresh('host')): the fields, Managed / Unmanaged, the fresh note; Add host
 * opens the sign-in popup inside the click, then POSTs with the proof; a
 * managed answer shows the code once.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS } from '../access/slots';
import { AddHostSheet } from './add-host-sheet';
import { fakePopup, renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const CODE = 'pcenr1.build-2.8f3kQ2vR7wXbN1mZ4tY6uP0sLd9hJc5aE2iGo7Ue.k3V';

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ onOpenChange }: { onOpenChange?: (o: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <AddHostSheet
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        onOpenChange?.(o);
      }}
      params={EMPTY_PARAMS}
      go={() => {}}
    />
  );
}

async function fill(sheet: HTMLElement, id: string) {
  const idField = sheet.querySelector<HTMLInputElement>('input[data-ssh-new-host]')!;
  await userEvent.type(idField, id);
  return idField;
}

describe('<AddHostSheet>', () => {
  it('add host opens the popup in the click, then shows the code', async () => {
    const { open, answer } = fakePopup();
    const sent = serveSSH({ 'POST /api/ssh/hosts': () => json({ id: 'build-2', code: CODE }) });
    const onOpenChange = vi.fn();
    const { baseElement, client } = renderSSH(<Harness onOpenChange={onOpenChange} />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a host' });
    expect(sheet.textContent).toContain("Lowercase letters, digits and dashes. It can't change later.");
    expect(sheet.textContent).toContain('Comma separated. They go into the host certificate.');
    expect(sheet.textContent).toContain('Optional, comma separated.');
    expect(sheet.textContent).toContain('The groups decide who can reach it, through grants.');
    expect(sheet.textContent).toContain(
      'Enrolled once with a one-time code, then kept current: accounts, keys, revocations and the host certificate.'
    );
    expect(sheet.textContent).toContain(
      "Trusts the CA with the host group's portcullis host trust command and never reports back."
    );
    expect(sheet.textContent).toContain(
      'Adding a host needs a fresh sign-in. The sign-in window opens when you click Add host.'
    );
    const managed = within(sheet).getByRole('radio', { name: /Managed \(recommended\)/ }) as HTMLInputElement;
    expect(managed.checked).toBe(true);
    const groups = await waitFor(() => {
      const boxes = within(sheet).getAllByRole('checkbox');
      if (boxes.length !== 3) throw new Error('groups not loaded');
      return boxes;
    });
    expect(groups.map((b) => b.getAttribute('value'))).toEqual(['web', 'db', 'lab']);
    expect(within(sheet).getByRole('checkbox', { name: 'lab — Lab machines' })).toBeTruthy();

    const idField = await fill(sheet, 'build-2');
    expect(within(sheet).getByLabelText('Id')).toBe(idField);
    await userEvent.type(within(sheet).getByLabelText('Names'), 'build-2.lan, build-2.example.org');
    await userEvent.type(within(sheet).getByLabelText('Addresses'), '192.0.2.30 192.0.2.31');
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'lab — Lab machines' }));
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'web — Web servers' }));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);

    fireEvent.click(within(sheet).getByRole('button', { name: 'Add host' }));
    // The popup opened inside the click, before any request.
    expect(open).toHaveBeenCalledTimes(1);
    expect(writes(sent)).toEqual([]);
    await answer('proof-add');
    const area = await waitFor(() => {
      const a = document.querySelector<HTMLTextAreaElement>('textarea[data-ssh-code]');
      if (!a) throw new Error('no code');
      return a;
    });
    expect(area.value).toBe(CODE);
    const w = writes(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toBe('/api/ssh/hosts');
    expect(w[0]!.body).toMatchObject({
      id: 'build-2',
      names: ['build-2.lan', 'build-2.example.org'],
      addrs: ['192.0.2.30', '192.0.2.31'],
      host_groups: ['web', 'lab'],
      managed: true,
      code: 'proof-add',
    });
    expect(w[0]!.body).toHaveProperty('code_verifier');
    expect(w[0]!.body).toHaveProperty('nonce');
    // The sheet closed; the code is in no cache.
    expect(onOpenChange).toHaveBeenCalledWith(false);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a host' })).toBeNull());
    const cached = JSON.stringify([
      client.getQueryCache().getAll().map((q) => q.state.data),
      client.getMutationCache().getAll().map((m) => m.state.data),
    ]);
    expect(cached).not.toContain(CODE);

    await userEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(document.querySelector('[data-ssh-code-box]')).toBeNull());
    expect(document.documentElement.outerHTML).not.toContain(CODE);
  });

  it('unmanaged: no code, the trust sentence', async () => {
    const { answer } = fakePopup();
    const sent = serveSSH({ 'POST /api/ssh/hosts': () => json({ id: 'nas-2', code: '' }) });
    renderSSH(<Harness />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a host' });
    await fill(sheet, 'nas-2');
    await userEvent.click(within(sheet).getByRole('radio', { name: /Unmanaged/ }));
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add host' }));
    await answer();
    expect(await screen.findByText("Added nas-2. Set it up with the host group's host trust command.")).toBeTruthy();
    expect(writes(sent)[0]!.body).toMatchObject({ id: 'nas-2', names: [], addrs: [], host_groups: [], managed: false });
    expect(document.querySelector('[data-ssh-code-box]')).toBeNull();
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Add a host' })).toBeNull());
  });

  it('managed without a code: just Added <id>.', async () => {
    const { answer } = fakePopup();
    serveSSH({ 'POST /api/ssh/hosts': () => json({ id: 'web-3', code: '' }) });
    renderSSH(<Harness />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a host' });
    await fill(sheet, 'web-3');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Add host' }));
    await answer();
    expect(await screen.findByText('Added web-3.')).toBeTruthy();
    expect(screen.queryByText(/host trust command/)).toBeNull();
    expect(document.querySelector('[data-ssh-code-box]')).toBeNull();
  });

  it('a refusal stays in the sheet; Add host is off without an id', async () => {
    const { answer } = fakePopup();
    serveSSH({ 'POST /api/ssh/hosts': () => json({ error: 'ssh: host build-2 already exists' }, 409) });
    renderSSH(<Harness />);
    const sheet = await screen.findByRole('dialog', { name: 'Add a host' });
    const add = within(sheet).getByRole('button', { name: 'Add host' }) as HTMLButtonElement;
    expect(add.disabled).toBe(true);
    await fill(sheet, 'build-2');
    expect(add.disabled).toBe(false);
    fireEvent.click(add);
    await answer();
    expect((await within(sheet).findByRole('alert')).textContent).toBe('ssh: host build-2 already exists');
    expect(screen.getByRole('dialog', { name: 'Add a host' })).toBe(sheet);
  });
});
