'use client';

/**
 * <FormerCard status retention> (id="mail-former"): Settings → Mail's
 * "Former accounts" card (the old formerHtml; the mockup's former_card).
 * Read-only: one row per GET /api/mail/status status.former entry (the
 * username as <Mono> text, its id, since and the deletion date = since +
 * retention, the view's former_retention), or "No former accounts." when
 * there is none or the status is unreadable. An unreadable retention
 * leaves the deletion date out. Every text is a text node.
 */
import * as React from 'react';
import type { MailStatusView } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { durationHours } from '../../../lib/hub-settings/mail/body';
import { useHubTime } from '../../../lib/time/hub-time';

export const NO_FORMER = 'No former accounts.';

type Former = { id: string; username: string; since: string };

export interface FormerCardProps {
  /** GET /api/mail/status (null: unreadable). */
  status: MailStatusView | null | undefined;
  /** The view's former_retention ("720h"). */
  retention: string;
}

/** since + retention as an ISO time, or '' when either can't be read. */
function deletedAt(since: string, retention: string): string {
  const h = durationHours(retention);
  const t = Date.parse(since);
  if (h === null || !Number.isFinite(t)) return '';
  return new Date(t + h * 3600 * 1000).toISOString();
}

export function FormerCard({ status, retention }: FormerCardProps) {
  const t = useHubTime();
  const former: Former[] = (status?.status?.former as Former[] | undefined) ?? [];
  return (
    <SettingsCard
      id="mail-former"
      title="Former accounts"
      sub={
        <>
          People who left <Mono>mail_users</Mono>. Export one on the server with{' '}
          <Mono>./portcullis mail export &lt;id&gt;</Mono> before it&apos;s deleted.
        </>
      }
    >
      <div data-mail-former-list="">
        {former.length === 0 ? (
          <p className="text-sm text-text-muted">{NO_FORMER}</p>
        ) : (
          <ul className="divide-y divide-border">
            {former.map((f) => {
              const del = deletedAt(f.since, retention);
              return (
                <li key={f.id} data-mail-former-row="" className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2">
                  <Mono>{f.username}</Mono>
                  <span className="text-sm text-text-muted">
                    id <Mono>{f.id}</Mono>
                    {' · since ' + t.date(f.since)}
                    {del ? ' · deleted after ' + t.date(del) : ''}
                  </span>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </SettingsCard>
  );
}
