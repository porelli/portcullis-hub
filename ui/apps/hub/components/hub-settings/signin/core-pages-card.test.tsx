/**
 * Plan 7a Task 4: the Core pages card (the old coreHtml): one pick per
 * core page, "Default (<name> · <score>)" first, then the usable
 * templates and the page's own pick; the Hub's weak-sign-in warning
 * (core_warnings) under its pick, in amber with the words; each pick asks
 * the Hub first, and a refusal shows under it with the view read again.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { SignInChange, SignInView } from '@portcullis/api';
import { CorePagesCard } from './core-pages-card';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { METRICS_WARNING, mockupView } from '../../../test/fixtures/signin';
import { countsInvalidated, mountCard, refusal, seedCounts, signinWrites } from '../../../test/signin-cards';
import { json } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const sel = (key: string) => document.querySelector(`[data-signin-action="core"][data-key="${key}"]`) as HTMLSelectElement;
const changed = (view: SignInView): SignInChange => ({ view, restarts: [], warnings: [] });

const PAGES = [
  ['portal', 'Portal'],
  ['hub', 'Hub'],
  ['people', 'People'],
  ['directory', 'Directory'],
  ['metrics', 'Metrics'],
  ['traefik', 'Traefik'],
];

describe('<CorePagesCard>', () => {
  it('core picks with the weak-sign-in warning', async () => {
    stubWide(true);
    const metricsStrong = mockupView({ core: { portal: 'strong', hub: 'strong', people: 'strong', metrics: 'strong' }, core_warnings: {} });
    const { container, calls, client } = mountCard((v) => <CorePagesCard view={v} />, [mockupView()], {
      'POST /api/signin/impact': () => json({ affected: [], unknown: '' }),
      'PUT /api/signin/core/metrics': () => json(changed(metricsStrong)),
    });
    const card = await screen.findByRole('region', { name: 'Core pages' });
    expect(card.id).toBe('core-pages');
    expect(card.textContent).toContain(
      'Portcullis’s own pages. The Hub and the people page control everything else: keep them on a strong template.'
    );
    expect([...card.querySelectorAll('thead th')].map((th) => th.textContent)).toEqual(['Page', 'Sign-in template']);
    await waitFor(() => expect(sel('hub')).not.toBeDisabled());

    // One pick per page, in order, each named "<Page> sign-in".
    expect([...card.querySelectorAll('[data-signin-action="core"]')].map((s) => s.getAttribute('data-key'))).toEqual(
      PAGES.map(([k]) => k)
    );
    for (const [key, page] of PAGES) {
      expect(screen.getByRole('combobox', { name: `${page} sign-in` })).toBe(sel(key!));
    }
    expect(sel('hub').value).toBe('strong');
    expect(sel('directory').value).toBe('');
    expect(sel('metrics').value).toBe('family');
    expect([...sel('directory').options].map((o) => [o.value, o.textContent])).toEqual([
      ['', 'Default (Strong · 4.0 / 5)'],
      ['strong', 'Strong · 4.0 / 5'],
      ['passkey', 'Passkey · 2.0 / 5'],
      ['family', 'Family easy · 1.0 / 5'],
      ['certs', 'Certificate · 2.5 / 5'],
    ]);

    // The Metrics warning, under its pick, in amber, as a note with the words.
    const warn = card.querySelector('[data-signin-corewarn="metrics"]') as HTMLElement;
    expect(warn.getAttribute('role')).toBe('note');
    expect(warn.textContent).toBe(METRICS_WARNING);
    expect(warn.className).toContain('text-warn-text');
    expect(sel('metrics').closest('td')!.contains(warn)).toBe(true);
    expect(card.querySelectorAll('[data-signin-corewarn]')).toHaveLength(1);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // A pick asks the Hub first; nobody blocked → applied, the warning goes.
    seedCounts(client);
    fireEvent.change(sel('metrics'), { target: { value: 'strong' } });
    await waitFor(() => expect(signinWrites(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/core/metrics']));
    expect(calls.find((c) => c.method === 'POST')!.body).toEqual({ core_page: 'metrics', core: 'strong' });
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({ template: 'strong' });
    await waitFor(() => expect(card.querySelector('[data-signin-corewarn]')).toBeNull());
    expect(sel('metrics').value).toBe('strong');
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(countsInvalidated(client)).toBe(true);
  });

  it('a page picking a disabled template keeps it listed; someone blocked asks; a refusal shows under it', async () => {
    stubWide(false);
    const view = mockupView({ core: { portal: 'pw-code', hub: 'strong' } });
    const { container, calls, reads } = mountCard((v) => <CorePagesCard view={v} />, [view], {
      'POST /api/signin/impact': async (req) => {
        const body = (await req.json()) as { core: string };
        return json(
          body.core === ''
            ? { affected: [{ kind: 'core', instance: 'hub', name: 'Hub', blocked: [{ user: 'bob', why: 'password only' }] }], unknown: '' }
            : { affected: [], unknown: '' }
        );
      },
      'PUT /api/signin/core/hub': () => refusal(409, 'the last administrators sign in with YubiKey touch', 'last_admin_method'),
    });
    const card = await screen.findByRole('region', { name: 'Core pages' });
    expect(card.querySelector('table')).toBeNull();
    await waitFor(() => expect(sel('portal')).not.toBeDisabled());
    expect(sel('portal').value).toBe('pw-code');
    expect([...sel('portal').options].map((o) => o.value)).toEqual(['', 'strong', 'passkey', 'pw-code', 'family', 'certs']);
    expect([...sel('hub').options].map((o) => o.value)).not.toContain('pw-code');
    expect(card.querySelector('[data-signin-corewarn="metrics"]')!.textContent).toBe(METRICS_WARNING);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Back to the default blocks bob: the dialog; Cancel puts the pick back.
    fireEvent.change(sel('hub'), { target: { value: '' } });
    const dlg = await screen.findByRole('dialog');
    expect(within(dlg).getByRole('heading', { name: 'Use the default for Hub?' })).toBeTruthy();
    fireEvent.click(document.querySelector('[data-signin-action="impact-cancel"]')!);
    await waitFor(() => expect(sel('hub').value).toBe('strong'));
    expect(signinWrites(calls)).toEqual(['POST /api/signin/impact']);

    // A refusal: under the pick, the view read again, the pick shows the Hub's.
    calls.length = 0;
    const before = reads();
    fireEvent.change(sel('hub'), { target: { value: 'family' } });
    const err = await waitFor(() => {
      const e = document.querySelector('[data-signin-err="core:hub"]');
      expect(e?.textContent).toBe('the last administrators sign in with YubiKey touch');
      return e as HTMLElement;
    });
    expect(err.getAttribute('role')).toBe('alert');
    expect(sel('hub').closest('[data-signin-core-row]')!.contains(err)).toBe(true);
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(sel('hub').value).toBe('strong');
    expect(signinWrites(calls)).toEqual(['POST /api/signin/impact', 'PUT /api/signin/core/hub']);
  });
});
