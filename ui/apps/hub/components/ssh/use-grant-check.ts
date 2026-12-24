'use client';

/**
 * useGrantCheck(draft): the server's check of a draft grant (POST
 * /api/ssh/grants/check: {privileged, why?, confirm_required,
 * fresh_required}), which replaces the old looksPrivileged (a grant can be
 * privileged because of a host's report, which only the Hub knows).
 *
 * - Debounced (300 ms) and keyed by a sequence number: every new draft
 *   takes the next number, and an answer for an older one is dropped
 *   (Review Focus 3). The state also names the draft it is for, so a
 *   render between a change and its effect never shows the old answer.
 * - While a check is pending, or it failed (a refusal, or an answer
 *   without the three booleans), the state is {pending: true} (plus the
 *   refusal's text as error): never "not privileged". The caller keeps
 *   Save off.
 * - A draft without a group or a host group is never sent: pending.
 * - fromPreview(draft, answer): /preview carries the same four fields, or
 *   none when the server can't check the draft. It counts as the check of
 *   that draft (only while it is still the current one); without them the
 *   check is failed.
 */
import * as React from 'react';
import { api, unwrap, type GrantCheck } from '@portcullis/api';

export interface GrantDraft {
  id?: string;
  group: string;
  host_group: string;
  accounts: string[];
  sudo: 'none' | 'full';
  ttl_hours?: number;
  port_forwarding: boolean;
  agent_forwarding: boolean;
}

export type GrantCheckState = { pending: true; error?: string } | ({ pending: false } & GrantCheck);

export const CHECK_DELAY_MS = 300;

/** The three booleans the check must carry; anything else is a failed check. */
export function asCheck(v: unknown): GrantCheck | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  if (typeof c.privileged !== 'boolean' || typeof c.confirm_required !== 'boolean' || typeof c.fresh_required !== 'boolean') {
    return null;
  }
  const out: GrantCheck = {
    privileged: c.privileged,
    confirm_required: c.confirm_required,
    fresh_required: c.fresh_required,
  };
  if (typeof c.why === 'string' && c.why) out.why = c.why;
  return out;
}

const keyOf = (d: GrantDraft | null) => (d && d.group && d.host_group ? JSON.stringify(d) : '');

const PENDING: GrantCheckState = { pending: true };
/** The reason of an answer without the three booleans (the sheet says "The Hub couldn't check this grant: <reason>"). */
export const MALFORMED = 'its answer was incomplete';

export function useGrantCheck(draft: GrantDraft | null) {
  const key = keyOf(draft);
  const seq = React.useRef(0);
  const current = React.useRef('');
  const [result, setResult] = React.useState<{ key: string; state: GrantCheckState }>({ key: '', state: PENDING });

  React.useEffect(() => {
    const mine = ++seq.current;
    current.current = key;
    if (!key) return;
    const body = JSON.parse(key) as GrantDraft;
    const settle = (state: GrantCheckState) => {
      if (mine === seq.current) setResult({ key, state });
    };
    const timer = setTimeout(() => {
      api
        .POST('/api/ssh/grants/check', { body })
        .then((r) => unwrap<GrantCheck>(r))
        .then(
          (v) => {
            const c = asCheck(v);
            settle(c ? { pending: false, ...c } : { pending: true, error: MALFORMED });
          },
          (err: unknown) => settle({ pending: true, error: err instanceof Error ? err.message : String(err) })
        );
    }, CHECK_DELAY_MS);
    return () => clearTimeout(timer);
  }, [key]);

  const fromPreview = React.useCallback((d: GrantDraft, answer: unknown) => {
    const k = keyOf(d);
    if (!k || k !== current.current) return;
    // Supersedes any check still in flight for this draft (same answer).
    seq.current++;
    const c = asCheck(answer);
    setResult({ key: k, state: c ? { pending: false, ...c } : { pending: true, error: MALFORMED } });
  }, []);

  const state = key && result.key === key ? result.state : PENDING;
  return { state, fromPreview };
}
