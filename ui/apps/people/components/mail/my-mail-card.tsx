'use client';

/**
 * <MyMailCard>: one's own mail passwords on the Sign-in page (the old
 * loadMail / mailHtml; contract §5.1 "Mail passwords"): GET /api/me/mail.
 *   - a 404 (no mailbox, mail off) hides the card; another failure says
 *     "Mail passwords aren’t available: <the Hub's words>";
 *   - the settings for a mail app, the addresses;
 *   - the passwords by `state` (never `status`): Revoke… on an active one
 *     only, else its state's words (an unknown state fails closed);
 *   - + New mail password… (a fresh sign-in, then the password once),
 *     locked at the limit;
 *   - read-only while an administrator is signed in as this person.
 * The new password never enters the query cache: the sheet hands it
 * straight to the shown-once dialog.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Lock, Mail } from 'lucide-react';
import {
  ApiError,
  requestJSON,
  type CreatedMailPasswordAnswer,
  type FreshAuthInfo,
  type MyMailView,
} from '@portcullis/api';
import { Badge, Button, Mono, confirm, useDay } from '@portcullis/ui';
import { mailMeta, passwordStateWords, type MailTone } from '../../lib/mail-passwords';
import { mailFull, mailSettingsText } from '../../lib/mail';
import { SignInStatus } from '../signin/signin-status';
import { OnceDialog, type OnceAnswer } from '../signin/self/once-dialog';
import { MailCreateSheet } from './mail-create-sheet';

export const MY_MAIL_KEY = ['me-mail'] as const;

const TONE: Record<MailTone, 'success' | 'warn' | 'danger' | 'outline'> = {
  ok: 'success',
  warn: 'warn',
  danger: 'danger',
  off: 'outline',
};

/** The mail view; null when the card is hidden (404). */
export function useMyMail() {
  return useQuery({
    queryKey: MY_MAIL_KEY,
    retry: false,
    queryFn: async (): Promise<MyMailView | null> => {
      try {
        return await requestJSON<MyMailView>('/api/me/mail');
      } catch (e) {
        if (e instanceof ApiError && e.status === 404) return null;
        throw e;
      }
    },
  });
}

export interface MyMailCardProps {
  /** An administrator is signed in as this person: nothing is offered. */
  readOnly: boolean;
  /** The Sign-in view's fresh sign-in (null until it is read: + New waits for it). */
  freshAuth: FreshAuthInfo | null | undefined;
}

export function MyMailCard({ readOnly, freshAuth }: MyMailCardProps) {
  const qc = useQueryClient();
  const day = useDay();
  const q = useMyMail();
  const [creating, setCreating] = React.useState(false);
  const [once, setOnce] = React.useState<OnceAnswer | null>(null);
  const [status, setStatus] = React.useState<{ text: string; warn?: boolean }>({ text: '' });

  if (q.data === null) return null;
  const v = q.data;
  const refetch = () => qc.invalidateQueries({ queryKey: MY_MAIL_KEY });

  const revoke = (id: string, label: string) =>
    void confirm({
      title: `Revoke the mail password “${label}”?`,
      body: <p>Mail apps using it stop at once.</p>,
      confirmLabel: 'Revoke',
      danger: true,
      onApprove: async () => {
        await requestJSON(`/api/me/mail/passwords/${encodeURIComponent(id)}`, { method: 'DELETE' });
        setStatus({ text: `Revoked “${label}”.` });
        void refetch();
      },
    });

  const created = (answer: CreatedMailPasswordAnswer) => {
    setCreating(false);
    if (v) setOnce({ kind: 'mail', answer, settings: mailSettingsText(v) });
    void refetch();
  };

  const full = v ? mailFull(v) : true;
  const pw = v?.passwords || [];

  return (
    <section
      data-msi-mail=""
      aria-labelledby="msi-mail-h"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="msi-mail-h" className="flex items-center gap-2 text-lg font-semibold">
        <Mail className="size-4" aria-hidden="true" />
        Mail passwords
      </h2>
      {q.isError ? (
        <p role="alert" className="text-sm text-text-muted">
          Mail passwords aren’t available: {q.error instanceof Error ? q.error.message : String(q.error)}
        </p>
      ) : !v ? (
        <p className="text-sm text-text-muted">Loading…</p>
      ) : (
        <div data-msi-mail-body="" className="space-y-3">
          <p className="text-sm text-text-muted">
            Each device or mail app gets its own password. It works for mail only (never to sign in here), and you see
            it once.
          </p>
          <dl className="grid min-w-0 grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
            <dt className="text-text-muted">Username</dt>
            <dd className="min-w-0 break-all">
              <Mono>{v.username}</Mono>
            </dd>
            <dt className="text-text-muted">Incoming (IMAP)</dt>
            <dd className="min-w-0 break-words">
              <Mono>{`${v.server} · port ${v.imaps} · SSL/TLS`}</Mono>
            </dd>
            <dt className="text-text-muted">Outgoing (SMTP)</dt>
            <dd className="min-w-0 break-words">
              <Mono>{`${v.server} · port ${v.submissions} · SSL/TLS (or ${v.submission} · STARTTLS)`}</Mono>
            </dd>
            <dt className="text-text-muted">Addresses</dt>
            <dd className="min-w-0 break-words">
              {(v.addresses || []).map((a, i) => (
                <React.Fragment key={a}>
                  {i ? ', ' : ''}
                  <Mono>{a}</Mono>
                </React.Fragment>
              ))}
            </dd>
          </dl>
          <h3 className="text-sm font-semibold">Your mail passwords</h3>
          {pw.length === 0 ? (
            <p className="text-sm text-text-muted">No mail passwords yet.</p>
          ) : (
            <ul className="divide-y divide-border text-sm">
              {pw.map((p) => {
                const st = passwordStateWords(p);
                const active = p.state === 'active';
                return (
                  <li
                    key={p.id}
                    data-msi-mailpw={p.id}
                    className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1.5"
                  >
                    <b className="min-w-0 break-words">{p.label}</b>
                    <span className="text-text-muted">{mailMeta(p, day)}</span>
                    <span className="flex-1" />
                    {active && !readOnly ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        write
                        data-msi-act="mail-revoke"
                        data-mail-id={p.id}
                        data-mail-label={p.label}
                        onClick={() => revoke(p.id, p.label)}
                      >
                        Revoke…<span className="sr-only">{` “${p.label}”`}</span>
                      </Button>
                    ) : (
                      st.word && <Badge variant={TONE[st.tone]}>{st.word}</Badge>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {readOnly ? (
              <span className="text-sm text-text-muted">Read-only while you are signed in as someone else.</span>
            ) : (
              <>
                <Button
                  type="button"
                  size="sm"
                  write
                  data-msi-act="mail-create"
                  disabled={full || !freshAuth}
                  aria-describedby={full ? 'msi-mail-full' : undefined}
                  onClick={() => {
                    setStatus({ text: '' });
                    setCreating(true);
                  }}
                >
                  <Lock className="size-4" aria-hidden="true" />+ New mail password…
                </Button>
                {full && (
                  <span id="msi-mail-full" className="inline-flex items-center gap-1 text-sm text-text-muted">
                    <Lock className="size-3.5" aria-hidden="true" />
                    {`At most ${v.max_passwords || 0} mail passwords: revoke one first.`}
                  </span>
                )}
              </>
            )}
          </div>
          <div data-msi-panel="mail">
            <SignInStatus panel text={status.text} warn={status.warn} />
          </div>
          {!readOnly && freshAuth && (
            <MailCreateSheet
              open={creating}
              onClose={() => setCreating(false)}
              freshAuth={freshAuth}
              onCreated={created}
            />
          )}
        </div>
      )}
      {once && <OnceDialog {...once} onClosed={() => setOnce(null)} />}
    </section>
  );
}
