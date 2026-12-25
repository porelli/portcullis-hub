// Review Focus 5: the relaxed window's time is the Hub's (Europe/Rome),
// never the browser's: the browser's zone is set far from both.
process.env.TZ = 'Pacific/Auckland';

/**
 * Plan 7b Task 7: a plan's CAA (was web/dns.js caaLine; data-dns-caa):
 * the issuer, the pinned account (the full account URI in title and for
 * screen readers), "Would issue now" exactly as the server says, and the
 * certificate account switch's note (notes choice 8).
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { DNSPlanCAA } from '@portcullis/api';
import { AXE_RULES, stubWide } from '../../../test/test-render';
import { DNSCAA } from './dns-caa';
import { ACCOUNT_URI, renderNetwork, serveNetwork } from './test-helpers';

beforeEach(() => {
  stubWide(true);
  vi.useFakeTimers({ toFake: ['Date'], now: new Date('2026-12-22T11:00:00Z') });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const CAA: DNSPlanCAA = {
  issuer: 'letsencrypt.org',
  account_uri: ACCOUNT_URI,
  account: 'acme-v02…/acct/2184',
  would_issue: false,
  relaxed: null,
};

const fact = (root: Element, label: string) => {
  const k = [...root.querySelectorAll('dt')].find((d) => d.textContent === label)!;
  return k.nextElementSibling as HTMLElement;
};

async function show(caa: DNSPlanCAA) {
  serveNetwork({}, { timeZone: 'Europe/Rome' });
  const r = renderNetwork(<DNSCAA caa={caa} />);
  await waitFor(() => expect(r.container.querySelector('[data-dns-caa]')).not.toBeNull());
  return r.container.querySelector('[data-dns-caa]')!;
}

describe('a plan’s CAA', () => {
  it('issuer, account and would issue as given', async () => {
    let root = await show(CAA);
    expect(fact(root, 'CAA issuer').textContent).toBe('letsencrypt.org');
    const acct = fact(root, 'Pinned to account');
    expect(acct.querySelector(`[title="${ACCOUNT_URI}"]`)).not.toBeNull();
    expect(acct.querySelector('.sr-only')!.textContent).toBe(ACCOUNT_URI);
    expect(acct.textContent).toContain('acme-v02…/acct/2184');
    expect(fact(root, 'Would issue now').textContent).toBe('no');
    expect(root.textContent).not.toContain('Certificate account switch');
    expect((await axe(root, AXE_RULES)).violations).toEqual([]);
    cleanup();

    root = await show({ ...CAA, account: '', account_uri: '', would_issue: true });
    expect(fact(root, 'Pinned to account').textContent).toBe('CA-only');
    expect(fact(root, 'Would issue now').textContent).toBe('yes');
    cleanup();

    // No issuer: skipped, and would issue is still the server's own answer.
    root = await show({ ...CAA, issuer: '', account: '', account_uri: '', would_issue: false });
    expect(fact(root, 'CAA issuer').textContent).toBe('skipped (unknown CA)');
    expect(fact(root, 'Would issue now').textContent).toBe('no');
    cleanup();

    // Markup in an account is text.
    root = await show({ ...CAA, account: '<img src=x onerror=alert(1)>', account_uri: '<b>x</b>' });
    expect(root.querySelector('img, b')).toBeNull();
  });

  it('the account switch note, with and without until', async () => {
    expect(new Date('2026-12-22T11:40:00Z').getHours()).not.toBe(12); // the browser's zone isn't Rome's
    let root = await show({ ...CAA, relaxed: { cause: 'account_switch', until: '2026-12-22T11:40:00Z' } });
    expect(root.textContent).toContain('Certificate account switch');
    const note = await screen.findByText(/CAA is relaxed to/);
    const box = note.closest('[data-caa-relaxed]')!;
    expect(box.textContent).toBe(
      'Switching to the production CA account. CAA is relaxed to “letsencrypt.org, any account” until the old answers expire everywhere: earliest 22 Dec, 12:40. Then the next ./portcullis up pins the new account again. Nothing to do here.'
    );
    expect(box.querySelector('b, strong')!.textContent).toBe('Switching to the production CA account.');
    expect(box.querySelector('code')!.textContent).toBe('./portcullis up');
    expect(root.textContent).toContain(
      'The settle point is kept on the server (never in backups). An unknown TTL fails closed: nothing is written.'
    );
    expect((await axe(root, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // until null: never a time, the server's next check.
    root = await show({ ...CAA, relaxed: { cause: 'account_switch', until: null } });
    expect(root.querySelector('[data-caa-relaxed]')!.textContent).toContain("until the server's next check.");
    expect(root.querySelector('[data-caa-relaxed]')!.textContent).not.toContain('earliest');
    cleanup();

    // pin_removed and unknown: the pin's words.
    const PIN = 'CAA is relaxed to “letsencrypt.org, any account” until the old pin\'s answers expire everywhere: earliest 22 Dec, 12:40.';
    root = await show({ ...CAA, relaxed: { cause: 'pin_removed', until: '2026-12-22T11:40:00Z' } });
    expect(root.querySelector('[data-caa-relaxed]')!.textContent).toBe(PIN);
    cleanup();
    root = await show({ ...CAA, relaxed: { cause: 'unknown', until: '2026-12-22T11:40:00Z' } });
    expect(root.querySelector('[data-caa-relaxed]')!.textContent).toBe(PIN);
    expect(root.textContent).toContain('Certificate account switch');
    // Would issue is still exactly the server's.
    expect(fact(root, 'Would issue now').textContent).toBe('no');
    cleanup();
    root = await show({
      ...CAA,
      would_issue: true,
      relaxed: { cause: 'some_new_cause' as 'unknown', until: null },
    });
    expect(root.querySelector('[data-caa-relaxed]')!.textContent).toBe(
      "CAA is relaxed to “letsencrypt.org, any account” until the server's next check."
    );
    expect(fact(root, 'Would issue now').textContent).toBe('yes');
  });
});
