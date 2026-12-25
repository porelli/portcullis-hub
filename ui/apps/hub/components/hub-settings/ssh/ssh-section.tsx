'use client';

/**
 * <SSHSection>: the Settings → SSH card (Plan 7g; the old web/ssh.js
 * renderSettings() in #ssh-settings-root, which sections/ssh.tsx renders
 * around it). One <SettingsCard id="ssh" title="SSH">:
 *
 *   - the sub line, linking to Access → SSH access (/access/?section=ssh);
 *   - the Hub's problems as one amber note (data-ssh-problems) above the
 *     fields;
 *   - <SSHSettingsFields card>: the switch ("SSH access is on" / "SSH
 *     access is off", data-ssh-enabled) and the 1–12 h lifetime, each with
 *     its hint;
 *   - "Certificate authorities": User CA and Host CA (shortFP, the full
 *     value in title and aria-label) and the CLI sign-in client's badge
 *     (its word: ready / not ready); the user and host CA public keys, one
 *     wrapping line each with Copy (the exact key);
 *   - <CardFooter fresh> (the lock icon) with changesText's words. Save
 *     sends without a proof (useSSHSettingsDraft); a fresh_auth_required
 *     refusal shows Plan 6's amber <FreshNote> (data-ssh-fresh) in the
 *     body, between the fields and the facts (the mockup), in
 *     freshText's words and no red line; its click opens the sign-in
 *     window and sends the same body with the proof, Save busy meanwhile.
 *     A cancelled sign-in keeps the draft. Any other refusal shows under
 *     the footer.
 *
 * While impersonating the switch, the lifetime, Save and Discard are off
 * with READ_ONLY_REASON (said once, every one of them described by it) and
 * nothing is sent; the keys and Copy keep working. The status line is
 * sshStatus(view). A failed read shows its words with Try again.
 */
import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import type { SSHSettingsView } from '@portcullis/api';
import { Badge, Button, Mono, READ_ONLY_REASON, ReadOnlyReasonScope, Skeleton } from '@portcullis/ui';
import { CardFooter } from '../card-footer';
import { SettingsCard } from '../settings-card';
import { FreshNote } from '../../ssh/fresh-note';
import { useSectionStatus } from '../section-status';
import { Keys, SSHSettingsFields, draftOf, useSSHSettingsDraft, type SSHDraft } from '../../ssh/ssh-settings';
import { changesWords } from '../../../lib/hub-settings/draft';
import { shortFP } from '../../../lib/access/model';
import { loadErrorWords } from '../../../lib/hub-settings/signin/model';

export { SSH_SAVED } from '../../ssh/ssh-settings';

export const ACCESS_SSH_HREF = '/access/?section=ssh';

/** The footer's words: the switch alone in words (the mockup), else 7.0's count. */
export function changesText(server: SSHDraft, draft: SSHDraft): string {
  const changed = (Object.keys(server) as (keyof SSHDraft)[]).filter((k) => server[k] !== draft[k]);
  if (changed.length === 1 && changed[0] === 'enabled') return draft.enabled ? 'SSH access switched on' : 'SSH access switched off';
  return changesWords(changed.length);
}

export const FRESH_TURN_ON = 'Turning SSH access on needs a fresh sign-in.';
export const FRESH_RAISE_TTL = 'Raising the default certificate lifetime needs a fresh sign-in.';

/**
 * The fresh note's words for the refused draft: switching on (alone or
 * with the lifetime), only the lifetime raised, else FreshNote's own
 * sentence (undefined).
 */
export function freshText(server: SSHDraft, draft: SSHDraft): string | undefined {
  if (!server.enabled && draft.enabled) return FRESH_TURN_ON;
  if (server.enabled === draft.enabled && draft.default_ttl_hours > server.default_ttl_hours) return FRESH_RAISE_TTL;
  return undefined;
}

/** The Settings header's status line. */
export function sshStatus(v: SSHSettingsView): string {
  const d = draftOf(v);
  return d.enabled ? `SSH access is on · certificates last ${d.default_ttl_hours} h by default` : 'SSH access is off';
}

function Fingerprint({ fp }: { fp: string }) {
  if (!fp) return <>—</>;
  return (
    <Mono title={fp} aria-label={fp}>
      {shortFP(fp)}
    </Mono>
  );
}

function Facts({ view }: { view: SSHSettingsView }) {
  return (
    <div className="space-y-3">
      <h3 className="text-sm font-semibold">Certificate authorities</h3>
      <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-sm">
        <dt className="text-text-muted">User CA</dt>
        <dd className="min-w-0">
          <Fingerprint fp={view.user_ca_fp} />
        </dd>
        <dt className="text-text-muted">Host CA</dt>
        <dd className="min-w-0">
          <Fingerprint fp={view.host_ca_fp} />
        </dd>
        <dt className="text-text-muted">CLI sign-in client</dt>
        {/* A status word, not a control: no colour transition (axe could measure it mid-way). */}
        <dd>
          {view.cli_client_ready ? (
            <Badge variant="success" className="transition-none!">
              ready
            </Badge>
          ) : (
            <Badge variant="warn" className="transition-none!">
              not ready
            </Badge>
          )}
        </dd>
      </dl>
      <Keys
        title={
          <>
            User CA public key (for <Mono>TrustedUserCAKeys</Mono>)
          </>
        }
        keys={view.user_cas || []}
        what="user CA"
      />
      <Keys
        title={
          <>
            Host CA public key (for <Mono>@cert-authority</Mono>)
          </>
        }
        keys={view.host_cas || []}
        what="host CA"
      />
    </div>
  );
}

function Problems({ problems }: { problems: string[] }) {
  if (!problems.length) return null;
  return (
    <div data-ssh-problems="" className="flex gap-2 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
      <div className="min-w-0 space-y-1 break-words">
        {problems.map((p, i) => (
          <p key={i}>{p}</p>
        ))}
      </div>
    </div>
  );
}

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-ssh-load-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">The SSH settings couldn&apos;t be loaded: {loadErrorWords(error)}.</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function SSHSection() {
  const d = useSSHSettingsDraft();
  const reasonId = React.useId();
  const { query, view, draft } = d;
  useSectionStatus(view ? sshStatus(view) : undefined);

  if (!view || !draft) {
    if (query.error) return <LoadError error={query.error} onRetry={() => void query.refetch()} />;
    return <Skeleton data-ssh-loading="" className="h-48 w-full" />;
  }

  const readOnly = !d.canWrite;
  const card = (
    <SettingsCard
      id="ssh"
      title="SSH"
      sub={
        <>
          Whether SSH access is on, the certificates’ default lifetime and the certificate authorities’ public keys. Hosts, grants and
          certificates are in{' '}
          <Link href={ACCESS_SSH_HREF} className="font-medium underline underline-offset-2">
            Access → SSH access
          </Link>
          .
        </>
      }
      footer={
        <CardFooter
          fresh
          changes={d.changes}
          // The draft's own count decides "No changes" (a save the read hasn't caught up with yet is clean).
          words={d.changes > 0 ? changesText(draftOf(view), draft) : changesWords(0)}
          saving={d.saving}
          stale={d.stale}
          // A fresh refusal is the body's note (the mockup); any other refusal stays here.
          error={d.retry ? null : d.error}
          onSave={d.save}
          onDiscard={d.discard}
        />
      }
    >
      <div className="space-y-4">
        <Problems problems={view.problems || []} />
        <div>
          <SSHSettingsFields value={draft} onChange={d.set} disabled={readOnly} card describedBy={readOnly ? reasonId : undefined} />
          {readOnly ? (
            <p id={reasonId} className="text-xs text-text-muted">
              {READ_ONLY_REASON}
            </p>
          ) : null}
        </div>
        {/* Always mounted, so the note is announced when it comes. */}
        <div role="status">{d.retry ? <FreshNote retry={d.retry} text={freshText(draftOf(view), draft)} /> : null}</div>
        <Facts view={view} />
      </div>
    </SettingsCard>
  );
  // While impersonating, the footer's buttons point at the one reason line.
  return readOnly ? <ReadOnlyReasonScope id={reasonId}>{card}</ReadOnlyReasonScope> : card;
}
