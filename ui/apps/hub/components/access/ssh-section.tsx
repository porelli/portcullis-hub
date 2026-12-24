'use client';

/**
 * <SSHSection sub> (web/ssh.js draw(); Access mockup (a)): the SSH access
 * section of /access/.
 *
 * - GET /api/ssh/settings first; the lists (hosts, host groups, grants)
 *   are read only once it says SSH is on. A failed settings read shows
 *   <SectionError> with Try again, and nothing else.
 * - The five sub-sections as pills (role="tablist", data-ssh-section),
 *   with counts for Hosts, Host groups and Grants from the loaded lists,
 *   and SSH settings → (data-ssh-settings-link) on the right.
 * - settings.problems: one warn note under the pills, each problem as
 *   text, ending in a link to SSH settings.
 * - <div data-ssh-body="<sub>">: the sub-section's slot (ACCESS_SLOTS.ssh).
 * - SSH off: the pills are disabled, and the body is the empty state
 *   linking to Settings → SSH.
 */
import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle } from 'lucide-react';
import { Button, Skeleton, cn } from '@portcullis/ui';
import { SSH_SUBS, type SSHSub } from '../../lib/access/model';
import { useGrants, useHostGroups, useSSHHosts, useSSHSettings } from '../../lib/access/queries';
import { SectionError } from './section-error';
import { ACCESS_SLOTS, type AccessGo, type AccessParams, type AccessSlots } from './slots';

export const SSH_SETTINGS_HREF = '/settings/?section=ssh';

const PILL =
  'inline-flex min-h-[var(--pc-touch)] items-center gap-1 rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

export interface SSHSectionProps {
  sub: SSHSub;
  onSub: (sub: SSHSub) => void;
  params: AccessParams;
  go: AccessGo;
  /** The sub-section bodies (ACCESS_SLOTS.ssh by default). */
  bodies?: AccessSlots['ssh'];
}

export function SSHSection({ sub, onSub, params, go, bodies = ACCESS_SLOTS.ssh }: SSHSectionProps) {
  const settingsQ = useSSHSettings();
  const on = settingsQ.data?.enabled === true;
  const hosts = useSSHHosts({ enabled: on });
  const groups = useHostGroups({ enabled: on });
  const grants = useGrants({ enabled: on });
  const idBase = React.useId();

  if (settingsQ.error && !settingsQ.data) {
    return <SectionError what="SSH settings" error={settingsQ.error} onRetry={() => void settingsQ.refetch()} />;
  }
  const settings = settingsQ.data;
  if (!settings) return <Skeleton data-ssh-loading="" className="h-32 w-full" />;

  const counts: Partial<Record<SSHSub, number | undefined>> = {
    hosts: on ? hosts.data?.length : undefined,
    hostgroups: on ? groups.data?.length : undefined,
    grants: on ? grants.data?.length : undefined,
  };
  const pillId = (k: SSHSub) => `${idBase}-pill-${k}`;
  const problems = settings.problems || [];
  const Body = bodies[sub];
  const label = SSH_SUBS.find(([k]) => k === sub)![1];

  return (
    <div className="min-w-0 space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <div role="tablist" aria-label="SSH access" className="flex flex-wrap gap-2">
          {SSH_SUBS.map(([k, text]) => {
            const n = counts[k];
            return (
              <button
                key={k}
                id={pillId(k)}
                type="button"
                role="tab"
                data-ssh-section={k}
                aria-selected={k === sub}
                aria-controls={k === sub ? `${idBase}-body` : undefined}
                disabled={!on}
                onClick={() => k !== sub && onSub(k)}
                className={cn(
                  PILL,
                  k === sub ? 'border-accent bg-accent/10 text-text' : 'border-border text-text-muted hover:text-text'
                )}
              >
                {text}
                {n !== undefined && <span className="text-xs tabular-nums text-text-muted">{' ' + n}</span>}
              </button>
            );
          })}
        </div>
        <Link
          data-ssh-settings-link=""
          href={SSH_SETTINGS_HREF}
          className="ml-auto inline-flex min-h-[var(--pc-touch)] items-center text-sm font-medium underline-offset-4 hover:underline"
        >
          SSH settings <span aria-hidden="true">→</span>
        </Link>
      </div>
      {problems.length ? (
        <div
          data-ssh-problems=""
          className="flex gap-2 rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />
          <div className="min-w-0 space-y-1 break-words">
            {problems.map((p, i) => (
              <p key={i}>
                {p}
                {i === problems.length - 1 && (
                  <>
                    {' '}
                    <Link className="underline" href={SSH_SETTINGS_HREF}>
                      SSH settings
                    </Link>
                  </>
                )}
              </p>
            ))}
          </div>
        </div>
      ) : null}
      <div
        id={`${idBase}-body`}
        role="tabpanel"
        aria-labelledby={pillId(sub)}
        data-ssh-body={sub}
        className="min-w-0"
      >
        {!on ? (
          <div data-ssh-off="" className="flex flex-col items-center gap-2 p-6 text-center">
            <h2 className="text-base font-semibold">SSH access is off</h2>
            <p className="max-w-prose text-sm text-text-muted">
              Switch it on in Settings → SSH to sign short-lived SSH certificates for people&apos;s host groups. A fresh
              sign-in is asked.
            </p>
            <Button asChild variant="outline" size="sm" className="mt-2">
              <Link href={SSH_SETTINGS_HREF}>Open Settings → SSH</Link>
            </Button>
          </div>
        ) : Body ? (
          <Body params={params} go={go} />
        ) : (
          <p data-access-placeholder="" className="text-sm text-text-muted">
            {label}: coming soon.
          </p>
        )}
      </div>
    </div>
  );
}
