'use client';

/**
 * <DecideCard>: the confirm page's decision (contract §15.6, §5.1 "Fresh
 * auth"; plan 8 Task 7), inside #cf-decide while the confirmation is
 * pending. Carried over from the old web/confirm.js.
 *
 *   - #cf-typed: the typed check (matches(): the input, trimmed, equals
 *     typed exactly; the Hub is still the judge).
 *   - #cf-approve (or Enter in a matching field) is startApprove(): it calls
 *     freshAuth() inside the click, before any await, so the popup opens;
 *     while the sign-in runs the field and Approve are off and Decline reads
 *     "Decline (cancels the sign-in)". The proof is posted with the trimmed
 *     typed text: {decision: 'approve', typed, code, code_verifier, nonce}.
 *   - #cf-decline posts {decision: 'decline'}; during a sign-in it first
 *     calls cancelFreshAuth() and abandons the flow, so a proof that still
 *     arrives is dropped, never posted.
 *   - The answer: 200 {state}, or 409 with a JSON {state}, is onDone(state)
 *     (#confirm[data-state] and #cf-state-text: data-state is "approved"
 *     only once the Hub said so). Anything else (the typed_mismatch 409
 *     text, a 403 fresh_auth_required or impersonating, a network failure,
 *     an HTML 5xx) keeps the form, re-enabled, with the message in
 *     #cf-status (onStatus, warn).
 *   - fresh_auth.refusal (the person can't pass the governing rule) shows at
 *     once as a warn note, with Approve off; Decline still works.
 *   - While impersonating (useCanWrite() false) the field and both buttons
 *     are off, with the drawn sentence under them: no request is ever sent.
 *
 * Every message is the opener's (the old texts). Every value is text.
 */
import * as React from 'react';
import { CircleX, Lock, TriangleAlert } from 'lucide-react';
import { api, unwrap, ApiError, type ConfirmationDecision, type ConfirmationView } from '@portcullis/api';
import { Button } from '../button';
import { Input } from '../input';
import { useSession } from '../shell/session';
import { useCanWrite } from '../shell/session-context';
import { freshAuth, cancelFreshAuth, FreshAuthError } from '../freshauth/opener';
import { matches } from './confirm-model';

/** #cf-status's tone: busy (waiting, recording) or warn (a failure). */
export type DecideTone = '' | 'busy' | 'warn';

export interface DecideCardProps {
  view: ConfirmationView;
  /** The Hub's answer: the confirmation's new state. */
  onDone: (state: string) => void;
  /** The text for #cf-status ('' clears it). */
  onStatus: (text: string, tone: DecideTone) => void;
}

/** The longest message shown from an answer. */
const MAX_MESSAGE = 300;

/** The text a failure shows: an ApiError's, a FreshAuthError's ('' for cancelled), else the error's own. */
function failureText(err: unknown): string {
  if (err instanceof FreshAuthError) return err.message;
  if (err instanceof ApiError) return (err.message.trim() || `HTTP ${err.status}`).slice(0, MAX_MESSAGE);
  if (err instanceof Error && err.message.trim()) return err.message.trim().slice(0, MAX_MESSAGE);
  return 'The request failed: nothing changed.';
}

/** A {state} answer's state, or null. */
function stateOf(body: unknown): string | null {
  if (!body || typeof body !== 'object') return null;
  const s = (body as Record<string, unknown>).state;
  return typeof s === 'string' && s ? s : null;
}

async function decide(id: string, body: ConfirmationDecision): Promise<string> {
  const res = await api.POST('/api/me/confirmations/{id}', { params: { path: { id } }, body });
  const ok = res.response.ok ? stateOf(res.data) : null;
  if (ok) return ok;
  // No longer pending: the JSON {state} (the typed check's 409 is text).
  if (res.response.status === 409) {
    const s = stateOf(res.error);
    if (s) return s;
  }
  await unwrap(res);
  // A 2xx without a state.
  throw new ApiError('', res.response.status);
}

type Phase = 'idle' | 'flow' | 'sending';

const note = 'flex items-start gap-2 rounded-md border border-warn/60 p-3 text-sm text-warn-text';

export function DecideCard({ view, onDone, onStatus }: DecideCardProps) {
  const session = useSession();
  const canWrite = useCanWrite();
  const [input, setInput] = React.useState('');
  const [phase, setPhase] = React.useState<Phase>('idle');
  // The sign-in flow this card waits on; anything else's resolution is dropped.
  const flowRef = React.useRef(0);
  const seqRef = React.useRef(0);
  const mounted = React.useRef(true);
  React.useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      if (flowRef.current) {
        flowRef.current = 0;
        cancelFreshAuth();
      }
    };
  }, []);

  const fa = view.fresh_auth;
  const refusal = fa?.refusal || '';
  const pcMethod = fa?.pc_method === 'totp' ? 'totp' : '';
  const ok = matches(input, view.typed);
  const impId = React.useId();

  const send = (body: ConfirmationDecision) => {
    decide(view.id, body).then(
      (state) => {
        if (!mounted.current) return;
        onStatus('', '');
        onDone(state);
      },
      (err: unknown) => {
        if (!mounted.current) return;
        setPhase('idle');
        onStatus(failureText(err), 'warn');
      }
    );
  };

  // Called from the click (or Enter) itself: freshAuth opens the popup
  // before any await, so pop-up blockers allow it.
  const startApprove = () => {
    if (!canWrite || refusal || phase !== 'idle' || !ok) return;
    const typed = input.trim();
    const mine = ++seqRef.current;
    flowRef.current = mine;
    const flow = freshAuth(fa, { pcMethod, refusal, onStatus: (t) => onStatus(t, 'busy') });
    setPhase('flow');
    flow.then(
      (r) => {
        if (flowRef.current !== mine || !mounted.current) return; // abandoned (Decline)
        flowRef.current = 0;
        if (r.kind !== 'proof') {
          setPhase('idle');
          onStatus("A fresh sign-in isn't available right now. Try again later.", 'warn');
          return;
        }
        setPhase('sending');
        onStatus('Recording your approval…', 'busy');
        send({ decision: 'approve', typed, ...r.proof });
      },
      (err: unknown) => {
        if (flowRef.current !== mine || !mounted.current) return;
        flowRef.current = 0;
        setPhase('idle');
        const t = failureText(err);
        onStatus(t, t ? 'warn' : '');
      }
    );
  };

  const startDecline = () => {
    if (!canWrite || phase === 'sending') return;
    if (flowRef.current) {
      // Abandon first: the cancelled flow's answer (or a late proof) is no one's.
      flowRef.current = 0;
      cancelFreshAuth();
    }
    setPhase('sending');
    onStatus('Recording your decision…', 'busy');
    send({ decision: 'decline' });
  };

  const approveOff = !canWrite || !!refusal || phase !== 'idle' || !ok;
  const describedBy = canWrite ? undefined : impId;
  const who = session.impersonation?.target || session.user;

  return (
    <div className="flex flex-col gap-3">
      <div>
        <label htmlFor="cf-typed" className="mb-1.5 block text-sm">
          Type <strong className="font-mono font-semibold [overflow-wrap:anywhere]">{view.typed}</strong> to confirm,
          then approve by signing in again.
        </label>
        <Input
          id="cf-typed"
          className="font-mono"
          autoComplete="off"
          spellCheck={false}
          value={input}
          disabled={!canWrite || phase !== 'idle'}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => {
            // Not the Enter that ends an IME composition (it picks the candidate).
            if (e.key === 'Enter' && !e.nativeEvent.isComposing && ok) {
              e.preventDefault();
              startApprove();
            }
          }}
        />
      </div>
      {refusal && (
        <div className={note} data-tone="warn">
          <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p className="min-w-0 [overflow-wrap:anywhere]">{refusal}</p>
        </div>
      )}
      {!canWrite && (
        <div className={note} data-tone="warn">
          <TriangleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p id={impId} className="min-w-0 [overflow-wrap:anywhere]">
            {`You’re signed in as ${who}. Confirmations can’t be approved or declined while you’re signed in as someone else: Stop first.`}
          </p>
        </div>
      )}
      <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
        <Button
          type="button"
          id="cf-approve"
          variant="danger"
          disabled={approveOff}
          aria-describedby={describedBy}
          onClick={startApprove}
        >
          <Lock className="h-4 w-4" aria-hidden="true" />
          Approve and sign in again
        </Button>
        <Button
          type="button"
          id="cf-decline"
          variant="outline"
          disabled={!canWrite || phase === 'sending'}
          aria-describedby={describedBy}
          onClick={startDecline}
        >
          {phase === 'flow' ? 'Decline (cancels the sign-in)' : 'Decline'}
        </Button>
      </div>
    </div>
  );
}
