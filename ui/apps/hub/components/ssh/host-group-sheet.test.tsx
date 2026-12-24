/**
 * Plan 6 Task 8: <HostGroupSheet group?> (web/ssh.js editHostGroup(), an
 * inline form): the fields as drawn; Save sends {...editable, ...form}
 * (the old hgBody rule, now the server's editable) through
 * useFreshRetry(); a fresh_auth_required answer offers <FreshNote>.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { SSHHostGroupView } from '@portcullis/api';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { hostGroup } from '../access/test-fixtures';
import { HostGroupSheet } from './host-group-sheet';
import { mockGroups4 } from './groups-grants.test-fixtures';
import { fakePopup, renderSSH, serveSSH, writes } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => stubWide(true));
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

function Harness({ group, onOpenChange }: { group?: SSHHostGroupView; onOpenChange?: (o: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <HostGroupSheet
      group={group}
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        onOpenChange?.(o);
      }}
    />
  );
}

const FRESH = () =>
  new Response('A fresh sign-in is required.', {
    status: 403,
    headers: { 'Content-Type': 'text/plain', 'X-Portcullis-Error-Kind': 'fresh_auth_required' },
  });

describe('<HostGroupSheet>', () => {
  it('save sends only editable fields', async () => {
    // The old TestSSHTabPrivilegedCheck's hgBody case, with the server's editable (host_certs, never no_host_certs).
    const g = hostGroup({
      id: 'web',
      label: 'W',
      vpn_via: ['netbird'],
      hosts: ['web-1'],
      trust_command: 'x',
      host_certs: false,
      no_host_certs: true,
      grants: 2,
      grant_ids: ['a', 'b'],
      editable: { label: 'W', vpn_via: ['netbird'], host_certs: false },
    });
    const sent = serveSSH({ 'PUT /api/ssh/hostgroups/web': () => json(g.editable) });
    const onOpenChange = vi.fn();
    const { baseElement } = renderSSH(<Harness group={g} onOpenChange={onOpenChange} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit host group web' });
    expect(sheet.hasAttribute('data-ssh-hg-form')).toBe(true);
    expect(sheet.textContent).toContain('W · 1 host · 2 grants');
    const id = within(sheet).getByLabelText('Id') as HTMLInputElement;
    expect(id.readOnly).toBe(true);
    expect(sheet.textContent).toContain("Can't change after it's created.");
    expect(sheet.textContent).toContain('Which hosts');
    expect(sheet.textContent).toContain('From where');
    expect(sheet.textContent).toContain('Comma separated, at most 16.');
    expect((within(sheet).getByRole('checkbox', { name: /Host certificates/ }) as HTMLInputElement).checked).toBe(false);
    await userEvent.type(within(sheet).getByLabelText('Unmanaged host name patterns'), '*.lab.example.org');
    await userEvent.click(within(sheet).getByRole('checkbox', { name: /Delegable/ }));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    const w = writes(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.method).toBe('PUT');
    expect(w[0]!.body).toEqual({
      label: 'W',
      vpn_via: ['netbird'],
      description: '',
      patterns: ['*.lab.example.org'],
      source_cidrs: [],
      vpn_only: false,
      host_certs: false,
      delegable: true,
      create_shared: false,
    });
    for (const k of ['hosts', 'trust_command', 'grants', 'grant_ids', 'no_host_certs', 'builtin', 'id', 'names', 'hints']) {
      expect(w[0]!.body).not.toHaveProperty(k);
    }
  });

  it('fresh needed on save offers the note with its reason', async () => {
    const { open, answer } = fakePopup();
    const web = mockGroups4()[1]!;
    const sent = serveSSH({
      'PUT /api/ssh/hostgroups/web': async (req) => {
        const b = await req.clone().json();
        return b.code ? json(b) : FRESH();
      },
    });
    const onOpenChange = vi.fn();
    const { baseElement } = renderSSH(<Harness group={web} onOpenChange={onOpenChange} />);
    const sheet = await screen.findByRole('dialog', { name: 'Edit host group web' });
    expect(sheet.textContent).toContain('Web servers · 2 hosts · 3 grants');
    await userEvent.click(within(sheet).getByRole('checkbox', { name: /Host certificates/ }));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    const note = await waitFor(() => {
      const n = sheet.querySelector<HTMLElement>('[data-ssh-fresh]');
      if (!n) throw new Error('no note');
      return n;
    });
    expect(note.textContent).toContain(
      "This change needs a fresh sign-in: switching host certificates off changes what people's machines trust."
    );
    expect(open).not.toHaveBeenCalled();
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(within(note).getByRole('button', { name: 'Confirm with a fresh sign-in' }));
    expect(open).toHaveBeenCalledTimes(1);
    await answer('proof-hg');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    const w = writes(sent);
    expect(w).toHaveLength(2);
    expect(w[0]!.body).not.toHaveProperty('code');
    expect(w[1]!.body).toMatchObject({ host_certs: false, delegable: true, code: 'proof-hg' });
  });

  it('a new group: POST with the id; no reason without switching host certs off; a refusal stays', async () => {
    const sent = serveSSH({
      'POST /api/ssh/hostgroups': async (req) => {
        const b = await req.clone().json();
        if (b.id === 'bad') return new Response('ssh: bad id', { status: 400, headers: { 'Content-Type': 'text/plain' } });
        return FRESH();
      },
    });
    renderSSH(<Harness />);
    const sheet = await screen.findByRole('dialog', { name: 'New host group' });
    const id = within(sheet).getByLabelText('Id') as HTMLInputElement;
    expect(id.readOnly).toBe(false);
    expect((within(sheet).getByRole('checkbox', { name: /Host certificates/ }) as HTMLInputElement).checked).toBe(true);
    await userEvent.type(id, 'bad');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    expect((await within(sheet).findByRole('alert')).textContent).toBe('ssh: bad id');
    await userEvent.clear(id);
    await userEvent.type(id, 'ops');
    await userEvent.type(within(sheet).getByLabelText('Label'), 'Ops');
    await userEvent.click(within(sheet).getByRole('button', { name: 'Save' }));
    const note = await waitFor(() => {
      const n = sheet.querySelector<HTMLElement>('[data-ssh-fresh]');
      if (!n) throw new Error('no note');
      return n;
    });
    expect(note.textContent).toContain('This change needs a fresh sign-in.');
    expect(note.textContent).not.toContain('switching');
    expect(writes(sent)[1]!.body).toMatchObject({ id: 'ops', label: 'Ops', host_certs: true });
  });
});
