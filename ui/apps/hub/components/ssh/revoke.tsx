'use client';

/**
 * The Certificates revokes (web/ssh.js's two confirm()s; Access mockup (c),
 * Revoke and un-revoke), both dialogs with Cancel focused and a red
 * approve, bottom sheets below md:
 *
 * - revokeSelected(fps, issued, onDone): "Revoke <n> key(s)?", the
 *   fingerprints in full (with whose, which host group and until when),
 *   "Hosts refuse them from their next sync (within 5 min on managed
 *   hosts)." (plus "<u> can sign in again with portcullis login to get new
 *   ones." when they are one person's), and a red Revoke <n> key(s). It
 *   POSTs /api/ssh/certificates/revoke {fingerprints}; done: "Revoked
 *   <n>." and onDone() (the selection clears).
 * - revokeAll(u, n): "Revoke every certificate of <u>?", "All <n> unexpired
 *   SSH certificates of <u> are revoked. Hosts refuse them from their next
 *   sync." and a red Revoke all of <u>'s. It POSTs {user}.
 *
 * A refusal stays in the dialog. Every ['ssh'] read again after the write.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap, type IssuedRecord } from '@portcullis/api';
import { Mono, confirm, toast } from '@portcullis/ui';
import { invalidateSSH } from '../../lib/access/queries';
import { useHubTime } from '../../lib/time/hub-time';
import { PHONE } from './code-dialog';

/** "1 key", "2 keys". */
export const keysWord = (n: number) => (n === 1 ? '1 key' : `${n} keys`);

export interface Revoke {
  revokeSelected: (fps: string[], issued: IssuedRecord[], onDone: () => void) => void;
  revokeAll: (user: string, n: number) => void;
}

export function useRevoke(): Revoke {
  const qc = useQueryClient();
  const t = useHubTime();

  const send = React.useCallback(
    (body: { fingerprints: string[] } | { user: string }, onDone?: () => void) =>
      api
        .POST('/api/ssh/certificates/revoke', { body })
        .then((r) => unwrap<{ revoked: number }>(r))
        .then(
          (a) => {
            toast.success(`Revoked ${a?.revoked ?? 0}.`);
            onDone?.();
            void invalidateSSH(qc);
          },
          (err: unknown) => {
            void invalidateSSH(qc);
            throw err;
          }
        ),
    [qc]
  );

  const revokeSelected = React.useCallback(
    (fps: string[], issued: IssuedRecord[], onDone: () => void) => {
      const n = fps.length;
      if (!n) return;
      const first = (fp: string) => issued.find((c) => c.key_fp === fp);
      const users = new Set(fps.map((fp) => first(fp)?.user).filter(Boolean));
      const only = users.size === 1 ? [...users][0] : '';
      void confirm({
        title: `Revoke ${keysWord(n)}?`,
        body: (
          <div className="space-y-2">
            <ul className="space-y-1">
              {fps.map((fp) => {
                const c = first(fp);
                return (
                  <li key={fp} className="min-w-0">
                    <Mono className="block break-all">{fp}</Mono>
                    {c && (
                      <span className="text-sm text-text-muted">
                        {`${c.user} · ${c.host_group} · until ${t.short(c.valid_before)}`}
                      </span>
                    )}
                  </li>
                );
              })}
            </ul>
            <p>
              Hosts refuse them from their next sync (within 5 min on managed hosts).
              {only && (
                <>
                  {' '}
                  {only} can sign in again with <Mono>portcullis login</Mono> to get new ones.
                </>
              )}
            </p>
          </div>
        ),
        confirmLabel: `Revoke ${keysWord(n)}`,
        danger: true,
        className: PHONE,
        onApprove: () => send({ fingerprints: fps }, onDone),
      });
    },
    [send, t]
  );

  const revokeAll = React.useCallback(
    (user: string, n: number) => {
      void confirm({
        title: `Revoke every certificate of ${user}?`,
        body: (
          <p>
            All {n} unexpired SSH certificates of <b>{user}</b> are revoked. Hosts refuse them from their next sync.
          </p>
        ),
        confirmLabel: `Revoke all of ${user}'s`,
        danger: true,
        className: PHONE,
        onApprove: () => send({ user }),
      });
    },
    [send]
  );

  return React.useMemo(() => ({ revokeSelected, revokeAll }), [revokeSelected, revokeAll]);
}
