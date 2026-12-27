/** Plan 9e Task 2: one's own mail passwords' helpers. */
import { describe, it, expect } from 'vitest';
import type { MailPasswordView } from '@portcullis/api';
import { EXPIRY, activeCount, mailFull, mailSettingsText } from '../lib/mail';
import { mailPw, myMail } from './self-fixtures';

describe('mail helpers', () => {
  it('settings text, active count and the limit', () => {
    expect(mailSettingsText(myMail())).toBe(
      'IMAP mail.example.org:993 SSL/TLS · SMTP mail.example.org:465 SSL/TLS · username bob@example.org'
    );
    const four = [1, 2, 3, 4].map((i) => mailPw({ id: `a${i}` }));
    const reset = mailPw({ id: 'r', state: 'reset_by_restore', status: 'voided' });
    expect(activeCount(myMail({ passwords: [...four, reset] }))).toBe(4);
    expect(mailFull(myMail({ passwords: [...four, reset], max_passwords: 5 }))).toBe(false);
    expect(mailFull(myMail({ passwords: [...four, mailPw({ id: 'a5' })], max_passwords: 5 }))).toBe(true);
    // Only state === 'active' counts: status, unknown and missing states don't.
    const odd = [
      mailPw({ id: 'x', state: 'something_new' as MailPasswordView['state'] }),
      mailPw({ id: 'y', status: 'active', state: 'reset_by_restore' }),
    ];
    expect(activeCount(myMail({ passwords: odd }))).toBe(0);
    // A missing limit locks + New (fail closed).
    expect(mailFull(myMail({ max_passwords: undefined as never }))).toBe(true);
    expect(EXPIRY.map((e) => e[0])).toEqual(['none', '90d', '1y']);
  });
});
