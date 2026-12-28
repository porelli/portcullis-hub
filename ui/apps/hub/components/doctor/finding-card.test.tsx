import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import type { DoctorFinding } from '@portcullis/api';
import { AXE_RULES, linkHref } from '../../test/test-render';
import { json, makeSession, mockApi, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import { FindingCard, type DoctorPanel } from './finding-card';
import { diskFull, folderDrift, hostNet, leaver, mutedHA, NOW, outsideRoots } from './test-fixtures';

vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(''),
  usePathname: () => '/doctor',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  mockApi({ 'GET /api/session': () => json(makeSession()) });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const NAMES = { 'family-photos': 'Family photos', 'family-media': 'Family media' };

/** The card once the session has loaded (SessionProvider renders after it). */
async function shown<T>(r: T, fp: string): Promise<T> {
  await waitFor(() => expect(document.querySelector(`[data-dr-fp="${fp}"]`)).toBeTruthy());
  return r;
}

function show(f: DoctorFinding, o: { panel?: DoctorPanel | null; onPanel?: (p: DoctorPanel | null) => void } = {}) {
  return shown(
    renderWithSession(
      <FindingCard f={f} folderNames={NAMES} panel={o.panel ?? null} onPanel={o.onPanel ?? (() => {})} />
    ),
    f.fp
  );
}

const card = (fp: string) => document.querySelector<HTMLElement>(`[data-dr-fp="${fp}"]`)!;

describe('<FindingCard>', () => {
  it('card parts and action row', async () => {
    const { container } = await show(diskFull);
    const c = card('fp-disk');
    expect(c.getAttribute('data-dr-token')).toBe('tok-disk');
    // The severity badge in its word and the title through mdNodes.
    const badge = c.querySelector('[data-dr-sev-badge]')!;
    expect(badge).toHaveTextContent('problem');
    expect(badge.className).toContain('bg-danger');
    const title = c.querySelector('[data-dr-title]')!;
    expect(title).toHaveTextContent('The disk with /srv/photos is nearly full.');
    expect(title.querySelector('code')).toHaveTextContent('/srv/photos');
    expect(c).toHaveTextContent('97 % used, 31 GiB free of 3.6 TiB. Apps that write to it fail once it is full.');
    expect(c).toHaveTextContent('Free space on that disk, or move a shared folder to another one.');
    // The facts line: apps as links, folders by name, paths in mono.
    const facts = c.querySelector('[data-dr-facts]')!;
    expect(facts).toHaveTextContent('Apps: immich, nextcloud-family');
    expect(facts).toHaveTextContent('Folders: Family photos');
    expect(facts).toHaveTextContent('Paths: /srv/photos');
    const apps = within(facts as HTMLElement).getAllByRole('link');
    expect(apps.map(linkHref)).toEqual(['/apps/instance/?id=immich', '/apps/instance/?id=nextcloud-family']);
    expect(facts.querySelector('code')).toHaveTextContent('/srv/photos');
    // No fix: Explain, the link, then Mute… at the far right.
    const row = c.querySelector('[data-dr-actions]')!;
    expect(row.querySelector('[data-dr-fix]')).toBeNull();
    expect(row.querySelector('[data-dr-explain]')).toHaveTextContent('Explain');
    expect(row.querySelector('[data-dr-link]')).toHaveTextContent('Open Usage → Storage');
    const mute = row.querySelector('[data-dr-mute]')!;
    expect(mute).toHaveTextContent('Mute…');
    expect(row.lastElementChild).toBe(mute);
    expect(row.querySelector('[data-dr-unmute]')).toBeNull();
    // On the phone every button wraps to full width.
    for (const b of row.querySelectorAll('button, a')) expect(b.className).toContain('max-sm:w-full');
    expect(c.querySelector('[data-dr-panel]')).toBeTruthy();
    expect(c.querySelector('[data-dr-panel]')!.childElementCount).toBe(0);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Two fixes, teal, in order, with their own labels; the partial note.
    const onPanel = vi.fn();
    await show(folderDrift, { onPanel });
    const d = card('fp-drift');
    const fixes = [...d.querySelectorAll<HTMLElement>('[data-dr-fix]')];
    expect(fixes.map((b) => [b.dataset.drFix, b.textContent])).toEqual([
      ['reapply_folder', 'Apply again…'],
      ['undo_folder', 'Undo last fix…'],
    ]);
    // Ruling R12: the first fix is teal, every further one an outline, as drawn.
    expect(fixes[0]!.className).toContain('bg-accent');
    expect(fixes[1]!.className).not.toContain('bg-accent');
    expect(fixes[1]!.className).toContain('border-border');
    // The fixes and Mute… control the panel slot, as Explain controls its steps.
    const slotId = d.querySelector('[data-dr-panel]')!.id;
    expect(slotId).toBeTruthy();
    for (const b of fixes) expect(b.getAttribute('aria-controls')).toBe(slotId);
    expect(d.querySelector('[data-dr-mute]')!.getAttribute('aria-controls')).toBe(slotId);
    expect(d).toHaveTextContent('Based on a partial disk scan: the real counts can be higher.');
    expect(d.querySelector('[data-dr-facts]')).toHaveTextContent('Folders: Family media');
    await userEvent.click(fixes[1]!);
    expect(onPanel).toHaveBeenLastCalledWith({ fp: 'fp-drift', kind: 'fix', fix: 'undo_folder' });
    await userEvent.click(d.querySelector('[data-dr-mute]')!);
    expect(onPanel).toHaveBeenLastCalledWith({ fp: 'fp-drift', kind: 'mute' });
    cleanup();

    // The open panel's own button closes it again; the slot holds what the page gives.
    const close = vi.fn();
    await shown(
      renderWithSession(
        <FindingCard
          f={hostNet}
          folderNames={NAMES}
          panel={{ fp: 'fp-hostnet', kind: 'fix', fix: 'rebind_port' }}
          onPanel={close}
        >
          <p>the fix panel</p>
        </FindingCard>
      ),
      'fp-hostnet'
    );
    const h = card('fp-hostnet');
    expect(h.querySelector('[data-dr-panel]')).toHaveTextContent('the fix panel');
    await userEvent.click(h.querySelector('[data-dr-fix="rebind_port"]')!);
    expect(close).toHaveBeenLastCalledWith(null);
    cleanup();

    // A note badge says "note"; a leaver gets one Dismiss per entry.
    await show(outsideRoots);
    expect(card('fp-roots').querySelector('[data-dr-sev-badge]')).toHaveTextContent('note');
    expect(card('fp-roots').querySelector('[data-dr-sev-badge]')!.className).toContain('bg-info');
    cleanup();
    await show(leaver);
    const dis = card('fp-leaver').querySelector<HTMLElement>('[data-dr-dismiss]')!;
    expect(dis).toHaveTextContent('Dismiss mark…');
    expect(dis.dataset).toMatchObject({ drDisInst: 'gitea', drDisComp: 'gitea-ai', drDisUser: 'mark' });
    cleanup();

    // Muted: who, when (Hub time) and why; no fix; Unmute instead of Mute.
    await show(mutedHA);
    const m = card('fp-ha');
    expect(m).toHaveTextContent(
      'Muted by admin@example.org on 12 Dec 2026, 10:02: “known, handled by the firewall”'
    );
    expect(m.querySelector('[data-dr-sev-badge]')).toHaveTextContent('warning');
    expect(m.querySelector('[data-dr-sev-badge]')!.className).toContain('bg-surface-2');
    expect(m.querySelector('[data-dr-fix]')).toBeNull();
    expect(m.querySelector('[data-dr-mute]')).toBeNull();
    expect(m.querySelector('[data-dr-unmute]')).toHaveTextContent('Unmute');
  });

  it('Explain toggles the steps', async () => {
    const { container } = await show(diskFull);
    const c = card('fp-disk');
    const explain = c.querySelector<HTMLElement>('[data-dr-explain]')!;
    const steps = c.querySelector<HTMLOListElement>('ol[data-dr-steps]')!;
    expect(explain.getAttribute('aria-expanded')).toBe('false');
    expect(steps.hidden).toBe(true);
    expect(explain.getAttribute('aria-controls')).toBe(steps.id);
    await userEvent.click(explain);
    expect(explain.getAttribute('aria-expanded')).toBe('true');
    expect(steps.hidden).toBe(false);
    const items = within(steps).getAllByRole('listitem');
    expect(items).toHaveLength(3);
    expect(items[2]!.querySelector('em')).toHaveTextContent('Family photos');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    await userEvent.click(explain);
    expect(steps.hidden).toBe(true);
    cleanup();
    // No steps, no Explain.
    await show(outsideRoots);
    expect(card('fp-roots').querySelector('[data-dr-explain]')).toBeNull();
    expect(card('fp-roots').querySelector('[data-dr-steps]')).toBeNull();
  });

  it('link label and route from open', async () => {
    await show(hostNet);
    const a = card('fp-hostnet').querySelector('a[data-dr-link]')!;
    expect(a).toHaveTextContent('Open Settings tab');
    expect(linkHref(a)).toBe('/apps/instance/?id=immich&tab=settings');
    cleanup();
    await show(noBackupLink());
    expect(linkHref(card('fp-backup').querySelector('a[data-dr-link]')!)).toBe('/backups/?section=core');
    cleanup();
    // A route the Hub UI doesn't have gives no link (linkOf).
    await show({
      ...hostNet,
      link: { ...hostNet.link!, open: { route: '/nope/', label: 'Open nope' } },
    });
    expect(card('fp-hostnet').querySelector('[data-dr-link]')).toBeNull();
    expect(screen.queryByText('Open nope')).toBeNull();
  });
});

describe('<FindingCard> op note', () => {
  const updating: DoctorFinding = {
    ...diskFull,
    op_in_progress: { id: 'op-up', kind: 'update', key: 'immich', instance: 'immich', target: 'Immich' },
  };

  it('says an op runs, keeps the severity, and opens its progress', async () => {
    const onShowOp = vi.fn();
    const { container } = await shown(
      renderWithSession(<FindingCard f={updating} folderNames={NAMES} panel={null} onPanel={() => {}} onShowOp={onShowOp} />),
      updating.fp
    );
    const c = card(updating.fp);
    const note = c.querySelector<HTMLElement>('[data-dr-op]')!;
    expect(note.dataset.drOp).toBe('op-up');
    expect(note).toHaveTextContent('An update is in progress for Immich; this may clear when it finishes.');
    // The finding stays as it was: its badge, title and actions.
    expect(c.querySelector('[data-dr-sev-badge]')).toHaveTextContent('problem');
    expect(c.className).toContain('border-l-danger');
    expect(c.querySelector('[data-dr-mute]')).toBeTruthy();
    // Item 5: the control is described by the note's text.
    const btn = within(note).getByRole('button', { name: 'Show progress' });
    expect(btn).toHaveAccessibleDescription('An update is in progress for Immich; this may clear when it finishes.');
    await userEvent.setup().click(btn);
    expect(onShowOp).toHaveBeenCalledWith('immich', 'op-up');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('links a non-instance op to its page', async () => {
    await show({
      ...folderDrift,
      op_in_progress: {
        id: 'op-f',
        kind: 'folder_assign',
        key: '_folder.family-media',
        target: 'shared folder Family media',
        open: { route: '/settings/', params: { section: 'storage' }, label: 'Open' },
      },
    });
    const note = card(folderDrift.fp).querySelector<HTMLElement>('[data-dr-op]')!;
    expect(note).toHaveTextContent('A shared folder change is in progress for shared folder Family media');
    expect(within(note).queryByRole('button')).toBeNull();
    const link = within(note).getByRole('link', { name: 'Show the operation' });
    expect(linkHref(link)).toBe('/settings/?section=storage');
    expect(link).toHaveAccessibleDescription(/^A shared folder change is in progress for shared folder Family media;/);
  });

  it('no op: no note', async () => {
    await show(diskFull);
    expect(card(diskFull.fp).querySelector('[data-dr-op]')).toBeNull();
  });
});

function noBackupLink(): DoctorFinding {
  return {
    fp: 'fp-backup',
    kind: 'core_backup_stale',
    severity: 'warning',
    title: 'No core backup.',
    why: '',
    token: 't',
    link: { instance: '', option: '', open: { route: '/backups/', params: { section: 'core' }, label: 'Open Backups → Core backups' } },
  };
}
