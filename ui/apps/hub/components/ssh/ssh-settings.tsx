'use client';

/**
 * Settings → SSH, the form (web/ssh.js renderSettings(); contract §18.16),
 * in three parts that Plan 7g's card (hub-settings/ssh/ssh-section.tsx)
 * shares:
 *
 *   - useSSHSettingsDraft(): GET /api/ssh/settings and 7.0's useCardDraft
 *     over {enabled, default_ttl_hours} (guardKey 'ssh', guardName 'SSH').
 *     save(): PUT /api/ssh/settings {enabled, default_ttl_hours} through
 *     useFreshRetry(): it goes out without a proof; the Hub asks for a
 *     fresh sign-in when switching on or raising the lifetime (kind
 *     fresh_auth_required): that refusal is kept as `error` with `retry`
 *     (for <FreshNote>, whose click opens the popup and sends the same body
 *     again with the proof). Nothing is ever re-sent without a proof. Done:
 *     saved(view), the toast "SSH settings saved.", every ['ssh'] read
 *     again (a retry that ends after the admin edited the draft keeps that
 *     draft on top of the Hub's answer). Every write ends
 *     with invalidateSettingsCounts. While
 *     impersonating (useCanWrite() false) save() sends nothing. The kept
 *     refusal shows only while the draft is the one it was for.
 *   - <SSHSettingsFields>: "SSH access is on" (a switch, data-ssh-enabled)
 *     and "Default certificate lifetime" (1–12 h). The card variant names
 *     the switch "SSH access is on" / "SSH access is off" and adds the
 *     hints.
 *   - <SSHSettingsForm>: Plan 6's composition: the fields, an inline Save
 *     ("Saved.", role=status), the facts (User CA, Host CA fingerprints,
 *     CLI sign-in client) and the CA public keys, each with Copy (exact
 *     text).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type SSHSettingsView } from '@portcullis/api';
import { Badge, Button, Label, Mono, toast, useCanWrite } from '@portcullis/ui';
import { useFreshRetry, type FreshOptions, type Proof } from '../../lib/access/fresh';
import { invalidateSSH, useSSHSettings } from '../../lib/access/queries';
import { useCardDraft } from '../../lib/hub-settings/draft';
import { invalidateSettingsCounts } from '../../lib/hub-settings/attention';
import { isFreshNeeded, shownRefusal, type Refusal } from '../../lib/hub-settings/refusal';
import { FreshNote } from './fresh-note';

const SELECT =
  'h-10 w-full max-w-[12rem] rounded border border-border bg-surface px-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);

export const SSH_SAVED = 'SSH settings saved.';

/** What the SSH card edits. */
export type SSHDraft = { enabled: boolean; default_ttl_hours: number };

export const draftOf = (v: SSHSettingsView): SSHDraft => ({ enabled: !!v.enabled, default_ttl_hours: v.default_ttl_hours || 8 });

const keyOf = (d: SSHDraft | undefined) => (d ? `${d.enabled}:${d.default_ttl_hours}` : '');

type Retry = (opts?: FreshOptions) => Promise<unknown>;

export type SSHSettingsDraftOptions = {
  /** Called after each save the Hub took (Plan 6's "Saved."). */
  onSaved?: () => void;
};

export function useSSHSettingsDraft(opts: SSHSettingsDraftOptions = {}) {
  const qc = useQueryClient();
  const query = useSSHSettings();
  const canWrite = useCanWrite();
  const freshRetry = useFreshRetry();
  const view = query.data;
  const card = useCardDraft<SSHDraft>(view && draftOf(view), { guardKey: 'ssh', guardName: 'SSH' });
  const [saving, setSaving] = React.useState(false);
  // The last refusal (and a fresh one's retry), for the draft it was for.
  const [failed, setFailed] = React.useState<{ key: string; error: Refusal; retry?: Retry } | null>(null);
  const { saved } = card;
  const { onSaved } = opts;

  // The draft now, for a retry that ends after the admin edited it (the sign-in window was open meanwhile).
  const draftNow = React.useRef<SSHDraft | undefined>(undefined);
  React.useEffect(() => {
    draftNow.current = card.draft;
  });
  const { set } = card;

  /**
   * newer: the draft the admin made while the retry ran (it sent the
   * refused body). The Hub's answer becomes the base and that draft goes
   * back on top, so it is kept and counts only what still differs (a bare
   * rebase would mark the switch stale: the admin touched it and the Hub
   * changed it).
   */
  const done = (v: SSHSettingsView, newer?: SSHDraft) => {
    setFailed(null);
    // The answer is what the Hub holds now: the read first, then the draft (as limits-card does).
    qc.setQueryData(['ssh', 'settings'], v);
    saved(draftOf(v));
    if (newer) set(newer);
    toast.success(SSH_SAVED);
    onSaved?.();
    void invalidateSSH(qc);
    void invalidateSettingsCounts(qc);
  };

  const draft = card.draft;
  const save = () => {
    if (saving || !canWrite || !draft) return;
    const body = { enabled: draft.enabled, default_ttl_hours: draft.default_ttl_hours };
    const key = keyOf(body);
    let last: unknown = null;
    const send = (p?: Proof) =>
      api
        .PUT('/api/ssh/settings', { body: { ...body, ...(p || {}) } })
        .then((r) => unwrap<SSHSettingsView>(r))
        .catch((err: unknown) => {
          last = err;
          throw err;
        });
    setFailed(null);
    setSaving(true);
    freshRetry(send).then(
      (r) => {
        setSaving(false);
        if (r.ok) {
          done(r.value);
          return;
        }
        void invalidateSettingsCounts(qc);
        const error = shownRefusal(last);
        setFailed({
          key,
          error: error ?? { kind: 'fresh_auth_required', by: [], text: '', status: 403 },
          // Saving while the retry runs: Save is busy, so no second proof-less PUT goes out meanwhile.
          // setSaving is no await: r.retry still opens the sign-in window inside the click.
          retry: (o) => {
            setSaving(true);
            return r.retry(o).then(
              (v) => {
                setSaving(false);
                // It sent the refused body; a newer draft is the admin's, so it stays.
                const now = draftNow.current;
                done(v, now && keyOf(now) !== key ? now : undefined);
              },
              (err: unknown) => {
                setSaving(false);
                void invalidateSSH(qc);
                void invalidateSettingsCounts(qc);
                throw err;
              }
            );
          },
        });
      },
      (err: unknown) => {
        setSaving(false);
        const error = shownRefusal(err);
        if (error) setFailed({ key, error });
        // What the Hub holds now (the draft stays, rebased on it).
        void invalidateSSH(qc);
        void invalidateSettingsCounts(qc);
      }
    );
  };

  const shown = failed && failed.key === keyOf(draft) ? failed : null;
  return {
    query,
    view,
    draft,
    set: card.set,
    changes: card.changes,
    stale: card.stale,
    discard: card.discard,
    saving,
    canWrite,
    save,
    /** The last save's refusal (for the current draft). */
    error: shown?.error ?? null,
    /** A fresh_auth_required refusal's retry: call it from a click. */
    retry: shown && isFreshNeeded(shown.error) ? shown.retry : undefined,
  };
}

export type SSHSettingsFieldsProps = {
  value: SSHDraft;
  onChange: (patch: Partial<SSHDraft>) => void;
  disabled?: boolean;
  /** The card's variant: the switch says on/off, and the hints show. */
  card?: boolean;
  /** More ids for both controls' aria-describedby (e.g. the read-only reason). */
  describedBy?: string;
};

const ROW = 'grid gap-1 py-2 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-4';

export function SSHSettingsFields({ value, onChange, disabled = false, card = false, describedBy }: SSHSettingsFieldsProps) {
  const ids = React.useId();
  const sw = (
    <label className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
      <input
        type="checkbox"
        role="switch"
        data-ssh-enabled=""
        checked={value.enabled}
        disabled={disabled}
        aria-describedby={card ? [`${ids}-sw-hint`, describedBy].filter(Boolean).join(' ') : describedBy}
        onChange={(e) => onChange({ enabled: e.target.checked })}
        className="h-5 w-5"
      />
      <span>{card && !value.enabled ? 'SSH access is off' : 'SSH access is on'}</span>
    </label>
  );
  const select = (
    <select
      id={`${ids}-ttl`}
      value={String(value.default_ttl_hours)}
      disabled={disabled}
      aria-describedby={card ? [`${ids}-ttl-hint`, describedBy].filter(Boolean).join(' ') : describedBy}
      onChange={(e) => onChange({ default_ttl_hours: Number(e.target.value) })}
      className={SELECT}
      style={{ minHeight: 'var(--pc-touch)' }}
    >
      {HOURS.map((h) => (
        <option key={h} value={String(h)}>{`${h} h`}</option>
      ))}
    </select>
  );
  if (!card) {
    return (
      <>
        {sw}
        <div className="space-y-1">
          <Label htmlFor={`${ids}-ttl`}>Default certificate lifetime</Label>
          {select}
        </div>
      </>
    );
  }
  return (
    <div className="divide-y divide-border">
      <div className={ROW}>
        <div className="min-w-0">
          <div className="text-sm font-medium">SSH access</div>
          <small id={`${ids}-sw-hint`} className="block text-xs text-text-muted">
            Off: no certificates are signed; Access → SSH access is disabled.
          </small>
        </div>
        <div className="min-w-0">{sw}</div>
      </div>
      <div className={ROW}>
        <div className="min-w-0">
          <label htmlFor={`${ids}-ttl`} className="text-sm font-medium">
            Default certificate lifetime
          </label>
          <small id={`${ids}-ttl-hint`} className="block text-xs text-text-muted">
            People can ask for less when they sign in with <Mono>portcullis login</Mono>.
          </small>
        </div>
        <div className="min-w-0">{select}</div>
      </div>
    </div>
  );
}

/** A CA public key (exact text) with Copy. */
export function CopyKey({ text, label }: { text: string; label: string }) {
  const [note, setNote] = React.useState('');
  const copy = () => {
    const failed = () => setNote('Select the key and copy it.');
    try {
      const p = navigator.clipboard?.writeText(text);
      if (!p) failed();
      else p.then(() => setNote('Copied.'), failed);
    } catch {
      failed();
    }
  };
  return (
    <li className="space-y-1">
      <div className="flex min-w-0 items-start gap-2 rounded border border-border bg-surface-2 p-2">
        <Mono className="min-w-0 flex-1 whitespace-pre-wrap break-all">{text}</Mono>
        <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={label}>
          Copy
        </Button>
      </div>
      <p role="status" className="text-xs text-text-muted">
        {note}
      </p>
    </li>
  );
}

/** One list of CA public keys under its heading (one line per key: several during a rotation). */
export function Keys({ title, keys, what }: { title: React.ReactNode; keys: string[]; what: string }) {
  const id = React.useId();
  if (!keys.length) return null;
  return (
    <div className="space-y-2">
      <h4 id={id} className="text-sm font-semibold">
        {title}
      </h4>
      <ul aria-labelledby={id} className="space-y-1">
        {keys.map((k, i) => (
          <CopyKey key={k + i} text={k} label={`Copy the ${what} public key ${i + 1}`} />
        ))}
      </ul>
    </div>
  );
}

/** The Settings → SSH form: its own read of GET /api/ssh/settings. */
export function SSHSettingsForm() {
  const [savedText, setSavedText] = React.useState('');
  const d = useSSHSettingsDraft({ onSaved: () => setSavedText('Saved.') });
  const { query, view, draft } = d;
  if (query.isError && !view) {
    return (
      <p role="alert" className="text-sm text-danger-text">
        {query.error instanceof Error ? query.error.message : String(query.error)}
      </p>
    );
  }
  if (!view || !draft) return <p className="text-sm text-text-muted">Loading…</p>;
  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-3">
        <SSHSettingsFields value={draft} onChange={d.set} disabled={!d.canWrite} />
        <div className="flex flex-wrap items-center gap-2">
          <Button
            write
            type="button"
            onClick={() => {
              setSavedText('');
              d.save();
            }}
            disabled={d.saving}
          >
            Save
          </Button>
          <span role="status" className="text-sm text-text-muted">
            {savedText}
          </span>
        </div>
        {d.retry && <FreshNote retry={d.retry} />}
        {d.error && !d.retry && (
          <p role="alert" className="text-sm text-danger-text">
            {d.error.text}
          </p>
        )}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-text-muted">User CA</dt>
        <dd className="min-w-0 break-all">{view.user_ca_fp ? <Mono>{view.user_ca_fp}</Mono> : '—'}</dd>
        <dt className="text-text-muted">Host CA</dt>
        <dd className="min-w-0 break-all">{view.host_ca_fp ? <Mono>{view.host_ca_fp}</Mono> : '—'}</dd>
        <dt className="text-text-muted">CLI sign-in client</dt>
        <dd>{view.cli_client_ready ? <Badge variant="success">ready</Badge> : <Badge variant="warn">not ready</Badge>}</dd>
      </dl>

      <Keys title="User CA public keys (for TrustedUserCAKeys)" keys={view.user_cas || []} what="user CA" />
      <Keys title="Host CA public keys (for @cert-authority)" keys={view.host_cas || []} what="host CA" />
    </div>
  );
}
