import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { CredentialsView, DoctorFinding, DoctorReport, InstanceView } from '@portcullis/api';
import { FileSharingTab } from './filesharing-tab';
import { AXE_RULES, linkHref, stubWide } from '../../test/test-render';
import { renderPage, servePage } from '../../test/instance-render';
import { emptyDoctor, pageInstances } from '../../test/fixtures/instance';
import { json } from '../../../../packages/ui/test/session-fixture';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/apps/instance',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const samba: InstanceView = pageInstances.find((i) => i.id === 'samba')!;
const CREDS = 'GET /api/instances/samba/credentials';
const GiB = 1024 ** 3;

/** instance-tabs.html's File sharing frame. */
function smbView(o: Partial<CredentialsView> = {}): CredentialsView {
  return {
    instance: 'samba',
    key: 'SMB_PASSWORD',
    label: 'SMB password',
    population: 7,
    active: 2,
    rows: [
      { user: 'lea', status: 'active', since: '2026-12-03T12:00:00', ids: { uid: 1001 }, values: { home: '120 GB' } },
      { user: 'marco', status: 'active', since: '2026-11-09T12:00:00', ids: { uid: 1002 }, values: { home: '80 GB' } },
      { user: 'tom', status: 'revoked', reason: 'leave', since: '2026-12-01T12:00:00', ids: { uid: 1003 } },
      { user: 'anna', status: 'voided', since: '2026-12-20T12:00:00', ids: { uid: 1004 } },
      { user: 'kim', status: 'unavailable', reason: 'is reserved' },
      { user: 'bo', status: 'none' },
    ],
    folders: [
      { option: 'HOME', name: 'giulia', uid: 1005, former: true, bytes: 14.2 * GiB },
      { option: 'HOME', name: 'lea', uid: 1001, former: false, bytes: 1 },
    ],
    last_sync: { unit: 'samba-users', ok: true, message: '7 users', at: '2026-12-22T07:40:00' },
    ...o,
  };
}

function finding(o: Partial<DoctorFinding> = {}): DoctorFinding {
  return {
    fp: 'fp-lan-1',
    kind: 'lan_only_exposed',
    severity: 'warning',
    title: 'SMB listens on every interface.',
    why: '',
    instances: ['samba'],
    fix_class: 'one_click',
    fix_kind: 'rebind_port',
    token: 't',
    ...o,
  };
}
const doctorWith = (...f: DoctorFinding[]): DoctorReport => ({ ...emptyDoctor, findings: f });

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 23, 9, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const row = (user: string) => document.querySelector<HTMLElement>(`[data-fs-row][data-fs-user="${user}"]`)!;
const view = async () =>
  waitFor(() => {
    const el = document.querySelector<HTMLElement>('[data-fs-view]');
    if (!el) throw new Error('no view');
    return el;
  });

describe('<FileSharingTab>', () => {
  it('rows words from credRowStatus', async () => {
    servePage({ routes: { [CREDS]: () => json([smbView()]) } });
    const { container } = renderPage(<FileSharingTab inst={samba} />);
    const v = await view();
    expect(v).toHaveAttribute('data-fs-view', 'SMB_PASSWORD');
    expect(within(v).getByRole('heading', { level: 2 })).toHaveTextContent('SMB password');
    expect(v).toHaveTextContent('People with access: 7 · passwords: 2');
    expect(row('lea')).toHaveAttribute('data-fs-key', 'SMB_PASSWORD');
    expect(row('lea')).toHaveTextContent('leauid 1001home: 120 GBpassword since 3 Dec 2026');
    expect(row('tom')).toHaveTextContent('revoked (left the app) on 1 Dec 2026');
    expect(row('anna')).toHaveTextContent('reset by a restore on 20 Dec 2026 (no password until they create a new one)');
    expect(row('kim')).toHaveTextContent('unavailable: the username is reserved');
    expect(row('bo')).toHaveTextContent('no password');
    expect(row('tom')).toHaveTextContent('—');
    // Revoke… only for an active password.
    expect(row('lea').querySelector('[data-fs-act] [data-fs-revoke]')).toHaveTextContent('Revoke…');
    expect(row('tom').querySelector('[data-fs-revoke]')).toBeNull();
    expect(v).toHaveTextContent("Former members' folders: giulia (uid 1005) 14.2 GiB · kept on disk");
    expect(v).toHaveTextContent('Last sync: ok, 22 Dec 07:40 (7 users)');
    expect(screen.getByRole('button', { name: 'Refresh' })).toHaveAttribute('data-fs-reload');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('every person_secret option is shown, and the empty words', async () => {
    const second = smbView({ key: 'TM_PASSWORD', label: 'Time Machine password', population: 1, active: 0, rows: [], folders: [], last_sync: undefined });
    servePage({ routes: { [CREDS]: () => json([smbView({ folders: [] }), second]) } });
    renderPage(<FileSharingTab inst={samba} />);
    await view();
    const views = document.querySelectorAll<HTMLElement>('[data-fs-view]');
    expect(Array.from(views).map((v) => v.getAttribute('data-fs-view'))).toEqual(['SMB_PASSWORD', 'TM_PASSWORD']);
    expect(views[1]).toHaveTextContent('Time Machine password');
    expect(views[1]).toHaveTextContent('Nobody has access yet.');
    expect(views[1]).toHaveTextContent("Former members' folders: none");
    expect(views[1]).toHaveTextContent('Last sync: none yet');
    cleanup();
    servePage({ routes: { [CREDS]: () => json([]) } });
    renderPage(<FileSharingTab inst={samba} />);
    expect(await screen.findByText('This app has no file-share passwords.')).toBeInTheDocument();
  });

  it('revoke asks inline, Cancel focused, then DELETE and the 30 s note', async () => {
    const user = userEvent.setup();
    let reads = 0;
    let release: () => void = () => {};
    const sent = servePage({
      routes: {
        [CREDS]: () => {
          reads++;
          return json([reads === 1 ? smbView() : smbView({ active: 1, rows: smbView().rows.filter((r) => r.user !== 'marco') })]);
        },
        'DELETE /api/instances/samba/credentials/SMB_PASSWORD/marco': () =>
          new Promise<Response>((res) => {
            release = () => res(new Response(null, { status: 204 }));
          }),
      },
    });
    renderPage(<FileSharingTab inst={samba} />);
    await view();
    await user.click(within(row('marco')).getByRole('button', { name: 'Revoke…' }));
    const act = row('marco').querySelector<HTMLElement>('[data-fs-act]')!;
    expect(act).toHaveTextContent("Revoke marco's password? Their devices lose access at once.");
    const cancel = act.querySelector<HTMLElement>('[data-fs-cancel]')!;
    await waitFor(() => expect(cancel).toHaveFocus());
    const go = act.querySelector<HTMLElement>('[data-fs-revoke-go]')!;
    expect(go).toHaveTextContent('Revoke');
    expect(go.className).toMatch(/bg-danger/);
    // Cancel comes first in the DOM, so first in the tab order (the safe choice, as the other confirms).
    expect([...act.querySelectorAll('button')]).toEqual([cancel, go]);
    // Cancel: back to Revoke…, nothing sent.
    await user.click(cancel);
    expect(row('marco').querySelector('[data-fs-revoke-go]')).toBeNull();
    expect(sent.some((s) => s.method === 'DELETE')).toBe(false);
    // Again, and Revoke.
    await user.click(within(row('marco')).getByRole('button', { name: 'Revoke…' }));
    await user.click(row('marco').querySelector<HTMLElement>('[data-fs-revoke-go]')!);
    await waitFor(() => expect(row('marco')).toHaveTextContent('Revoking… this can take up to 30 seconds.'));
    expect(sent.filter((s) => s.method === 'DELETE').map((s) => s.path)).toEqual(['/api/instances/samba/credentials/SMB_PASSWORD/marco']);
    release();
    // 204: the list is read again.
    await waitFor(() => expect(row('marco')).toBeNull());
    expect(reads).toBe(2);
    expect(await screen.findByText("marco's password revoked")).toBeInTheDocument();
  });

  it('a refused revoke shows in the row', async () => {
    const user = userEvent.setup();
    servePage({
      routes: {
        [CREDS]: () => json([smbView()]),
        'DELETE /api/instances/samba/credentials/SMB_PASSWORD/lea': () => json({ error: 'the app is not running' }, 409),
      },
    });
    renderPage(<FileSharingTab inst={samba} />);
    await view();
    await user.click(within(row('lea')).getByRole('button', { name: 'Revoke…' }));
    await user.click(row('lea').querySelector<HTMLElement>('[data-fs-revoke-go]')!);
    expect(await within(row('lea')).findByRole('alert')).toHaveTextContent('the app is not running');
    expect(within(row('lea')).getByRole('button', { name: 'Revoke…' })).toBeInTheDocument();
  });

  it('LAN-only banner links to the doctor fix', async () => {
    const other = finding({ fp: 'fp-other', instances: ['jellyfin'] });
    const muted = finding({ fp: 'fp-muted', muted: { reason: 'x' } as DoctorFinding['muted'] });
    const explain = finding({ fp: 'fp-explain', severity: 'problem', title: 'Port 445 is open.', fix_class: 'explain', fix_kind: undefined });
    servePage({ doctor: doctorWith(finding(), other, muted, explain), routes: { [CREDS]: () => json([smbView()]) } });
    renderPage(<FileSharingTab inst={samba} />);
    await view();
    const banners = await waitFor(() => {
      const b = document.querySelectorAll<HTMLElement>('[data-fs-banner]');
      if (b.length !== 2) throw new Error('banners: ' + b.length);
      return b;
    });
    expect(banners[0]).toHaveTextContent(
      'SMB listens on every interface. File sharing should only be reachable from your local networks or VPN.'
    );
    const fix = within(banners[0]!).getByRole('link', { name: 'Rebind… (doctor)' });
    expect(fix).toHaveAttribute('data-doctor-fix', 'rebind_port');
    expect(fix).toHaveAttribute('data-doctor-fp', 'fp-lan-1');
    expect(linkHref(fix)).toBe('/doctor/?fp=fp-lan-1&fix=1&instance=samba');
    const open = within(banners[1]!).getByRole('link', { name: 'Open in Doctor' });
    expect(open).toHaveAttribute('data-doctor-fp', 'fp-explain');
    expect(open).not.toHaveAttribute('data-doctor-fix');
    expect(linkHref(open)).toBe('/doctor/?fp=fp-explain&instance=samba');
    expect(banners[1]).toHaveTextContent('problem');
  });

  it('refresh refetches', async () => {
    const user = userEvent.setup();
    const sent = servePage({ routes: { [CREDS]: () => json([smbView()]) } });
    renderPage(<FileSharingTab inst={samba} />);
    await view();
    const reads = () => sent.filter((s) => s.path === '/api/instances/samba/credentials').length;
    expect(reads()).toBe(1);
    await user.click(screen.getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(reads()).toBe(2));
    expect(sent.filter((s) => s.path === '/api/doctor').length).toBe(2);
  });

  it('phone: rows stack', async () => {
    stubWide(false);
    servePage({ routes: { [CREDS]: () => json([smbView()]) } });
    const { container } = renderPage(<FileSharingTab inst={samba} />);
    await view();
    expect(screen.queryByRole('table')).toBeNull();
    expect(document.querySelectorAll('[data-fs-row]')).toHaveLength(6);
    expect(row('lea')).toHaveTextContent('leauid 1001 · home: 120 GBpassword since 3 Dec 2026');
    expect(row('tom')).toHaveTextContent('uid 1003 · —revoked (left the app) on 1 Dec 2026');
    expect(within(row('lea')).getByRole('button', { name: 'Revoke…' })).toHaveAttribute('data-fs-revoke');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
