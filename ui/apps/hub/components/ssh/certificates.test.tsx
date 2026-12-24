/**
 * Plan 6 Task 9: <Certificates> (was ssh.js renderCerts()): the person
 * filter, the incomplete note, Issued with the selection bar, the
 * host_groups chip, Revoked keys, and the two revoke confirms (were
 * confirm()).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json } from '../../../../packages/ui/test/session-fixture';
import { EMPTY_PARAMS, type AccessParams } from '../access/slots';
import { Certificates } from './certificates';
import { FP_HN, FP_KE, FP_LD, FP_Q8, FP_ZZ, mockCerts } from './certs.test-fixtures';
import { freezeDate, renderSSH, serveSSH, writes } from './test-helpers';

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
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

async function mount(params: Partial<AccessParams> = {}) {
  const go = vi.fn();
  const r = renderSSH(<Certificates params={{ ...EMPTY_PARAMS, ...params }} go={go} />);
  await waitFor(() => expect(document.querySelectorAll('[data-ssh-cert]').length).toBeGreaterThan(0));
  return { ...r, go };
}

const issuedRows = () => Array.from(document.querySelectorAll<HTMLElement>('[data-ssh-cert]'));
const tick = (fp: string, i = 0) => fireEvent.click(screen.getAllByRole('checkbox', { name: `Select ${fp}` })[i]!);

describe('<Certificates>', () => {
  it('incomplete note', async () => {
    serveSSH({ 'GET /api/ssh/certificates': () => json(mockCerts()) });
    const { container } = await mount();
    const note = document.querySelector<HTMLElement>('[data-ssh-incomplete]')!;
    expect(note.textContent).toBe(
      "Revocation incomplete (key unknown): SHA256:Ke77…u3Ld. The Hub never saw that key, so hosts can't refuse it by fingerprint until its certificate expires."
    );
    expect(within(note).getByText('SHA256:Ke77…u3Ld').getAttribute('title')).toBe(FP_KE);
    expect(screen.getByText('Unexpired certificates, newest first. Revoking a key makes hosts refuse it from their next sync.')).toBeTruthy();
    expect(
      screen.getByText('Hosts refuse these keys. An entry ends when the last certificate of the key would have expired.')
    ).toBeTruthy();
    // Issued, in words.
    const first = Array.from(issuedRows()[0]!.querySelectorAll('td')).map((td) => td.textContent!.trim());
    expect(first).toEqual(['', '22 Dec, 11:40', 'anna', 'web', 'SHA256:q8Xb…7fK2', 'anna, deploy', '22 Dec, 19:40', 'pkce (own key)', '198.51.100.23']);
    expect(within(issuedRows()[0]!).getByText('SHA256:q8Xb…7fK2').getAttribute('title')).toBe(FP_Q8);
    // Revoked keys: listed until, never ends, the key unknown badge, Un-revoke….
    const rev = Array.from(document.querySelectorAll<HTMLElement>('[data-ssh-revoked]'));
    expect(rev.map((r) => r.getAttribute('data-ssh-revoked'))).toEqual([FP_ZZ, FP_KE]);
    expect(rev[0]!.textContent).toContain('lost laptop');
    expect(rev[0]!.textContent).toContain('25 Dec 2026');
    expect(rev[1]!.textContent).toContain('never ends');
    expect(within(rev[1]!).getByText('key unknown')).toBeTruthy();
    expect(within(rev[0]!).queryByText('key unknown')).toBeNull();
    expect(within(rev[1]!).getByRole('button', { name: /Un-revoke/ })).toBeTruthy();
    // No person: no Revoke all.
    expect(screen.queryByRole('button', { name: /Revoke all of/ })).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('selection bar dedupes and revokes', async () => {
    const sent = serveSSH({
      'GET /api/ssh/certificates': () => json(mockCerts()),
      'POST /api/ssh/certificates/revoke': () => json({ revoked: 2 }),
    });
    const { container, baseElement } = await mount();
    expect(document.querySelector('[data-ssh-selection]')).toBeNull();
    tick(FP_Q8);
    // anna's first key is on two rows: both are ticked, it counts once.
    const both = screen.getAllByRole('checkbox', { name: `Select ${FP_Q8}` }) as HTMLInputElement[];
    expect(both).toHaveLength(2);
    expect(both.every((b) => b.checked)).toBe(true);
    const bar = document.querySelector<HTMLElement>('[data-ssh-selection]')!;
    expect(bar.textContent).toContain('1 selected');
    tick(FP_LD);
    expect(bar.textContent).toContain('2 selected');
    expect(within(bar).getByRole('button', { name: 'Clear' })).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.click(within(bar).getByRole('button', { name: 'Revoke 2 keys…' }));
    const dlg = await screen.findByRole('dialog', { name: 'Revoke 2 keys?' });
    expect(dlg.textContent).toContain('Hosts refuse them from their next sync (within 5 min on managed hosts).');
    // The dialog shows the fingerprints in full.
    expect(dlg.textContent).toContain(FP_Q8);
    expect(dlg.textContent).toContain(FP_LD);
    await waitFor(() => expect(document.activeElement?.textContent).toBe('Cancel'));
    expect((await axe(baseElement, AXE_RULES)).violations).toEqual([]);
    expect(writes(sent)).toEqual([]);
    await userEvent.click(within(dlg).getByRole('button', { name: 'Revoke 2 keys' }));
    await screen.findByText('Revoked 2.');
    const w = writes(sent);
    expect(w).toHaveLength(1);
    expect(w[0]!.path).toBe('/api/ssh/certificates/revoke');
    expect(w[0]!.body).toEqual({ fingerprints: [FP_Q8, FP_LD] });
    await waitFor(() => expect(document.querySelector('[data-ssh-selection]')).toBeNull());
  });

  it("revoke all of a person's", async () => {
    const sent = serveSSH({
      'GET /api/ssh/certificates': () => json(mockCerts()),
      'POST /api/ssh/certificates/revoke': () => json({ revoked: 3 }),
    });
    const { go } = await mount({ user: 'anna' });
    expect(sent.find((s) => s.path === '/api/ssh/certificates')!.query).toBe('?user=anna');
    const person = screen.getByLabelText('Person') as HTMLInputElement;
    expect(person.value).toBe('anna');
    await userEvent.click(screen.getByRole('button', { name: "Revoke all of anna's certificates…" }));
    const dlg = await screen.findByRole('dialog', { name: 'Revoke every certificate of anna?' });
    // anna's unexpired certificates in the list: three.
    expect(dlg.textContent).toContain('All 3 unexpired SSH certificates of anna are revoked. Hosts refuse them from their next sync.');
    await userEvent.click(within(dlg).getByRole('button', { name: "Revoke all of anna's" }));
    await screen.findByText('Revoked 3.');
    expect(writes(sent).map((w) => w.body)).toEqual([{ user: 'anna' }]);

    // Show another person: the URL carries ?user=.
    await userEvent.clear(person);
    await userEvent.type(person, 'bob');
    await userEvent.click(screen.getByRole('button', { name: 'Show' }));
    expect(go).toHaveBeenLastCalledWith({ section: 'ssh', sub: 'certs', params: { user: 'bob', host_groups: '' } });
  });

  it('host_groups filter chip', async () => {
    serveSSH({ 'GET /api/ssh/certificates': () => json(mockCerts()) });
    const { go, container } = await mount({ host_groups: 'web,db' });
    // admin's certificate (host group all) is filtered out.
    expect(issuedRows()).toHaveLength(4);
    expect(screen.queryAllByRole('checkbox', { name: `Select ${FP_HN}` })).toHaveLength(0);
    const chips = document.querySelector<HTMLElement>('[data-ssh-hg-filter]')!;
    expect(chips.textContent).toContain('web');
    expect(chips.textContent).toContain('db');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(within(chips).getByRole('button', { name: 'Remove the host group filter db' }));
    expect(go).toHaveBeenLastCalledWith({ section: 'ssh', sub: 'certs', params: { user: '', host_groups: 'web' } });
  });

  it('a person without certificates: no Revoke all', async () => {
    serveSSH({ 'GET /api/ssh/certificates': () => json(mockCerts({ issued: [], incomplete: [] })) });
    renderSSH(<Certificates params={{ ...EMPTY_PARAMS, user: 'carla' }} go={() => {}} />);
    await screen.findByText('Revoked keys');
    expect(screen.getAllByText('None.')).toHaveLength(1);
    expect(screen.queryByRole('button', { name: /Revoke all of/ })).toBeNull();
  });

  it('a new host-group filter drops the picks it hides', async () => {
    serveSSH({ 'GET /api/ssh/certificates': () => json(mockCerts()) });
    function Harness() {
      const [params, setParams] = React.useState<AccessParams>({ ...EMPTY_PARAMS, host_groups: 'web,all' });
      return <Certificates params={params} go={(t) => setParams({ ...EMPTY_PARAMS, ...t.params })} />;
    }
    renderSSH(<Harness />);
    await waitFor(() => expect(issuedRows()).toHaveLength(4));
    tick(FP_Q8);
    tick(FP_HN);
    const bar = () => document.querySelector<HTMLElement>('[data-ssh-selection]')!;
    expect(bar().textContent).toContain('2 selected');
    const chips = () => document.querySelector<HTMLElement>('[data-ssh-hg-filter]')!;
    await userEvent.click(within(chips()).getByRole('button', { name: 'Remove the host group filter all' }));
    await waitFor(() => expect(issuedRows()).toHaveLength(3));
    expect(bar().textContent).toContain('1 selected');
    // Dropping the last filter shows admin's row again, not ticked.
    await userEvent.click(within(chips()).getByRole('button', { name: 'Remove the host group filter web' }));
    await waitFor(() => expect(issuedRows()).toHaveLength(5));
    expect((screen.getByRole('checkbox', { name: `Select ${FP_HN}` }) as HTMLInputElement).checked).toBe(false);
    expect(bar().textContent).toContain('1 selected');
  });

  it('phone: cards, the bar sticks to the bottom', async () => {
    stubWide(false);
    serveSSH({ 'GET /api/ssh/certificates': () => json(mockCerts()) });
    const { container } = await mount();
    expect(container.querySelector('table')).toBeNull();
    expect(issuedRows()[0]!.textContent).toContain('issued 22 Dec, 11:40 · valid until 22 Dec, 19:40 · pkce (own key) · from 198.51.100.23');
    const rev = document.querySelector<HTMLElement>(`[data-ssh-revoked="${FP_KE}"]`)!;
    expect(rev.textContent).toContain('grant deleted · by admin@example.org · 20 Dec, 14:05 · listed until never ends');
    tick(FP_Q8);
    expect(document.querySelector<HTMLElement>('[data-ssh-selection]')!.className).toContain('sticky');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
