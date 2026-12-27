import { describe, it, expect } from 'vitest';
import { ApiError } from '@portcullis/api';
import { EmailCodeError, emailError, emailOutcome } from '../lib/person/email';

describe('emailOutcome', () => {
  it('outcomes from attempts_left, 410 and other errors', () => {
    const sent = { sent: true, expiresAt: '2026-12-22T09:44:00Z', note: '' };
    expect(emailOutcome(sent, emailError(new EmailCodeError(2)))).toEqual({
      ...sent,
      note: 'Wrong code: 2 tries left.',
    });
    expect(emailOutcome(sent, emailError(new EmailCodeError(1))).note).toBe('Wrong code: 1 try left.');
    expect(emailOutcome(sent, emailError(new EmailCodeError(0)))).toEqual({
      ...sent,
      sent: false,
      note: 'Wrong code again: this code is used up. Ask for a new one.',
    });
    expect(emailOutcome(sent, emailError(new ApiError('the code expired: ask for a new one', 410)))).toEqual({
      ...sent,
      sent: false,
      note: 'the code expired: ask for a new one',
    });
    // Any other error keeps the form as it was.
    expect(emailOutcome(sent, emailError(new ApiError('too many codes: wait a minute', 429)))).toEqual({
      ...sent,
      note: 'too many codes: wait a minute',
    });
    expect(emailOutcome(null, emailError(new Error('offline')))).toEqual({
      sent: false,
      expiresAt: undefined,
      note: 'offline',
    });
    // A 400 without attempts_left is just its text.
    expect(emailOutcome(sent, { status: 400, message: 'bad body' }).note).toBe('bad body');
  });
});
