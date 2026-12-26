'use client';

/**
 * <MailFacts v status>: Settings → Mail's facts (the old settingsHtml's
 * inst-facts), a <dl>:
 *
 *   - Mail server: the hostname (and, when nothing is wired, the
 *     provider's reachability, as the old list did; a wired one says it
 *     in the card's provider row);
 *   - Relay (data-mail-relay): "host:port as user (password set)", or
 *     "none (direct delivery)";
 *   - Submission: local networks only or from anywhere, and the LAN-only
 *     refusal (data-mail-lan-refusal) when the Hub gives one;
 *   - DKIM keys rotate every (data-mail-dkim-rotate) and Former accounts
 *     kept (data-mail-former): the duration, with the days when it is a
 *     whole number of them.
 *
 * Every value is the Hub's text, rendered as text.
 */
import type { MailSettingsView, MailStatusView } from '@portcullis/api';
import { Badge, Mono } from '@portcullis/ui';
import { durationHours } from '../../../lib/hub-settings/mail/body';

export interface MailFactsProps {
  v: MailSettingsView;
  status: MailStatusView | null | undefined;
}

/** "2160h (90 days)": the days added when the duration is whole days. */
export function withDays(s: string): string {
  const h = durationHours(s);
  if (h === null || h <= 0 || h % 24 !== 0) return s;
  const d = h / 24;
  return `${s} (${d} ${d === 1 ? 'day' : 'days'})`;
}

/** reachable (success) or "mail provider unreachable" (warn), only while mail is on. */
export function Reachability({ status }: { status: MailStatusView | null | undefined }) {
  if (!status || status.mail !== 'on') return null;
  return status.reachable ? (
    <Badge variant="success" data-mail-reach="">
      reachable
    </Badge>
  ) : (
    <Badge variant="warn" data-mail-reach="">
      mail provider unreachable
    </Badge>
  );
}

const DT = 'text-text-muted';
const DD = 'min-w-0 break-words';

export function MailFacts({ v, status }: MailFactsProps) {
  const r = v.relay;
  return (
    <dl className="grid grid-cols-1 gap-x-4 gap-y-1 text-sm sm:grid-cols-[auto_1fr]" data-mail-facts="">
      <dt className={DT}>Mail server</dt>
      <dd className={DD}>
        <Mono>{v.hostname}</Mono>
        {!status?.provider && status?.mail === 'on' && (
          <>
            {' '}
            <Reachability status={status} />
          </>
        )}
      </dd>
      <dt className={DT}>Relay</dt>
      <dd className={DD} data-mail-relay="">
        {r ? (
          <>
            <Mono>{r.host + ':' + String(r.port)}</Mono>
            {r.username && (
              <>
                {' as '}
                <Mono>{r.username}</Mono>
              </>
            )}
            {r.password_set && ' (password set)'}
          </>
        ) : (
          'none (direct delivery)'
        )}
      </dd>
      <dt className={DT}>Submission</dt>
      <dd className={DD}>
        {v.submission_lan_only ? 'local networks only (MAIL_SUBMISSION_LAN_ONLY)' : 'from anywhere'}
        {v.submission_lan_only_refusal && (
          <>
            {' '}
            <small className="text-text-muted" data-mail-lan-refusal="">
              {"(LAN-only isn't possible here: " + v.submission_lan_only_refusal + ')'}
            </small>
          </>
        )}
      </dd>
      <dt className={DT}>DKIM keys rotate every</dt>
      <dd className={DD} data-mail-dkim-rotate="">
        {withDays(v.dkim_rotate)}
      </dd>
      <dt className={DT}>Former accounts kept</dt>
      <dd className={DD} data-mail-former="">
        {withDays(v.former_retention)}
      </dd>
    </dl>
  );
}
