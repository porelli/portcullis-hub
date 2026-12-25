'use client';

/**
 * <HAMaintenance node v>: a node's maintenance cell on the HA page (was
 * web/ha.js maintHtml and maint(); the mockup's Nodes card and its
 * "Maintenance on n1?" dialog). Only with HA on; off, a muted "—".
 *
 * - No window: Maintenance on… (data-ha-maint="on"). In a window: the
 *   warn badge "until <short(until)>" and Maintenance off
 *   (data-ha-maint="off"). Both carry the lock icon: a fresh sign-in
 *   always follows (ha.js asks for both).
 * - On, when needsConfirm (fewer than 3 servers left working): Plan 2's
 *   confirm() (Cancel focused) "Maintenance on <name>?", and its approve
 *   click is freshThen(p => POST /api/ha/maintenance {node, on: true,
 *   confirm: true, ...p}). Otherwise the button's own click is
 *   freshThen(p => POST {node, on, confirm: false, ...p}). freshThen()
 *   comes first, with no await before it: the sign-in window opens
 *   inside the click.
 * - The old toasts: "<name>: maintenance on until <until> (storage: <s>)"
 *   and "<name>: maintenance off". A refusal of a sent request (or a
 *   sign-in that failed) shows in the node's row, as text; a cancelled
 *   sign-in shows nothing. The HA view and the servers are read again
 *   after every request (invalidateServers).
 * - Fail closed (as Task 7's revoke-remove): a confirm cancelled while the
 *   sign-in window is open drops the proof that arrives later; nothing is
 *   sent and nothing is shown.
 * - Impersonating, both are <Button write>: disabled with
 *   READ_ONLY_REASON, so no dialog opens and nothing is sent (ruling R6).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap, type HAMaintenanceAnswer, type HANode, type HAView } from '@portcullis/api';
import { Badge, Button, cn, confirm, toast } from '@portcullis/ui';
import { useFreshThen, type Proof } from '../../../lib/access/fresh';
import { needsConfirm } from '../../../lib/hub-settings/servers/ha';
import { invalidateServers } from '../../../lib/hub-settings/servers/queries';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { useHubTime } from '../../../lib/time/hub-time';
import { PHONE } from '../../ssh/code-dialog';

const WRAP = '[overflow-wrap:anywhere]';
const LOCK = <Lock className="h-4 w-4" aria-hidden="true" />;

/** An RFC 3339 time (the browser's Date parses far more, e.g. "<x>2026" as 1 Jan). */
const RFC3339 = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:\d{2})$/;

/** short(iso), or the server's own text when it isn't a time (shown as text); '' for none. */
export function shortOr(short: (iso: string) => string, iso: string | null | undefined): string {
  if (!iso) return '';
  const s = RFC3339.test(iso) ? short(iso) : '—';
  return s === '—' ? iso : s;
}

/** The old toasts. */
export function maintToast(name: string, on: boolean, a: Partial<HAMaintenanceAnswer> | undefined, short: (iso: string) => string): string {
  if (!on) return name + ': maintenance off';
  const until = shortOr(short, a?.until);
  return name + ': maintenance on' + (until ? ' until ' + until : '') + (a?.storage ? ' (storage: ' + a.storage + ')' : '');
}

/** A proof that arrived after the confirm was given up on: never sent. */
class Dropped extends Error {
  constructor() {
    super('');
  }
}

export interface HAMaintenanceProps {
  node: HANode;
  v: Pick<HAView, 'enabled' | 'nodes'>;
}

export function HAMaintenance({ node, v }: HAMaintenanceProps) {
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  const { short } = useHubTime();
  const [refused, setRefused] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const name = node.name;

  if (!v.enabled) return <span className="text-text-muted">—</span>;

  const request = (on: boolean, ok: boolean) => async (p: Proof) =>
    unwrap<HAMaintenanceAnswer>(await api.POST('/api/ha/maintenance', { body: { node: name, on, confirm: ok, ...p } }));

  /** A failed request (or sign-in): in the row, unless the sign-in was cancelled. */
  const refuse = (err: unknown) => {
    const r = shownRefusal(err);
    if (r && r.text) setRefused(r.text);
  };
  const done = (on: boolean, a: HAMaintenanceAnswer) => toast.success(maintToast(name, on, a, short));

  // The plain path: the sign-in window from the button's own click.
  const plain = (on: boolean) => {
    let sent = false;
    // No await before freshThen(): the window opens inside the click.
    const run = freshThen((p) => {
      sent = true;
      return request(on, false)(p);
    });
    setRefused('');
    setBusy(true);
    void run
      .then(
        (a) => done(on, a),
        (err: unknown) => refuse(err)
      )
      .finally(() => {
        setBusy(false);
        if (sent) void invalidateServers(qc);
      });
  };

  // On, leaving fewer than 3 servers: ask first; the sign-in window from the approve click.
  const asked = () => {
    setRefused('');
    let gone = false;
    let sent = false;
    const send = (p: Proof) => {
      if (gone) return Promise.reject(new Dropped());
      sent = true;
      return request(true, true)(p);
    };
    const shown = confirm({
      title: `Maintenance on ${name}?`,
      body: (
        <div className={cn('space-y-2', WRAP)}>
          <p>
            It leaves fewer than 3 servers working: one more failure meanwhile stops the cluster. {name} is drained and never fenced for at
            most 2 hours.
          </p>
          <p className="flex items-start gap-2">
            <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>A fresh sign-in follows.</span>
          </p>
        </div>
      ),
      confirmLabel: (
        <>
          {LOCK}
          Maintenance on
        </>
      ),
      danger: true,
      className: PHONE,
      hooks: { dialog: 'ha-maint-confirm', approve: 'ha-maint-go', cancel: 'ha-maint-cancel' },
      // No await before freshThen(): the sign-in window opens inside the click.
      onApprove: () =>
        freshThen(send).then(
          (a) => {
            void invalidateServers(qc);
            done(true, a);
          },
          (err: unknown) => {
            if (!sent) {
              // Given up on before anything was sent: nothing happened, nothing to say.
              if (gone) return;
              // The sign-in failed or was closed: said in the dialog (a cancel says nothing).
              throw err;
            }
            void invalidateServers(qc);
            // The request was refused: the dialog closes and the row says why.
            refuse(err);
          }
        ),
    });
    void shown.then((ok) => {
      if (!ok) gone = true;
    });
  };

  const onClick = (on: boolean) => {
    if (on && needsConfirm(v, name)) asked();
    else plain(on);
  };

  const m = node.maintenance;
  return (
    <div className="min-w-0 space-y-1">
      <span className="inline-flex flex-wrap items-center gap-1">
        {m ? (
          <Badge variant="warn" className={WRAP}>
            until {shortOr(short, m.until)}
          </Badge>
        ) : null}
        <Button
          write
          type="button"
          variant="outline"
          size="sm"
          data-ha-maint={m ? 'off' : 'on'}
          disabled={busy}
          onClick={() => onClick(!m)}
        >
          {LOCK}
          {m ? 'Maintenance off' : 'Maintenance on…'}
        </Button>
      </span>
      {refused ? (
        <p data-ha-maint-refusal="" role="alert" className={cn('text-xs text-danger-text', WRAP)}>
          {refused}
        </p>
      ) : null}
    </div>
  );
}
