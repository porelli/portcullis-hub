'use client';

/**
 * Revoke… and Remove… a server (was web/servers.js's inline typed rows:
 * showConfirm, confirmHtml, goConfirm and runListAction; the mockup's
 * "Revoke, Remove, a lost answer"), from the ⋯ menu's callbacks:
 *
 * - revokeServer(s, page, freshThen, deps): Plan 2's typedConfirm, the
 *   old row's hooks on its parts (data-srv-confirm="revoke" on the
 *   dialog, data-srv-expect="<id>" on the body, data-srv-typed on the
 *   input, data-srv-go on the approve, data-srv-cancel on Cancel),
 *   "Revoke <name> (<id>)?", revokeText, "Type <id> to confirm" (trimmed,
 *   as the old typedOf), "A fresh sign-in follows." and a red Revoke with
 *   the lock icon.
 * - removeServer(…): the same as data-srv-confirm="remove", "Remove
 *   <name> (<id>)?" or "Remove node <name> (<id>)?" with removeText. A
 *   worker with instances (removeRefused) gets a confirm() with
 *   REMOVE_REFUSED and only Close: nothing can be sent.
 * - The approve is freshThen(p => POST /api/servers/<id>/revoke or
 *   DELETE /api/servers/<id> with {confirm: <id>, ...p}), the sign-in
 *   window opened inside the click (no await before it). The approve is
 *   on only when the typed value, trimmed, is the id, so the id is what
 *   was typed. The old toasts: "Revoked.", parked "Revoked; waiting for
 *   quorum to remove its etcd member. <warning>" (warning), "Removing:
 *   follow it on the node's row." (a node_remove op), "Removed.".
 * - A refusal (any other answer) stays in the dialog with the typed id
 *   kept; given up on (Cancel while it was in flight) it is a toast
 *   instead, never dropped. Cancelled before the request went out (the
 *   sign-in window still open), it fails closed: a proof that arrives
 *   later is dropped, nothing is sent and nothing is shown (nor when the
 *   sign-in window is then closed).
 * - A revoke whose answer was lost (no HTTP status: the connection broke;
 *   any 5xx: the API servers restart when a node is revoked) closes the
 *   dialog and hands the server to deps.onLost (the section's
 *   <RevokeWatch>). Only the request's own failure counts: a sign-in that
 *   fails or is cancelled is a refusal. Nothing is sent again.
 * - The list is read again after every write (invalidateServers). No
 *   branch reads an error's text: it is only shown.
 */
import * as React from 'react';
import type { QueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { ApiError, api, unwrap, type ServerView, type ServersPage } from '@portcullis/api';
import { confirm, toast, typedConfirm } from '@portcullis/ui';
import type { FreshThen, Proof } from '../../../lib/access/fresh';
import { REMOVE_REFUSED, isClusterNode, isPrimary, removeRefused, removeText, revokeText } from '../../../lib/hub-settings/servers/model';
import { invalidateServers } from '../../../lib/hub-settings/servers/queries';
import { PHONE } from '../../ssh/code-dialog';

/** A revoke whose answer was lost: the watch's input. */
export interface LostRevoke {
  id: string;
  /** The server's name for the texts ("the primary" for the primary). */
  name: string;
  /** It was in the list before the revoke. */
  listed: boolean;
}

export interface RevokeRemoveDeps {
  qc: QueryClient;
  /** A revoke's answer was lost: start the watch. */
  onLost?: (l: LostRevoke) => void;
}

/** The server's real name for the texts ("the primary" for the primary; else its name, or its id). */
export const serverName = (s: Pick<ServerView, 'id' | 'name'>) => (isPrimary(s) ? 'the primary' : s.name || s.id);

/** The request's answer was lost (no status, or a 5xx): never the sign-in's failure. */
class LostAnswer extends Error {
  constructor() {
    super('The answer was lost.');
  }
}

/** True when an answer with this status is lost: none (0) or any 5xx. */
export const lostStatus = (status: number) => !status || status >= 500;

/** Sends the request; with lost, a broken connection or a 5xx rejects with LostAnswer. */
async function send<T>(call: () => Promise<Parameters<typeof unwrap>[0]>, lost: boolean): Promise<T> {
  let res: Parameters<typeof unwrap>[0];
  try {
    res = await call();
  } catch (err) {
    if (lost) throw new LostAnswer();
    throw err;
  }
  try {
    return await unwrap<T>(res);
  } catch (err) {
    if (lost && err instanceof ApiError && lostStatus(err.status)) throw new LostAnswer();
    throw err;
  }
}

/** A proof that arrived after the dialog was given up on: never sent. */
class Dropped extends Error {
  constructor() {
    super('');
  }
}

const LOCK = <Lock className="h-4 w-4" aria-hidden="true" />;

const freshLine = (
  <p className="flex items-start gap-2">
    <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
    <span>A fresh sign-in follows.</span>
  </p>
);

/** The dialog's body: the old row's text, with its expected id. */
const body = (id: string, text: string) => (
  <div data-srv-expect={id} className="[overflow-wrap:anywhere]">
    <p>{text}</p>
  </div>
);

const hooks = (action: 'revoke' | 'remove') => ({
  dialog: `srv-confirm=${action}`,
  input: 'srv-typed',
  id: 'srv-typed',
  approve: 'srv-go',
  cancel: 'srv-cancel',
});

const messageOf = (err: unknown) => (err instanceof Error && err.message ? err.message : 'Failed');

type RevokeAnswer = { status: string; server: string; parked?: boolean; warning?: string };
type RemoveAnswer = { status: string; server: string; op?: string };

/**
 * The typed confirm for action, run in onApprove with the proof; done
 * gets the answer. Resolves whether it was approved and answered.
 */
function typedServerConfirm<T>(
  action: 'revoke' | 'remove',
  s: ServerView,
  o: {
    title: string;
    text: string;
    label: string;
    freshThen: FreshThen;
    request: (p: Proof) => Promise<T>;
    done: (answer: T) => void;
    deps: RevokeRemoveDeps;
    listed: boolean;
  }
): Promise<boolean> {
  // Given up on (Cancel, or the dialog replaced): fail closed. A proof
  // that arrives afterwards is dropped (nothing sent, nothing shown); a
  // refusal of a request already sent is a toast instead of being dropped.
  let gone = false;
  let sent = false;
  const send = (p: Proof): Promise<T> => {
    if (gone) return Promise.reject(new Dropped());
    sent = true;
    return o.request(p);
  };
  const shown = typedConfirm({
    title: o.title,
    body: body(s.id, o.text),
    expected: s.id,
    trim: true,
    note: freshLine,
    confirmLabel: (
      <>
        {LOCK}
        {o.label}
      </>
    ),
    danger: true,
    className: PHONE,
    hooks: hooks(action),
    // No await before freshThen(): the sign-in window opens inside the click.
    onApprove: () =>
      o.freshThen(send).then(
        (answer) => {
          void invalidateServers(o.deps.qc);
          o.done(answer);
        },
        (err: unknown) => {
          // Given up on before anything was sent (the proof came late, or the
          // sign-in failed or was closed too): nothing happened, nothing to say.
          if (!sent) {
            if (gone) return;
            throw err;
          }
          void invalidateServers(o.deps.qc);
          if (err instanceof LostAnswer) {
            // The dialog closes; the watch asks the Hub (GETs only).
            o.deps.onLost?.({ id: s.id, name: serverName(s), listed: o.listed });
            return;
          }
          if (gone) toast.error(messageOf(err));
          throw err;
        }
      ),
  });
  void shown.then((ok) => {
    if (!ok) gone = true;
  });
  return shown;
}

/** Revoke… s (lost or stolen): typed id, fresh sign-in, POST …/revoke; a lost answer goes to deps.onLost. */
export function revokeServer(
  s: ServerView,
  page: ServersPage | null | undefined,
  freshThen: FreshThen,
  deps: RevokeRemoveDeps
): Promise<boolean> {
  const id = s.id;
  return typedServerConfirm<RevokeAnswer>('revoke', s, {
    title: `Revoke ${s.name || id} (${id})?`,
    text: revokeText(page, s),
    label: 'Revoke',
    freshThen,
    deps,
    listed: !!page && (page.servers || []).some((x) => x.id === id),
    request: (p) =>
      send<RevokeAnswer>(() => api.POST('/api/servers/{id}/revoke', { params: { path: { id } }, body: { confirm: id, ...p } }), true),
    done: (ans) => {
      if (ans && ans.parked) toast.warning('Revoked; waiting for quorum to remove its etcd member. ' + (ans.warning || ''));
      else toast.success('Revoked.');
    },
  });
}

/** Remove… s: typed id, fresh sign-in, DELETE; a worker with instances: REMOVE_REFUSED with only Close. */
export function removeServer(
  s: ServerView,
  page: ServersPage | null | undefined,
  freshThen: FreshThen,
  deps: RevokeRemoveDeps
): Promise<boolean> {
  const id = s.id;
  const title = `Remove ${isClusterNode(s) ? 'node ' : ''}${s.name || id} (${id})?`;
  if (removeRefused(s)) {
    return confirm({
      title,
      body: (
        <p role="alert" data-srv-expect={id} className="text-danger-text [overflow-wrap:anywhere]">
          {REMOVE_REFUSED}
        </p>
      ),
      confirmLabel: null,
      cancelLabel: 'Close',
      danger: true,
      className: PHONE,
      hooks: { dialog: 'srv-confirm=remove', cancel: 'srv-cancel' },
    });
  }
  return typedServerConfirm<RemoveAnswer>('remove', s, {
    title,
    text: removeText(page, s),
    label: 'Remove',
    freshThen,
    deps,
    listed: true,
    request: (p) =>
      send<RemoveAnswer>(() => api.DELETE('/api/servers/{id}', { params: { path: { id } }, body: { confirm: id, ...p } }), false),
    done: (ans) => toast.success(ans && ans.op === 'node_remove' ? "Removing: follow it on the node's row." : 'Removed.'),
  });
}
