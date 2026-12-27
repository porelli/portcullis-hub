/** Plan 9b Task 8: a mail password's words, from `state` only (contract §19.9). */
import { describe, it, expect } from 'vitest';
import type { MailPasswordView } from '@portcullis/api';
import { calendarDay, isActive, mailMeta, passwordStateWords } from '../lib/mail-passwords';

const pw = (over: Partial<MailPasswordView>): MailPasswordView => ({
  id: 'p1',
  label: 'Phone',
  created_at: '2026-03-02T10:00:00Z',
  expires_at: null,
  last_used: null,
  status: 'active',
  state: 'active',
  ...over,
});

describe('mail passwords', () => {
  it('words by state; unknown fails closed', () => {
    expect(passwordStateWords(pw({ state: 'active' }))).toEqual({ word: '', tone: 'ok' });
    expect(passwordStateWords(pw({ state: 'unconfirmed' }))).toEqual({
      word: 'not confirmed: the mail server can’t be read',
      tone: 'warn',
    });
    expect(passwordStateWords(pw({ state: 'reset_by_restore', status: 'voided' }))).toEqual({
      word: 'reset by a restore',
      tone: 'danger',
    });
    expect(
      passwordStateWords(
        pw({ state: 'provider_changed', status: 'voided', voided_reason: 'the mail provider is now Stalwart' })
      )
    ).toEqual({ word: 'the mail provider is now Stalwart', tone: 'danger' });
    expect(isActive(pw({ state: 'active' }))).toBe(true);
    expect(isActive(pw({ state: 'unconfirmed' }))).toBe(true);
    expect(isActive(pw({ state: 'reset_by_restore' }))).toBe(false);
    expect(isActive(pw({ state: 'provider_changed' }))).toBe(false);

    // An unknown state: "unknown", no Revoke, whatever `status` says.
    const odd = pw({ state: 'brand_new' as MailPasswordView['state'], status: 'active' });
    expect(passwordStateWords(odd)).toEqual({ word: 'unknown', tone: 'off' });
    expect(isActive(odd)).toBe(false);
    // `status` is never read.
    expect(passwordStateWords(pw({ state: 'active', status: 'voided' }))).toEqual({ word: '', tone: 'ok' });
    expect(isActive(pw({ state: 'active', status: 'voided' }))).toBe(true);

    // `status: active` never makes a reset row active.
    expect(passwordStateWords(pw({ status: 'active', state: 'reset_by_restore' }))).toEqual({
      word: 'reset by a restore',
      tone: 'danger',
    });
    expect(isActive(pw({ status: 'active', state: 'reset_by_restore' }))).toBe(false);

    const day = (iso: string | null | undefined) => (iso ? iso.slice(0, 10) : '—');
    expect(mailMeta(pw({}), day)).toBe('created 2026-03-02 · no expiry');
    expect(mailMeta(pw({ expires_at: '2026-06-01T00:00:00Z' }), day)).toBe('created 2026-03-02 · expires 2026-06-01');
  });

  it('words from state; unknown fails closed (Plan 9e: voided_on)', () => {
    // The provider change's day comes from voided_on, never the reason's text.
    expect(
      passwordStateWords(
        pw({ state: 'provider_changed', status: 'voided', voided_on: '2026-12-03', voided_reason: 'ignored text' })
      )
    ).toEqual({ word: 'the mail server changed on 3 Dec 2026: create a new mail password', tone: 'danger' });
    // A malformed day falls back to the reason as text.
    expect(passwordStateWords(pw({ state: 'provider_changed', voided_on: '2026-13-03', voided_reason: 'r' }))).toEqual({
      word: 'r',
      tone: 'danger',
    });
    expect(calendarDay('2026-01-09')).toBe('9 Jan 2026');
    expect(calendarDay('<b>')).toBe('');
    // A missing state and an odd one: "unknown", never active.
    const missing = pw({});
    delete (missing as Partial<MailPasswordView>).state;
    expect(passwordStateWords(missing)).toEqual({ word: 'unknown', tone: 'off' });
    expect(isActive(missing)).toBe(false);
    expect(passwordStateWords(pw({ state: 'x' as MailPasswordView['state'] }))).toEqual({
      word: 'unknown',
      tone: 'off',
    });
    expect(isActive(pw({ state: 'x' as MailPasswordView['state'] }))).toBe(false);
  });
});
