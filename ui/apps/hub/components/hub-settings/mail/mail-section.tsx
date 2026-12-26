'use client';

/**
 * <MailSectionBody>: Settings → Mail's body (Plan 7d; the old mail.js
 * render()), inside the section file's #mail-settings-root
 * (../sections/mail.tsx).
 *
 * In order: the sr-only h2 "Mail" (the frame has none), <JumpLinks> to the
 * five cards (Mail server #mail-server, Domains #mail-domains, "Spam,
 * limits, sizes" #mail-settings, Relay and keys #mail-sensitive, Former
 * accounts #mail-former), then the five cards in that order.
 *
 * - It waits for GET /api/mail/settings and for GET /api/mail/status to
 *   settle (useMailStatus reads a failure as null), so the server card
 *   never shows "none" for a status still on its way.
 * - kube: only <MailServerCard> (its Kubernetes note), no jump links and
 *   no form. closed: the server card's off state and the other four cards
 *   (the Hub saves with mail off).
 * - A failed settings read: "Mail settings couldn't be loaded: <status>
 *   <message>." with Try again (role="alert") and no card. A failed status
 *   read leaves the provider row out (the server card's none state) and
 *   "No former accounts.", never the forms.
 * - The status line is mailStatusLine(v, status) once both reads are in
 *   ("Loading…" until then and while the settings read fails).
 * - The GET view's fresh_auth goes to the server card (its mass-removal
 *   guard) and to the sensitive card; former_retention to the former card.
 */
import * as React from 'react';
import { Button, Skeleton } from '@portcullis/ui';
import { JumpLinks, type JumpItem } from '../jump-links';
import { useSectionStatus } from '../section-status';
import { MailServerCard } from './mail-server-card';
import { DomainsCard } from './domains-card';
import { MailSettingsCard } from './mail-settings-card';
import { SensitiveCard } from './sensitive-card';
import { FormerCard } from './former-card';
import { mailStatusLine, slotState } from '../../../lib/hub-settings/mail/model';
import { useMailServers, useMailSettings, useMailStatus } from '../../../lib/hub-settings/mail/queries';
import { loadErrorWords } from '../../../lib/hub-settings/signin/model';

export const MAIL_JUMPS: readonly JumpItem[] = [
  { id: 'mail-server', label: 'Mail server' },
  { id: 'mail-domains', label: 'Domains' },
  { id: 'mail-settings', label: 'Spam, limits, sizes' },
  { id: 'mail-sensitive', label: 'Relay and keys' },
  { id: 'mail-former', label: 'Former accounts' },
];

function LoadError({ error, onRetry }: { error: Error; onRetry: () => void }) {
  return (
    <div
      role="alert"
      data-mail-load-error=""
      className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
    >
      <span className="min-w-0 break-words">Mail settings couldn&apos;t be loaded: {loadErrorWords(error)}.</span>
      <Button type="button" variant="outline" size="sm" onClick={onRetry}>
        Try again
      </Button>
    </div>
  );
}

export function MailSectionBody() {
  const settings = useMailSettings();
  const statusQ = useMailStatus();
  const servers = useMailServers();
  const v = settings.data;
  // Settled: a read failure is null (useMailStatus); a lost session is the shell's.
  const statusIn = !statusQ.isPending;
  const status = statusQ.data;
  const ready = !!v && statusIn;

  useSectionStatus(ready ? mailStatusLine(v, status) : undefined);

  let body: React.ReactNode;
  if (ready) {
    const kube = slotState(v, status) === 'kube';
    body = kube ? (
      <MailServerCard v={v} status={status} servers={servers} freshAuth={v.fresh_auth} />
    ) : (
      <>
        <JumpLinks items={MAIL_JUMPS} />
        <MailServerCard v={v} status={status} servers={servers} freshAuth={v.fresh_auth} />
        <DomainsCard v={v} />
        <MailSettingsCard v={v} />
        <SensitiveCard v={v} freshAuth={v.fresh_auth} />
        <FormerCard status={status} retention={v.former_retention} />
      </>
    );
  } else if (!v && settings.error) {
    body = <LoadError error={settings.error} onRetry={() => void settings.refetch()} />;
  } else {
    body = <Skeleton data-mail-loading="" className="h-48 w-full" />;
  }

  return (
    <>
      <h2 className="sr-only">Mail</h2>
      {body}
    </>
  );
}
