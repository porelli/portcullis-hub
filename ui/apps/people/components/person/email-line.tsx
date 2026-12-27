'use client';

/**
 * The email line (web/directory.js emailVerifyHtml; the mockup's details):
 * the address, its state tag, then
 *   - one's own unverified address: Verify email → the 8-digit code with
 *     Confirm and Send a new code (contract §9.8);
 *   - can.mark_verified: Mark verified…, a confirm (Cancel focused).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { BadgeCheck, Mail } from 'lucide-react';
import { requestJSON } from '@portcullis/api';
import {
  Badge,
  Button,
  Input,
  Label,
  Mono,
  confirm,
  formatHubHHMM,
  invalidateDirectory,
  toast,
  useSession,
} from '@portcullis/ui';
import { confirmEmailCode, emailError, emailOutcome, sendEmailCode, type EmailState } from '../../lib/person/email';
import type { PersonUser } from '../../lib/person/viewer';

export interface EmailLineProps {
  user: PersonUser;
  self: boolean;
  markVerified: boolean;
}

export function EmailLine({ user, self, markVerified }: EmailLineProps) {
  const qc = useQueryClient();
  const zone = useSession().time_zone || 'UTC';
  const [st, setSt] = React.useState<EmailState | null>(null);
  const [code, setCode] = React.useState('');
  const [bad, setBad] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const codeRef = React.useRef<HTMLInputElement>(null);
  const u = user.username;

  // Another person's page: nothing of this one's form.
  React.useEffect(() => {
    setSt(null);
    setCode('');
    setBad('');
  }, [u]);

  if (!user.email) return null;
  const verified = user.email_verified === true;

  const send = async () => {
    setBusy(true);
    setBad('');
    try {
      const r = await sendEmailCode();
      setSt({ sent: true, expiresAt: r?.expires_at, note: '' });
      setCode('');
    } catch (err) {
      setSt((prev) => emailOutcome(prev, emailError(err)));
    } finally {
      setBusy(false);
      setTimeout(() => codeRef.current?.focus(), 0);
    }
  };
  const confirmCode = async () => {
    const c = code.trim();
    if (!/^[0-9]{8}$/.test(c)) {
      setBad('Enter the 8 digits from the email.');
      return;
    }
    setBad('');
    setBusy(true);
    try {
      await confirmEmailCode(c);
      setSt(null);
      setCode('');
      toast.success('Email verified');
      await invalidateDirectory(qc);
    } catch (err) {
      setSt((prev) => emailOutcome(prev, emailError(err)));
    } finally {
      setBusy(false);
    }
  };
  const mark = () =>
    void confirm({
      title: `Mark ${u}’s email as verified?`,
      body: (
        <p>
          Apps may trust <Mono>{user.email}</Mono> to recognise them. Only do this if you have confirmed the address
          with them.
        </p>
      ),
      confirmLabel: 'Mark verified',
      hooks: { approve: 'act=email-mark-verified' },
      onApprove: async () => {
        await requestJSON(`/api/directory/users/${encodeURIComponent(u)}/email/verified`, { method: 'POST', body: {} });
        toast.success(`${u}'s email is marked verified`);
        await invalidateDirectory(qc);
      },
    });

  const own = self && !verified;
  const note = st
    ? st.note || (st.sent ? `We sent a code to ${user.email}. It expires at ${expires(st.expiresAt, zone)}.` : '')
    : '';
  return (
    <div data-pp-email={u} className="min-w-0 space-y-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Mono className="break-all">{user.email}</Mono>
        {verified ? (
          <Badge variant="success" data-email-state="verified">
            <BadgeCheck className="mr-1 size-3.5" aria-hidden="true" />
            Verified
          </Badge>
        ) : (
          <Badge variant="warn" data-email-state="unverified">
            Not verified
          </Badge>
        )}
        {own && !st?.sent && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            write
            data-act="email-verify-send"
            data-user={u}
            onClick={send}
            disabled={busy}
          >
            <Mail className="size-4" aria-hidden="true" />
            Verify email
          </Button>
        )}
        {markVerified && !verified && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            write
            data-act="email-mark-verified"
            data-user={u}
            onClick={mark}
          >
            <BadgeCheck className="size-4" aria-hidden="true" />
            Mark verified…
          </Button>
        )}
      </div>
      {own && st?.sent && (
        <div className="pd-email-code space-y-1">
          <Label htmlFor="pd-email-code">Code from the email</Label>
          <div className="flex flex-wrap items-center gap-2">
            <Input
              ref={codeRef}
              id="pd-email-code"
              className="w-40 font-mono"
              inputMode="numeric"
              autoComplete="one-time-code"
              maxLength={8}
              value={code}
              aria-invalid={bad ? true : undefined}
              aria-describedby={bad ? 'pd-email-code-err' : undefined}
              onChange={(e) => setCode(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void confirmCode();
              }}
            />
            <Button
              type="button"
              size="sm"
              write
              data-act="email-verify-confirm"
              data-user={u}
              onClick={confirmCode}
              disabled={busy}
            >
              Confirm
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              write
              data-act="email-verify-send"
              data-user={u}
              onClick={send}
              disabled={busy}
            >
              Send a new code
            </Button>
          </div>
          {bad && (
            <p id="pd-email-code-err" role="alert" className="text-sm text-danger-text">
              {bad}
            </p>
          )}
        </div>
      )}
      {own && note && (
        <p role="status" className="text-sm text-text-muted">
          {note}
        </p>
      )}
    </div>
  );
}

function expires(iso: string | undefined, zone: string): string {
  if (!iso) return '—';
  try {
    return formatHubHHMM(iso, zone);
  } catch {
    return '—';
  }
}
