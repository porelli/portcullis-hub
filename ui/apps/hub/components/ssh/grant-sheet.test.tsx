/**
 * Plan 6 Task 8: <GrantSheet grant?> (web/ssh.js editGrant(), an inline
 * form; looksPrivileged is gone): privileged only by the server's check
 * (Review Focus 3), the typed name gating Save, fresh('grant') inside the
 * click, a stale check never enabling Save, and the preview cleared on
 * any change.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { act, cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { GrantCheck, SSHGrantView } from '@portcullis/api';
import { cancelFreshAuth } from '@portcullis/ui';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json, type Route } from '../../../../packages/ui/test/session-fixture';
import { sshSettings } from '../access/test-fixtures';
import { GrantSheet } from './grant-sheet';
import { ACCESS_ROWS } from './access-table.test-rows';
import { mockGrants, mockGroups4 } from './groups-grants.test-fixtures';
import { fakePopup, freezeDate, renderSSH, serveSSH, type Sent } from './test-helpers';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/access',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  freezeDate();
  stubWide(true);
});
afterEach(() => {
  cancelFreshAuth();
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const HARMLESS: GrantCheck = { privileged: false, confirm_required: false, fresh_required: false };
const BY_REPORT: GrantCheck = {
  privileged: true,
  why: 'web-2 reports sudo for deploy',
  confirm_required: true,
  fresh_required: true,
};

function Harness({ grant, onOpenChange }: { grant?: SSHGrantView; onOpenChange?: (o: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <GrantSheet
      grant={grant}
      open={open}
      onOpenChange={(o) => {
        setOpen(o);
        onOpenChange?.(o);
      }}
    />
  );
}

function serve(
  check: (body: Record<string, unknown>) => GrantCheck | Promise<GrantCheck>,
  routes: Record<string, Route> = {}
) {
  return serveSSH({
    'GET /api/ssh/settings': () => json(sshSettings()),
    'GET /api/ssh/hostgroups': () => json({ host_groups: mockGroups4() }),
    'POST /api/ssh/grants/check': async (req) => json(await check(await req.clone().json())),
    ...routes,
  });
}

const saves = (sent: Sent[]) => sent.filter((s) => s.method !== 'GET' && !/\/(check|preview)$/.test(s.path));
const checks = (sent: Sent[]) => sent.filter((s) => s.path === '/api/ssh/grants/check');
const saveBtn = (sheet: HTMLElement) => within(sheet).getByRole('button', { name: /^Save$/ }) as HTMLButtonElement;

async function openSheet(grant?: SSHGrantView, onOpenChange?: (o: boolean) => void) {
  const r = renderSSH(<Harness grant={grant} onOpenChange={onOpenChange} />);
  const sheet = await screen.findByRole('dialog', { name: grant ? `Edit grant ${grant.id}` : 'New grant' });
  await waitFor(() => expect(within(sheet).getAllByRole('option').length).toBeGreaterThan(2));
  return { ...r, sheet };
}

describe('<GrantSheet>', () => {
  it("privileged from the server's check, not from local rules", async () => {
    // The draft the old looksPrivileged called harmless (own account, no
    // sudo, no forwarding): the Hub says privileged by a host's report.
    let answer = BY_REPORT;
    const sent = serve(() => answer);
    const deployers = mockGrants()[1]!;
    const { sheet, baseElement } = await openSheet(deployers);
    expect(sheet.hasAttribute('data-ssh-grant-form')).toBe(true);
    expect(sheet.textContent).toContain('deployers → web');
    expect(sheet.textContent).toContain('Comma separated. root makes the grant privileged.');
    expect(sheet.textContent).toContain('hours (1–12, empty = the default 8 h)');
    const note = await within(sheet).findByText(/^Privileged grant: /);
    expect(note.textContent).toBe(
      "Privileged grant: web-2 reports sudo for deploy. Type the group's name again to confirm; a fresh sign-in follows."
    );
    const typed = sheet.querySelector<HTMLInputElement>('input[data-ssh-confirm]')!;
    expect(within(sheet).getByLabelText('Type deployers to confirm')).toBe(typed);
    expect(sheet.textContent).toContain("It doesn't match the group's name.");
    expect(saveBtn(sheet).disabled).toBe(true);
    await userEvent.type(typed, ' deployers ');
    expect(sheet.textContent).not.toContain("It doesn't match the group's name.");
    expect(saveBtn(sheet).disabled).toBe(false);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    expect(checks(sent)[0]!.body).toEqual({
      id: 'deployers',
      group: 'deployers',
      host_group: 'web',
      accounts: ['deploy'],
      sudo: 'none',
      ttl_hours: 4,
      port_forwarding: false,
      agent_forwarding: false,
    });

    // Full sudo the Hub calls harmless: no note, no typed field.
    answer = HARMLESS;
    await userEvent.selectOptions(within(sheet).getByLabelText('sudo'), 'full');
    await waitFor(() => expect(checks(sent).at(-1)!.body).toMatchObject({ sudo: 'full' }));
    await waitFor(() => expect(saveBtn(sheet).disabled).toBe(false));
    expect(sheet.querySelector('[data-ssh-confirm]')).toBeNull();
    expect(within(sheet).queryByText(/^Privileged grant: /)).toBeNull();
  });

  it('typed name gates Save; fresh in the click', async () => {
    const { open, answer } = fakePopup();
    const webAdmins = mockGrants()[2]!;
    const sent = serve(() => ({ ...BY_REPORT, why: 'full sudo' }), {
      'PUT /api/ssh/grants/web-admins': async (req) => json(await req.clone().json()),
    });
    const onOpenChange = vi.fn();
    const { sheet } = await openSheet(webAdmins, onOpenChange);
    const typed = await waitFor(() => {
      const t = sheet.querySelector<HTMLInputElement>('input[data-ssh-confirm]');
      if (!t) throw new Error('no typed field');
      return t;
    });
    await userEvent.type(typed, 'web-admin');
    expect(sheet.textContent).toContain("It doesn't match the group's name.");
    expect(saveBtn(sheet).disabled).toBe(true);
    await userEvent.type(typed, 'S');
    expect(saveBtn(sheet).disabled).toBe(true);
    await userEvent.type(typed, '{Backspace}s');
    expect(saveBtn(sheet).disabled).toBe(false);
    expect(saveBtn(sheet).querySelector('svg.lucide-lock')).toBeTruthy();

    fireEvent.click(saveBtn(sheet));
    // The popup opened inside the click, before any save went out.
    expect(open).toHaveBeenCalledTimes(1);
    expect(saves(sent)).toEqual([]);
    await answer('proof-grant');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    const w = saves(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.method).toBe('PUT');
    expect(w[0]!.path).toBe('/api/ssh/grants/web-admins');
    expect(w[0]!.body).toMatchObject({ group: 'web-admins', sudo: 'full', confirm: 'web-admins', code: 'proof-grant' });
  });

  it('a stale check never enables Save', async () => {
    let releaseFirst!: (c: GrantCheck) => void;
    let releaseSecond!: (c: GrantCheck) => void;
    let n = 0;
    const sent = serve(
      () =>
        new Promise<GrantCheck>((r) => {
          n++;
          if (n === 1) releaseFirst = r;
          else releaseSecond = r;
        })
    );
    const { sheet } = await openSheet();
    await userEvent.type(within(sheet).getByLabelText('Group'), 'devs');
    await waitFor(() => expect(n).toBe(1));
    expect(checks(sent)[0]!.body).toMatchObject({ group: 'devs', accounts: ['{username}'] });
    // The draft changes while the first check is in flight.
    await userEvent.click(within(sheet).getByRole('checkbox', { name: 'Agent forwarding' }));
    await act(async () => releaseFirst(HARMLESS));
    expect(saveBtn(sheet).disabled).toBe(true);
    await waitFor(() => expect(n).toBe(2));
    expect(saveBtn(sheet).disabled).toBe(true);
    await act(async () => releaseSecond({ privileged: true, why: 'agent forwarding', confirm_required: true, fresh_required: true }));
    expect(await within(sheet).findByText(/^Privileged grant: agent forwarding\./)).toBeTruthy();
    expect(saveBtn(sheet).disabled).toBe(true);
  });

  it('a refused check keeps Save off and says why', async () => {
    serveSSH({
      'GET /api/ssh/settings': () => json(sshSettings()),
      'GET /api/ssh/hostgroups': () => json({ host_groups: mockGroups4() }),
      'POST /api/ssh/grants/check': () => new Response('ssh: no group', { status: 400, headers: { 'Content-Type': 'text/plain' } }),
    });
    const { sheet } = await openSheet(mockGrants()[0]!);
    expect((await within(sheet).findByRole('alert')).textContent).toBe("The Hub couldn't check this grant: ssh: no group");
    expect(saveBtn(sheet).disabled).toBe(true);
  });

  it('an incomplete check answer keeps Save off, said once', async () => {
    serve(() => ({ privileged: false }) as GrantCheck);
    const { sheet } = await openSheet(mockGrants()[0]!);
    expect((await within(sheet).findByRole('alert')).textContent).toBe(
      "The Hub couldn't check this grant: its answer was incomplete"
    );
    expect(saveBtn(sheet).disabled).toBe(true);
  });

  it('the privileged note follows what the save asks for', async () => {
    let answer: GrantCheck = { privileged: true, why: 'full sudo', confirm_required: true, fresh_required: true };
    const sent = serve(() => answer);
    const { sheet } = await openSheet(mockGrants()[2]!);
    const note = () => sheet.querySelector<HTMLElement>('[data-ssh-privileged] p')?.textContent;
    await waitFor(() =>
      expect(note()).toBe("Privileged grant: full sudo. Type the group's name again to confirm; a fresh sign-in follows.")
    );
    expect(sheet.querySelector('[data-ssh-confirm]')).toBeTruthy();

    answer = { privileged: true, why: 'full sudo', confirm_required: false, fresh_required: true };
    await userEvent.type(within(sheet).getByLabelText('Certificate lifetime'), '1');
    await waitFor(() => expect(note()).toBe('Privileged grant: full sudo. A fresh sign-in follows.'));
    expect(checks(sent).at(-1)!.body).toMatchObject({ ttl_hours: 21 });
    expect(sheet.querySelector('[data-ssh-confirm]')).toBeNull();
    expect(saveBtn(sheet).disabled).toBe(false);

    answer = { privileged: true, why: 'full sudo', confirm_required: false, fresh_required: false };
    await userEvent.type(within(sheet).getByLabelText('Certificate lifetime'), '{Backspace}3');
    await waitFor(() => expect(note()).toBe('Privileged grant: full sudo.'));
    expect(checks(sent).at(-1)!.body).toMatchObject({ ttl_hours: 23 });
    expect(sheet.querySelector('[data-ssh-confirm]')).toBeNull();
  });

  it('preview shown and cleared on change', async () => {
    let checkFields = true;
    serve(() => HARMLESS, {
      'POST /api/ssh/grants/preview': () =>
        json(checkFields ? { rows: ACCESS_ROWS, ...HARMLESS } : { rows: ACCESS_ROWS }),
    });
    const { sheet, baseElement } = await openSheet(mockGrants()[0]!);
    await waitFor(() => expect(saveBtn(sheet).disabled).toBe(false));
    await userEvent.click(within(sheet).getByRole('button', { name: 'Preview' }));
    const box = await waitFor(() => {
      const b = sheet.querySelector<HTMLElement>('[data-ssh-preview]');
      if (!b?.querySelector('[data-access-row]')) throw new Error('no preview');
      return b;
    });
    expect(box.textContent).toContain('Who could reach what with this grant');
    expect(box.querySelectorAll('[data-access-row]')).toHaveLength(5);
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    await userEvent.type(within(sheet).getByLabelText('Shared accounts'), 'x');
    expect(sheet.querySelector('[data-ssh-preview] [data-access-row]')).toBeNull();
    expect(sheet.textContent).not.toContain('Who could reach what with this grant');

    // A preview without the check fields: the draft can't be checked, so Save goes off.
    await waitFor(() => expect(saveBtn(sheet).disabled).toBe(false));
    checkFields = false;
    await userEvent.click(within(sheet).getByRole('button', { name: 'Preview' }));
    await waitFor(() => expect(sheet.querySelector('[data-ssh-preview] [data-access-row]')).toBeTruthy());
    expect(saveBtn(sheet).disabled).toBe(true);
  });

  it('a non-privileged save goes without a proof; a 400 shows inline', async () => {
    const sent = serve(() => HARMLESS, {
      'POST /api/ssh/grants': () =>
        new Response("ssh: type the group's name (devs) to confirm", {
          status: 400,
          headers: { 'Content-Type': 'text/plain' },
        }),
    });
    const { sheet } = await openSheet();
    await userEvent.type(within(sheet).getByLabelText('Group'), 'devs');
    await userEvent.type(within(sheet).getByLabelText('Certificate lifetime'), '3');
    await waitFor(() => expect(saveBtn(sheet).disabled).toBe(false));
    await userEvent.click(saveBtn(sheet));
    expect((await within(sheet).findByRole('alert')).textContent).toBe("ssh: type the group's name (devs) to confirm");
    const w = saves(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.body).toEqual({
      group: 'devs',
      host_group: 'all',
      accounts: ['{username}'],
      sudo: 'none',
      ttl_hours: 3,
      port_forwarding: false,
      agent_forwarding: false,
    });
  });
});
