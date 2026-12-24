import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import DoctorRoute from '../../app/doctor/page';
import { doctorFindingHref } from '../../lib/doctor/model';
import { AXE_RULES } from '../../test/test-render';
import { renderPage } from '../../test/instance-render';
import { NOW, report, serveDoctor } from './test-fixtures';
import { FLASH_MS } from './doctor-focus';

let search = '';
vi.mock('next/navigation', () => ({
  useSearchParams: () => new URLSearchParams(search),
  usePathname: () => '/doctor',
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

const scroll = vi.fn();

beforeEach(() => {
  search = '';
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  scroll.mockReset();
  Element.prototype.scrollIntoView = scroll;
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** The query of a Doctor link from elsewhere (the old data-doctor-fp / data-doctor-fix). */
const queryOf = (href: string) => href.slice(href.indexOf('?') + 1);
const root = () => document.querySelector<HTMLElement>('#doctor-root')!;
const card = (fp: string) => root().querySelector<HTMLElement>(`[data-dr-fp="${fp}"]`)!;
const loaded = () => waitFor(() => expect(root().querySelector('[data-dr-last]')).toBeTruthy());

describe('useDoctorFocus', () => {
  it('?fp rings the card and opens the fix; a gone finding gets the note', async () => {
    // data-doctor-fp + data-doctor-fix: the File sharing banner's link.
    search = queryOf(doctorFindingHref('fp-hostnet', 'rebind_port'));
    expect(search).toBe('fp=fp-hostnet&fix=rebind_port');
    serveDoctor(report());
    const { container } = renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-hostnet').hasAttribute('data-flash')).toBe(true));
    expect(card('fp-hostnet').className).toContain('data-[flash]:ring-2');
    expect(scroll).toHaveBeenCalledTimes(1);
    expect(scroll.mock.contexts[0]).toBe(card('fp-hostnet'));
    expect(scroll).toHaveBeenCalledWith({ behavior: 'smooth', block: 'center' });
    const panel = card('fp-hostnet').querySelector<HTMLElement>('[data-dr-panel]')!;
    expect(panel.dataset.drOpen).toBe('rebind_port');
    expect(card('fp-hostnet').querySelector('[data-dr-fix="rebind_port"]')!.getAttribute('aria-expanded')).toBe('true');
    // Only that card rings; the note slot stays empty.
    expect(root().querySelectorAll('[data-flash]')).toHaveLength(1);
    expect(root().querySelector('[data-dr-scan-result]')).toBeEmptyDOMElement();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    // The ring goes after 2.5 s.
    expect(FLASH_MS).toBe(2500);
    await waitFor(() => expect(card('fp-hostnet').hasAttribute('data-flash')).toBe(false), { timeout: 4000 });
    expect(panel.dataset.drOpen).toBe('rebind_port');
    cleanup();

    // A muted finding: its fold opens; a fix it doesn't offer opens nothing.
    search = queryOf(doctorFindingHref('fp-ha', 'rebind_port'));
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-ha').hasAttribute('data-flash')).toBe(true));
    expect(root().querySelector<HTMLDetailsElement>('details[data-dr-sev="muted"]')!.open).toBe(true);
    expect(card('fp-ha').querySelector('[data-dr-panel]')!.hasAttribute('data-dr-open')).toBe(false);
    cleanup();

    // An unknown kind: the card rings, no panel.
    search = queryOf(doctorFindingHref('fp-hostnet', 'nope'));
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-hostnet').hasAttribute('data-flash')).toBe(true));
    expect(card('fp-hostnet').querySelector('[data-dr-panel]')!.hasAttribute('data-dr-open')).toBe(false);
    cleanup();

    // A finding that is gone.
    search = queryOf(doctorFindingHref('fp-gone'));
    scroll.mockReset();
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() =>
      expect(root().querySelector('[data-dr-scan-result]')).toHaveTextContent(
        'That finding is gone: what produced it changed since.'
      )
    );
    expect(root().querySelectorAll('[data-flash]')).toHaveLength(0);
    expect(scroll).not.toHaveBeenCalled();
    cleanup();

    // data-doctor-goto (the app page's "Doctor: …" line): /doctor/?instance=<id>, that app's findings.
    search = 'instance=nextcloud-family';
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    expect(root().querySelector('[data-dr-app-filter]')).toHaveTextContent('Apps: nextcloud-family');
    expect([...root().querySelectorAll<HTMLElement>('[data-dr-fp]')].map((c) => c.dataset.drFp)).toEqual([
      'fp-disk',
      'fp-drift',
    ]);
  });

  it('a finding hidden by the app filter: the filter goes, then the card rings', async () => {
    // fp-hostnet is immich's; ?instance=gitea hides it.
    search = 'instance=gitea&fp=fp-hostnet&fix=rebind_port';
    const replace = vi.spyOn(window.history, 'replaceState');
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-hostnet').hasAttribute('data-flash')).toBe(true));
    expect(root().querySelector('[data-dr-app-filter]')).toBeNull();
    expect(replace).toHaveBeenCalled();
    expect(new URL(replace.mock.lastCall![2] as string, 'http://x').searchParams.has('instance')).toBe(false);
    expect(scroll.mock.contexts[0]).toBe(card('fp-hostnet'));
    expect(card('fp-hostnet').querySelector<HTMLElement>('[data-dr-panel]')!.dataset.drOpen).toBe('rebind_port');
    expect(root().querySelector('[data-dr-scan-result]')).toBeEmptyDOMElement();
    replace.mockRestore();
    cleanup();
    // A finding of that app: the filter stays.
    search = 'instance=immich&fp=fp-hostnet';
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-hostnet').hasAttribute('data-flash')).toBe(true));
    expect(root().querySelector('[data-dr-app-filter]')).toHaveTextContent('Apps: immich');
  });

  it('fix=1 opens the first fix', async () => {
    search = 'fp=fp-drift&fix=1';
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-drift').hasAttribute('data-flash')).toBe(true));
    expect(card('fp-drift').querySelector<HTMLElement>('[data-dr-panel]')!.dataset.drOpen).toBe('reapply_folder');
    cleanup();
    // A finding without fixes: fix=1 opens nothing.
    search = 'fp=fp-disk&fix=1';
    serveDoctor(report());
    renderPage(<DoctorRoute />);
    await loaded();
    await waitFor(() => expect(card('fp-disk').hasAttribute('data-flash')).toBe(true));
    expect(card('fp-disk').querySelector('[data-dr-panel]')!.hasAttribute('data-dr-open')).toBe(false);
  });
});
