import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import DoctorRoute from '../../app/doctor/page';
import { AXE_RULES, linkHref } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { ALL, NOW, diskFull, hostNet, mutedHA, report, serveDoctor } from './test-fixtures';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/doctor',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

beforeEach(() => {
  search = '';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  Element.prototype.scrollIntoView = vi.fn();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const root = () => document.querySelector<HTMLElement>('#doctor-root')!;
const loaded = () => waitFor(() => expect(root().querySelector('[data-dr-last]')).toBeTruthy());
const sections = () => [...root().querySelectorAll<HTMLElement>('[data-dr-sev]')].map((s) => s.dataset.drSev);
const chip = (name: RegExp) => within(root()).getByRole('button', { name });

describe('<DoctorPage>', () => {
  it('renders in #doctor-root with groups, chips and muted fold', async () => {
    serveDoctor(report());
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const r = root();
    expect(within(r).getByRole('heading', { level: 1, name: 'Doctor' })).toBeTruthy();
    expect(r.querySelector('[data-dr-last]')).toHaveTextContent(/^Last disk scan: 22 Dec 2026, 04:00 · read \d+ s ago$/);
    expect(r).toHaveTextContent(
      "What the Hub finds wrong or risky in the apps' folders, ports and settings. The doctor never changes anything by itself: every fix is previewed first, and applied only when you click Apply."
    );
    expect(r.querySelector('button[data-dr-scan]')).toHaveTextContent('Run disk checks');
    expect(r.querySelector('[data-dr-scan-result]')).toBeTruthy();
    // The chips, preceded by "Show".
    const chips = r.querySelector<HTMLElement>('[data-dr-chips]')!;
    expect(chips.firstElementChild).toHaveTextContent('Show');
    const buttons = within(chips).getAllByRole('button');
    expect(buttons.map((b) => b.textContent)).toEqual(['All 6', '1 problem', '3 warnings', '2 notes', '1 muted']);
    expect(buttons.map((b) => b.getAttribute('aria-pressed'))).toEqual(['true', 'false', 'false', 'false', 'false']);
    // The groups in order, then the muted fold, closed.
    expect(sections()).toEqual(['problem', 'warning', 'info', 'muted']);
    const heads = [...r.querySelectorAll('section[data-dr-sev] h2')].map((h) => h.textContent);
    expect(heads).toEqual(['Problems (1)', 'Warnings (3)', 'Notes (2)']);
    const warn = r.querySelector('section[data-dr-sev="warning"]')!;
    expect([...warn.querySelectorAll<HTMLElement>('[data-dr-fp]')].map((c) => c.dataset.drFp)).toEqual([
      'fp-hostnet',
      'fp-backup',
      'fp-drift',
    ]);
    const fold = r.querySelector<HTMLDetailsElement>('details[data-dr-sev="muted"]')!;
    expect(fold.open).toBe(false);
    expect(fold.querySelector('summary')).toHaveTextContent('Muted (1)');
    expect(fold.querySelector('[data-dr-fp="fp-ha"]')).toBeTruthy();
    // Folder names from GET /api/folders.
    await waitFor(() =>
      expect(r.querySelector('[data-dr-fp="fp-disk"] [data-dr-facts]')).toHaveTextContent('Folders: Family photos')
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('chips filter by severity', async () => {
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await userEvent.click(chip(/^3 warnings$/));
    expect(chip(/^3 warnings$/).getAttribute('aria-pressed')).toBe('true');
    expect(chip(/^All/).getAttribute('aria-pressed')).toBe('false');
    expect(sections()).toEqual(['warning']);
    await userEvent.click(chip(/^1 muted$/));
    expect(sections()).toEqual(['muted']);
    expect(root().querySelector<HTMLDetailsElement>('details[data-dr-sev="muted"]')!.open).toBe(true);
    // The pressed chip again: back to All.
    await userEvent.click(chip(/^1 muted$/));
    expect(chip(/^All/).getAttribute('aria-pressed')).toBe('true');
    expect(sections()).toEqual(['problem', 'warning', 'info', 'muted']);
    cleanup();

    // ?instance=<id> (the app page's Doctor line): "Apps: <id> ×", that app's findings and counts.
    search = 'instance=immich';
    const replace = vi.spyOn(window.history, 'replaceState');
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    const f = root().querySelector<HTMLElement>('[data-dr-app-filter]')!;
    expect(f).toHaveTextContent('Apps: immich');
    expect([...root().querySelectorAll<HTMLElement>('[data-dr-fp]')].map((c) => c.dataset.drFp)).toEqual([
      'fp-disk',
      'fp-hostnet',
    ]);
    expect(within(root().querySelector('[data-dr-chips]')!).getAllByRole('button').map((b) => b.textContent)).toEqual([
      'All 2',
      '1 problem',
      '1 warning',
      '0 notes',
    ]);
    // A chip with no findings says so, in one line under the chips.
    expect(root().querySelector('[data-dr-none]')).toBeNull();
    await userEvent.click(chip(/^0 notes$/));
    expect(sections()).toEqual([]);
    expect(root().querySelector('[data-dr-none]')).toHaveTextContent(/^No notes to show\.$/);
    expect(root().querySelector('[data-dr-chips]')!.nextElementSibling).toBe(root().querySelector('[data-dr-none]'));
    await userEvent.click(chip(/^All/));
    expect(root().querySelector('[data-dr-none]')).toBeNull();
    await userEvent.click(within(f).getByRole('button', { name: 'Show every app' }));
    expect(root().querySelector('[data-dr-app-filter]')).toBeNull();
    expect(root().querySelectorAll('[data-dr-fp]')).toHaveLength(ALL.length);
    expect(replace).toHaveBeenLastCalledWith(window.history.state, '', '/');
    replace.mockRestore();
  });

  it('dns and mail unavailable alerts', async () => {
    serveDoctor(report([diskFull], { dns_unavailable: true, mail_unavailable: true }));
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const dns = root().querySelector('[data-dr-dns-unavailable]')!;
    const mail = root().querySelector('[data-dr-mail-unavailable]')!;
    expect(dns).toHaveTextContent("DNS checks didn't run: the domains service couldn't be read (or a lookup failed)");
    expect(mail).toHaveTextContent("Mail checks didn't run: mailctl couldn't be read");
    for (const a of [dns, mail]) expect(a.className).toContain('border-warn');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    serveDoctor(report([diskFull]));
    renderPage(<DoctorRoute />);
    await loaded();
    expect(root().querySelector('[data-dr-dns-unavailable]')).toBeNull();
    expect(root().querySelector('[data-dr-mail-unavailable]')).toBeNull();
  });

  it('nothing found states the last scan and muted count', async () => {
    serveDoctor(report([mutedHA]));
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const empty = root().querySelector<HTMLElement>('[data-dr-empty]')!;
    expect(within(empty).getByRole('heading', { name: 'The doctor found nothing' })).toBeTruthy();
    expect(empty).toHaveTextContent('Last disk scan 22 Dec 2026, 04:00. 1 finding is muted.');
    expect(sections()).toEqual(['muted']);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    serveDoctor(report([{ ...mutedHA, fp: 'a' }, { ...hostNet, fp: 'b', muted: mutedHA.muted }]));
    renderPage(<DoctorRoute />);
    await loaded();
    expect(root().querySelector('[data-dr-empty]')).toHaveTextContent('2 findings are muted.');
    cleanup();
    // Nothing at all, never scanned.
    serveDoctor(report([], { scans: [] }));
    renderPage(<DoctorRoute />);
    await loaded();
    expect(root().querySelector('[data-dr-last]')).toHaveTextContent(/^Last disk scan: never · read \d+ s ago$/);
    expect(root().querySelector('[data-dr-empty]')).toHaveTextContent('The doctor found nothing');
    expect(root().querySelector('[data-dr-empty]')).not.toHaveTextContent('muted');
    expect(sections()).toEqual([]);
  });

  it('says how many operations run and notes the findings they touch', async () => {
    const updating = {
      ...diskFull,
      op_in_progress: { id: 'op-up', kind: 'update', key: 'immich', instance: 'immich', target: 'Immich' },
    };
    serveDoctor(report([updating, hostNet], { ops_running: 2 }));
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    const line = root().querySelector<HTMLElement>('[data-dr-ops-running]')!;
    const link = within(line).getByRole('link', { name: '2 operations running' });
    expect(linkHref(link)).toBe('/live/');
    const c = root().querySelector<HTMLElement>(`[data-dr-fp="${diskFull.fp}"]`)!;
    expect(c.querySelector('[data-dr-op]')).toHaveTextContent('An update is in progress for Immich');
    // The finding keeps its group and the counts are the report's.
    expect(c.closest('section[data-dr-sev]')?.getAttribute('data-dr-sev')).toBe('problem');
    expect(root().querySelector(`[data-dr-fp="${hostNet.fp}"] [data-dr-op]`)).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    // Nothing running: no line.
    serveDoctor(report([diskFull]));
    renderPage(<DoctorRoute />);
    await loaded();
    expect(root().querySelector('[data-dr-ops-running]')).toBeNull();
  });
});
