'use client';

/**
 * Settings → SSH, the form (web/ssh.js renderSettings(); contract §18.16).
 * Plan 7 mounts it in #ssh-settings-root and owns the section frame.
 *
 *   - "SSH access is on" (a switch, data-ssh-enabled) and "Default
 *     certificate lifetime" (1–12 h).
 *   - Save: PUT /api/ssh/settings {enabled, default_ttl_hours} through
 *     useFreshRetry(): it goes out without a proof; the Hub asks for a
 *     fresh sign-in when switching on or raising the lifetime (kind
 *     fresh_auth_required), which shows <FreshNote>, whose click opens the
 *     popup and sends again. Done: "Saved." (role=status) and every ['ssh']
 *     read again. Any other refusal shows inline (role=alert).
 *   - The facts (User CA, Host CA fingerprints, CLI sign-in client) and the
 *     CA public keys, each with Copy (exact text).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type SSHSettingsView } from '@portcullis/api';
import { Badge, Button, Label, Mono } from '@portcullis/ui';
import { useFreshRetry, type FreshOptions, type Proof } from '../../lib/access/fresh';
import { invalidateSSH, useSSHSettings } from '../../lib/access/queries';
import { FreshNote } from './fresh-note';

const SELECT =
  'h-10 w-full max-w-[12rem] rounded border border-border bg-surface px-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';

const HOURS = Array.from({ length: 12 }, (_, i) => i + 1);

/** A CA public key (exact text) with Copy. */
function CopyKey({ text, label }: { text: string; label: string }) {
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

function Keys({ title, keys, what }: { title: string; keys: string[]; what: string }) {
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

function Form({ view }: { view: SSHSettingsView }) {
  const qc = useQueryClient();
  const freshRetry = useFreshRetry();
  const ids = React.useId();
  const [enabled, setEnabled] = React.useState(!!view.enabled);
  const [ttl, setTtl] = React.useState(view.default_ttl_hours || 8);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const [saved, setSaved] = React.useState('');
  const [fresh, setFresh] = React.useState<{ retry: (o?: FreshOptions) => Promise<unknown> } | null>(null);

  // A newer read (after a save, or elsewhere) is the form's state again
  // (adjusted while rendering, React's "store the previous value" pattern).
  const readKey = `${!!view.enabled}:${view.default_ttl_hours || 8}`;
  const [lastRead, setLastRead] = React.useState(readKey);
  if (lastRead !== readKey) {
    setLastRead(readKey);
    setEnabled(!!view.enabled);
    setTtl(view.default_ttl_hours || 8);
  }

  const done = () => {
    setFresh(null);
    setSaved('Saved.');
    void invalidateSSH(qc);
  };

  const save = () => {
    if (busy) return;
    const body = { enabled, default_ttl_hours: ttl };
    const send = (p?: Proof) => api.PUT('/api/ssh/settings', { body: { ...body, ...(p || {}) } }).then((r) => unwrap<unknown>(r));
    setError('');
    setSaved('');
    setFresh(null);
    setBusy(true);
    freshRetry(send).then(
      (r) => {
        setBusy(false);
        if (r.ok) done();
        else
          setFresh({
            retry: (o) =>
              r.retry(o).then(done, (err: unknown) => {
                void invalidateSSH(qc);
                throw err;
              }),
          });
      },
      (err: unknown) => {
        void invalidateSSH(qc);
        setBusy(false);
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  return (
    <div className="min-w-0 space-y-4">
      <div className="space-y-3">
        <label className="inline-flex items-center gap-2" style={{ minHeight: 'var(--pc-touch)' }}>
          <input
            type="checkbox"
            role="switch"
            data-ssh-enabled=""
            checked={enabled}
            onChange={(e) => setEnabled(e.target.checked)}
            className="h-5 w-5"
          />
          <span>SSH access is on</span>
        </label>
        <div className="space-y-1">
          <Label htmlFor={`${ids}-ttl`}>Default certificate lifetime</Label>
          <select
            id={`${ids}-ttl`}
            value={String(ttl)}
            onChange={(e) => setTtl(Number(e.target.value))}
            className={SELECT}
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            {HOURS.map((h) => (
              <option key={h} value={String(h)}>{`${h} h`}</option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <Button write type="button" onClick={save} disabled={busy}>
            Save
          </Button>
          <span role="status" className="text-sm text-text-muted">
            {saved}
          </span>
        </div>
        {fresh && <FreshNote retry={fresh.retry} />}
        {error && (
          <p role="alert" className="text-sm text-danger-text">
            {error}
          </p>
        )}
      </div>

      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-text-muted">User CA</dt>
        <dd className="min-w-0 break-all">{view.user_ca_fp ? <Mono>{view.user_ca_fp}</Mono> : '—'}</dd>
        <dt className="text-text-muted">Host CA</dt>
        <dd className="min-w-0 break-all">{view.host_ca_fp ? <Mono>{view.host_ca_fp}</Mono> : '—'}</dd>
        <dt className="text-text-muted">CLI sign-in client</dt>
        <dd>
          {view.cli_client_ready ? <Badge variant="success">ready</Badge> : <Badge variant="warn">not ready</Badge>}
        </dd>
      </dl>

      <Keys title="User CA public keys (for TrustedUserCAKeys)" keys={view.user_cas || []} what="user CA" />
      <Keys title="Host CA public keys (for @cert-authority)" keys={view.host_cas || []} what="host CA" />
    </div>
  );
}

/** The Settings → SSH form: its own read of GET /api/ssh/settings. */
export function SSHSettingsForm() {
  const q = useSSHSettings();
  if (q.isError) {
    return (
      <p role="alert" className="text-sm text-danger-text">
        {q.error instanceof Error ? q.error.message : String(q.error)}
      </p>
    );
  }
  if (!q.data) return <p className="text-sm text-text-muted">Loading…</p>;
  return <Form view={q.data} />;
}
