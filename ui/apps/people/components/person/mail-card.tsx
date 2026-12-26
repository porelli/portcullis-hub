'use client';

/**
 * <MailCard>: a person's Mail (the old personMailHtml / loadPersonMail):
 * GET /api/directory/users/{u}/mail. A 403 or 404 hides the card (no
 * mail, or not the caller's to see), as the old page did.
 *   - the addresses, or "No mailbox: <u> isn’t in mail_users.";
 *   - an administrator's aliases (can.mail_aliases, with a mailbox): one
 *     per line, Save aliases PUTs {aliases}, a refusal inline;
 *   - the mail passwords by state (never `status`); an active one gets
 *     Revoke… when can.mail_revoke;
 *   - only the person creates a mail password: never offered here.
 * `can` is the Sign-in view's (shared query): until it is read, nothing
 * is offered.
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Mail } from 'lucide-react';
import { ApiError, requestJSON, type PersonMailView } from '@portcullis/api';
import { Badge, Button, Label, Mono, confirm, toast, useDay } from '@portcullis/ui';
import { isActive, mailMeta, passwordStateWords, type MailTone } from '../../lib/mail-passwords';
import { usePersonSignIn } from './signin-card';

export const personMailKey = (u: string) => ['person-mail', u] as const;

const TONE: Record<MailTone, 'success' | 'warn' | 'danger' | 'outline'> = {
  ok: 'success',
  warn: 'warn',
  danger: 'danger',
  off: 'outline',
};

/** The mail view; null when the card is hidden (403 or 404). */
function usePersonMail(user: string) {
  return useQuery({
    queryKey: personMailKey(user),
    retry: false,
    queryFn: async (): Promise<PersonMailView | null> => {
      try {
        return await requestJSON<PersonMailView>(`/api/directory/users/${encodeURIComponent(user)}/mail`);
      } catch (e) {
        if (e instanceof ApiError && (e.status === 403 || e.status === 404)) return null;
        throw e;
      }
    },
  });
}

export function MailCard({ user }: { user: string }) {
  const qc = useQueryClient();
  const day = useDay();
  const q = usePersonMail(user);
  const can = usePersonSignIn(user).data?.can;
  const [aliases, setAliases] = React.useState<string | null>(null);
  const [aliasErr, setAliasErr] = React.useState('');
  const [saving, setSaving] = React.useState(false);
  const path = `/api/directory/users/${encodeURIComponent(user)}/mail`;

  if (q.data === null) return null;
  const v = q.data;
  const addrs = v?.addresses || [];
  const shown = aliases ?? (v?.aliases || []).join('\n');

  const save = async () => {
    setSaving(true);
    setAliasErr('');
    const list = shown
      .split('\n')
      .map((x) => x.trim())
      .filter(Boolean);
    try {
      await requestJSON(path, { method: 'PUT', body: { aliases: list } });
      setAliases(null);
      toast.success('Aliases saved');
      await qc.invalidateQueries({ queryKey: personMailKey(user) });
    } catch (e) {
      setAliasErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };
  const revoke = (id: string, label: string) =>
    void confirm({
      title: `Revoke ${user}’s mail password “${label}”?`,
      body: <p>Mail apps using it stop at once.</p>,
      confirmLabel: 'Revoke',
      danger: true,
      onApprove: async () => {
        await requestJSON(`${path}/passwords/${encodeURIComponent(id)}`, { method: 'DELETE' });
        await qc.invalidateQueries({ queryKey: personMailKey(user) });
      },
    });

  return (
    <section
      id="pp-mail"
      data-pp-mail={user}
      aria-labelledby="pd-pp-mail-h"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-pp-mail-h" className="flex items-center gap-2 text-lg font-semibold">
        <Mail className="size-4" aria-hidden="true" />
        Mail
      </h2>
      <div data-pp-mail-body="" className="space-y-3">
        {q.isError ? (
          <p role="alert" className="text-sm text-danger-text">
            Mail can’t be loaded: {q.error instanceof Error ? q.error.message : String(q.error)}.
          </p>
        ) : !v ? (
          <p className="text-sm text-text-muted">Loading…</p>
        ) : (
          <>
            {addrs.length ? (
              <p className="min-w-0 break-words text-sm">
                {addrs.map((a, i) => (
                  <React.Fragment key={a}>
                    {i ? ', ' : ''}
                    <Mono>{a}</Mono>
                  </React.Fragment>
                ))}
              </p>
            ) : (
              <p className="text-sm text-text-muted">No mailbox: {user} isn’t in mail_users.</p>
            )}
            {can?.mail_aliases === true && addrs.length > 0 && (
              <div className="space-y-1">
                <Label htmlFor="pd-pp-aliases">Aliases</Label>
                <textarea
                  id="pd-pp-aliases"
                  data-pp-aliases=""
                  rows={3}
                  value={shown}
                  aria-describedby={aliasErr ? 'pd-pp-aliases-hint pd-pp-aliases-err' : 'pd-pp-aliases-hint'}
                  aria-invalid={aliasErr ? true : undefined}
                  onChange={(e) => {
                    setAliases(e.target.value);
                    setAliasErr('');
                  }}
                  className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-sm"
                />
                <p id="pd-pp-aliases-hint" className="text-xs text-text-muted">
                  One address per line, on a mail domain.
                </p>
                {aliasErr && (
                  <p id="pd-pp-aliases-err" role="alert" className="text-sm text-danger-text">
                    {aliasErr}
                  </p>
                )}
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  write
                  data-act="mail-aliases-save"
                  data-user={user}
                  disabled={saving}
                  onClick={() => void save()}
                >
                  Save aliases
                </Button>
              </div>
            )}
            <h3 className="text-sm font-semibold">Mail passwords</h3>
            {(v.passwords || []).length === 0 ? (
              <p className="text-sm text-text-muted">None.</p>
            ) : (
              <ul className="divide-y divide-border text-sm">
                {(v.passwords || []).map((p) => {
                  const st = passwordStateWords(p);
                  return (
                    <li key={p.id} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 py-1.5">
                      <span className="min-w-0 break-words font-medium">{p.label}</span>
                      <span className="text-text-muted">{mailMeta(p, day)}</span>
                      {st.word && <Badge variant={TONE[st.tone]}>{st.word}</Badge>}
                      <span className="flex-1" />
                      {isActive(p) && can?.mail_revoke === true && (
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          write
                          data-act="mail-pw-revoke"
                          data-user={user}
                          data-id={p.id}
                          data-label={p.label}
                          onClick={() => revoke(p.id, p.label)}
                        >
                          Revoke…
                        </Button>
                      )}
                    </li>
                  );
                })}
              </ul>
            )}
            <p className="text-sm text-text-muted">Only {user} can create a mail password, on their Sign-in page.</p>
          </>
        )}
      </div>
    </section>
  );
}
