/**
 * Email verification with a code (contract §9.8; the old emailCodeOutcome):
 * the code form's state after a failed send or confirm.
 */
import { ApiError, requestResult, unwrap } from '@portcullis/api';

export type EmailState = {
  /** A code was sent and can still be typed. */
  sent: boolean;
  expiresAt?: string;
  note: string;
};

/** A failed send or confirm: the status, the text, and the 400 answer's attempts_left. */
export type EmailError = { status: number; message: string; attemptsLeft?: number };

export function emailOutcome(prev: EmailState | null, err: EmailError): EmailState {
  const base: EmailState = { sent: !!prev?.sent, expiresAt: prev?.expiresAt, note: '' };
  if (err.status === 400 && typeof err.attemptsLeft === 'number') {
    const n = err.attemptsLeft;
    return n > 0
      ? { ...base, note: `Wrong code: ${n} ${n === 1 ? 'try' : 'tries'} left.` }
      : { ...base, sent: false, note: 'Wrong code again: this code is used up. Ask for a new one.' };
  }
  if (err.status === 410) return { ...base, sent: false, note: err.message };
  return { ...base, note: err.message };
}

/** An error as an EmailError (any thrown value). */
export function emailError(err: unknown): EmailError {
  if (err instanceof EmailCodeError) return { status: 400, message: err.message, attemptsLeft: err.attemptsLeft };
  if (err instanceof ApiError) return { status: err.status, message: err.message };
  return { status: 0, message: err instanceof Error ? err.message : String(err) };
}

/** The 400 answer {"attempts_left": n}: a wrong code. */
export class EmailCodeError extends Error {
  constructor(public attemptsLeft: number) {
    super('wrong code');
    this.name = 'EmailCodeError';
  }
}

/** POST /api/me/email/verify: a code is sent to one's own address. */
export async function sendEmailCode(): Promise<{ expires_at?: string }> {
  const r = await requestResult('/api/me/email/verify', { method: 'POST', body: {} });
  return unwrap<{ expires_at?: string }>(r);
}

/** POST /api/me/email/verify/confirm {code}; a wrong code throws EmailCodeError. */
export async function confirmEmailCode(code: string): Promise<void> {
  const r = await requestResult('/api/me/email/verify/confirm', { method: 'POST', body: { code } });
  const e = r.error as { attempts_left?: unknown } | undefined;
  if (r.response?.status === 400 && e && typeof e === 'object' && typeof e.attempts_left === 'number') {
    throw new EmailCodeError(e.attempts_left);
  }
  await unwrap<unknown>(r);
}
