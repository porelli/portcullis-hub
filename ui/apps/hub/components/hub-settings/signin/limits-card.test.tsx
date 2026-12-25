/**
 * Plan 7a Task 4: the Limits card (the old limitsHtml / saveLimits): three
 * number fields with their bounds, the Hub's warning in amber, the
 * problem under the field it names with Save off, and Save limits PUTting
 * the three numbers; the answer is merged into the view. Never asks the
 * Hub first.
 */
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { LimitsView, SignInView } from '@portcullis/api';
import { LimitsCard } from './limits-card';
import { SIGNIN_KEY } from '../../../lib/hub-settings/signin/queries';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { signinView } from '../../../test/fixtures/signin';
import { countsInvalidated, mountCard, refusal, seedCounts, signinWrites } from '../../../test/signin-cards';
import { json } from '../../../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const WARNING =
  'Browser certificates last at most 30 days here (the core’s CLIENT_CERT_TTL). 2 people hold certificates from before the lifetime was lowered: they stay valid until they expire.';

const field = (key: string) => document.querySelector(`[data-signin-limit="${key}"]`) as HTMLInputElement;
const save = () => document.querySelector('[data-signin-action="limits-save"]') as HTMLButtonElement;

describe('<LimitsCard>', () => {
  it('bounds, the warning and Save limits', async () => {
    stubWide(true);
    const answer: LimitsView = {
      limits: { browser_cert_days: 25, browser_cert_max_active: 3, history_days: 365 },
      ceiling_days: 30,
      effective: { browser_cert_days: 25, browser_cert_max_active: 3, history_days: 365 },
    };
    const { container, calls, client } = mountCard((v) => <LimitsCard view={v} />, [signinView({ warning: WARNING })], {
      'PUT /api/signin/limits': () => json(answer),
    });
    const card = await screen.findByRole('region', { name: 'Limits' });
    expect(card.id).toBe('si-limits');
    expect(card.hasAttribute('data-signin-limits')).toBe(true);
    expect(card.textContent).toContain('Browser certificates and the sign-in history.');
    const warn = card.querySelector('[data-signin-limits-warning]')!;
    expect(warn.textContent).toBe(WARNING);

    // Three fields, each described by its hint with its bounds, its unit beside it (the mockup's words).
    expect([...card.querySelectorAll('[data-signin-limit]')].map((i) => i.getAttribute('data-signin-limit'))).toEqual([
      'browser_cert_days',
      'browser_cert_max_active',
      'history_days',
    ]);
    const hints: Record<string, string> = {
      browser_cert_days: 'The most a person can pick when creating one (1–30).',
      browser_cert_max_active: '1–20',
      history_days: 'Also how long Keycloak keeps its sign-in events (30–3650).',
    };
    const units: Record<string, string> = { browser_cert_days: 'days', browser_cert_max_active: 'valid at once', history_days: 'days' };
    for (const [key, unit] of Object.entries(units)) expect(field(key).nextElementSibling!.textContent).toBe(unit);
    for (const [key, hint] of Object.entries(hints)) {
      const i = field(key);
      expect(i.getAttribute('aria-describedby')).toBe(`si-lim-${key}`);
      const small = document.getElementById(`si-lim-${key}`)!;
      expect(small.tagName).toBe('SMALL');
      expect(small.textContent).toBe(hint);
    }
    expect(screen.getByRole('spinbutton', { name: 'Browser certificate lifetime' })).toBe(field('browser_cert_days'));
    expect(field('browser_cert_days').value).toBe('30');
    expect(save()).toBeDisabled();
    expect(save().textContent).toBe('Save limits');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Each field's live region is there before any problem (empty), so the
    // words are announced when they come.
    const live = document.getElementById('si-lim-browser_cert_days-err')!;
    expect(live.getAttribute('aria-live')).toBe('polite');
    expect(live.textContent).toBe('');
    expect(field('browser_cert_days').contains(live)).toBe(false);

    // 45 with a ceiling of 30: the words under the field, Save off.
    fireEvent.change(field('browser_cert_days'), { target: { value: '45' } });
    const problem = 'Browser certificate lifetime must be a whole number from 1 to 30.';
    const err = await screen.findByText(problem);
    expect(field('browser_cert_days').closest('[data-signin-limit-row]')!.contains(err)).toBe(true);
    expect(field('browser_cert_days').getAttribute('aria-invalid')).toBe('true');
    expect(field('browser_cert_days').getAttribute('aria-errormessage')).toBe(err.id);
    expect(err).toBe(live);
    expect(field('history_days').hasAttribute('aria-invalid')).toBe(false);
    expect(save()).toBeDisabled();
    expect(card.querySelector('[data-card-changes]')!.textContent).toBe('1 change');
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(save());
    expect(signinWrites(calls)).toEqual([]);

    // 25: Save on; the PUT carries the three numbers; the answer is merged in.
    seedCounts(client);
    fireEvent.change(field('browser_cert_days'), { target: { value: '25' } });
    expect(screen.queryByText(problem)).toBeNull();
    expect(save()).not.toBeDisabled();
    fireEvent.click(save());
    await screen.findByText('Limits saved.');
    expect(signinWrites(calls)).toEqual(['PUT /api/signin/limits']);
    expect(calls.find((c) => c.method === 'PUT')!.body).toEqual({
      browser_cert_days: 25,
      browser_cert_max_active: 3,
      history_days: 365,
    });
    await waitFor(() => expect(card.querySelector('[data-signin-limits-warning]')).toBeNull());
    const v = client.getQueryData<SignInView>(SIGNIN_KEY)!;
    expect(v.limits.browser_cert_days).toBe(25);
    expect(v.warning).toBeUndefined();
    expect(v.methods).toHaveLength(7);
    expect(field('browser_cert_days').value).toBe('25');
    expect(card.querySelector('[data-card-changes]')!.textContent).toBe('No changes');
    expect(countsInvalidated(client)).toBe(true);
  });

  it('a refusal shows under the card and the view is read again', async () => {
    stubWide(false);
    const { calls, reads, client } = mountCard((v) => <LimitsCard view={v} />, [signinView()], {
      'PUT /api/signin/limits': () => refusal(400, 'history_days must be from 30 to 3650'),
    });
    const card = await screen.findByRole('region', { name: 'Limits' });
    seedCounts(client);
    fireEvent.change(field('history_days'), { target: { value: '400' } });
    const before = reads();
    fireEvent.click(save());
    const err = await waitFor(() => {
      const e = card.querySelector('[data-signin-err="limits"]');
      expect(e?.textContent).toBe('history_days must be from 30 to 3650');
      return e as HTMLElement;
    });
    expect(err.getAttribute('role')).toBe('alert');
    await waitFor(() => expect(reads()).toBeGreaterThan(before));
    expect(signinWrites(calls)).toEqual(['PUT /api/signin/limits']);
    expect(countsInvalidated(client)).toBe(true);
    // The draft stays: the admin's value is still there to fix.
    expect(field('history_days').value).toBe('400');
    expect(within(card).queryByText('Limits saved.')).toBeNull();
  });
});
