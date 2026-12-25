'use client';

/**
 * <ImpersonationCard> (id="impersonation", data-signin-imp): Settings →
 * Sign-in's "Signing in as someone else" (the old impersonationHtml,
 * toggleImpersonation and stopImpersonation, web/signin.js; the mockup's
 * card). It reads GET /api/impersonations itself (useImpersonations), so
 * it loads and fails on its own, outside the section's GET /api/signin gate.
 *
 * - The sub line with the Hub's max_minutes, then the switch "Let
 *   administrators sign in as another person" (<ApplySwitch>,
 *   data-signin-action="impersonation"), named by its visible <label>
 *   (clicking it switches). On → PUT /api/signin/impersonation
 *   {allowed: true} at once. Off → confirm() naming the running ones
 *   (each "root as alice, 26 min left, “reason”"; Cancel changes and
 *   sends nothing), then PUT {allowed: false}. The answer (an
 *   ImpersonationsView) replaces ['impersonations'].
 * - "Running now": one row per running one (data-signin-imp-row="<id>"):
 *   the eye, "<admin> is signed in as <person>", the warn badge "<n> min
 *   left" and "since 14:02 · reason “…” · until 14:32 (the Hub's time
 *   zone)", times in the Hub's zone (useHubTime), the minutes counting
 *   down from `until` once a minute (the section's `now`, the same tick
 *   as its status line); Stop… (data-signin-action="imp-stop", data-user,
 *   data-admin), every row's off while one Stop runs.
 * - Stop…: confirm(), then POST /api/directory/users/{person}/
 *   impersonation/stop {}. A 404 (it already ended) counts as done; either
 *   way the list is read again.
 * - None running: data-signin-imp-none, pointing at the people host.
 * - A load error: "Couldn't load it: <status> <message>. The switch stays
 *   as it was." with Try again, in the card.
 *
 * A refusal (of the switch or a Stop) shows at data-signin-err=
 * "impersonation" and the list is read again (the switch shows what the
 * Hub holds). Every write ends by reading the Settings counts again.
 * Names and reasons are text nodes.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Eye } from 'lucide-react';
import { ApiError, api, unwrap, type ImpersonationView, type ImpersonationsView } from '@portcullis/api';
import { Badge, Button, Skeleton, confirm, toast, useSession } from '@portcullis/ui';
import { ApplySwitch, type ApplyResult } from '../apply-switch';
import { SettingsCard } from '../settings-card';
import { SignInErr } from './impact-dialog';
import { invalidateSettingsCounts } from '../../../lib/hub-settings/attention';
import { shownRefusal } from '../../../lib/hub-settings/refusal';
import { setSignInErr } from '../../../lib/hub-settings/signin/errs';
import { minLeft, plural } from '../../../lib/hub-settings/signin/model';
import { IMPERSONATIONS_KEY, useImpersonations } from '../../../lib/hub-settings/signin/queries';
import { useHubTime } from '../../../lib/time/hub-time';

export const IMP_TITLE = 'Signing in as someone else';
export const IMP_SWITCH = 'Let administrators sign in as another person';
const ERR_KEY = 'impersonation';

export function impSub(maxMinutes: number): string {
  return (
    'For at most ' +
    plural(maxMinutes, 'minute', 'minutes') +
    ', after a typed reason and a fresh YubiKey touch; never as an administrator. The person is told at their next sign-in. Off: nobody can start one, and every running one ends.'
  );
}

function peopleHost(peopleURL: string): string {
  try {
    return new URL(peopleURL).host;
  } catch {
    return '';
  }
}

function loadWords(error: Error): string {
  const message = (error.message || 'failed').trim().replace(/\.+$/, '');
  const status = error instanceof ApiError && error.status ? `${error.status} ` : '';
  return status + message;
}

function Row({ r, now, onStop, stopping }: { r: ImpersonationView; now: number; onStop: () => void; stopping: boolean }) {
  const t = useHubTime();
  return (
    <li data-signin-imp-row={r.id} className="space-y-1 rounded-md border border-border px-3 py-2">
      <div className="flex flex-wrap items-center gap-2">
        <span className="flex min-w-0 items-center gap-1.5 break-words text-sm font-medium">
          <Eye className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{r.admin + ' is signed in as ' + r.person}</span>
        </span>
        <Badge variant="warn">{minLeft(r.until, now) + ' min left'}</Badge>
      </div>
      <p className="break-words text-xs text-text-muted">
        {'since ' + t.hhmm(r.started) + ' · reason “' + r.reason + '” · until ' + t.hhmm(r.until) + " (the Hub's time zone)"}
      </p>
      <div>
        <Button
          type="button"
          variant="outline"
          size="sm"
          write
          data-signin-action="imp-stop"
          data-user={r.person}
          data-admin={r.admin}
          disabled={stopping}
          onClick={onStop}
        >
          Stop…
        </Button>
      </div>
    </li>
  );
}

/** now: the section's minute ticker (one for the status line and the badges, so they agree). */
export function ImpersonationCard({ now }: { now: number }) {
  const qc = useQueryClient();
  const q = useImpersonations();
  const session = useSession();
  const switchId = React.useId();
  const [stopping, setStopping] = React.useState<string | null>(null);
  const iv = q.data;
  const running = (iv && iv.running) || [];

  const readAgain = () => qc.invalidateQueries({ queryKey: IMPERSONATIONS_KEY, exact: true });

  const onApply = async (next: boolean): Promise<ApplyResult> => {
    setSignInErr(qc, ERR_KEY, null);
    if (!next) {
      const run = (qc.getQueryData<ImpersonationsView>(IMPERSONATIONS_KEY)?.running || []).slice();
      const at = Date.now();
      const ok = await confirm({
        title: 'Stop letting administrators sign in as others?',
        body: (
          <>
            <p>
              {'Nobody can start one any more' +
                (run.length === 0
                  ? '.'
                  : run.length === 1
                    ? ', and the one running now ends:'
                    : ', and the ' + run.length + ' running now end:')}
            </p>
            {run.length ? (
              <ul className="mt-2 list-disc space-y-1 pl-5">
                {run.map((r) => (
                  <li key={r.id}>{r.admin + ' as ' + r.person + ', ' + minLeft(r.until, at) + ' min left, “' + r.reason + '”'}</li>
                ))}
              </ul>
            ) : null}
          </>
        ),
        confirmLabel: run.length === 0 ? 'Switch off' : run.length === 1 ? 'Switch off and end it' : 'Switch off and end them',
        danger: true,
        hooks: { dialog: 'signin-imp-off' },
      });
      if (!ok) return false;
    }
    try {
      const v = await unwrap<ImpersonationsView>(await api.PUT('/api/signin/impersonation', { body: { allowed: next } }));
      qc.setQueryData(IMPERSONATIONS_KEY, v);
      return `Signing in as someone else is switched ${next ? 'on' : 'off'}.`;
    } catch (err) {
      const r = shownRefusal(err);
      if (r) setSignInErr(qc, ERR_KEY, r);
      // What the Hub holds now: the switch goes back to it.
      void readAgain();
      return false;
    } finally {
      void invalidateSettingsCounts(qc);
    }
  };

  const onStop = async (r: ImpersonationView) => {
    if (stopping) return;
    const ok = await confirm({
      title: 'Stop ' + r.admin + ' signing in as ' + r.person + '?',
      body:
        'Their session as ' +
        r.person +
        ' ends now; ' +
        r.admin +
        ' is signed back in as themselves. ' +
        r.person +
        ' is told at their next sign-in, as for every impersonation.',
      confirmLabel: 'Stop',
      danger: true,
      hooks: { dialog: 'signin-imp-stop' },
    });
    if (!ok) return;
    setSignInErr(qc, ERR_KEY, null);
    setStopping(r.id);
    try {
      await unwrap<void>(
        await api.POST('/api/directory/users/{username}/impersonation/stop', {
          params: { path: { username: r.person } },
          body: {},
        })
      );
      toast.success(r.admin + ' is no longer signed in as ' + r.person + '.');
    } catch (err) {
      // A 404: it already ended, which is what was asked.
      if (!(err instanceof ApiError && err.status === 404)) {
        const ref = shownRefusal(err);
        if (ref) setSignInErr(qc, ERR_KEY, ref);
      }
    } finally {
      setStopping(null);
      void readAgain();
      void invalidateSettingsCounts(qc);
    }
  };

  const host = peopleHost(session.people_url) || 'the people site';

  return (
    <SettingsCard id="impersonation" data-signin-imp="" title={IMP_TITLE} sub={iv ? impSub(iv.max_minutes) : undefined}>
      <div className="space-y-3">
        {q.error ? (
          <div
            role="alert"
            data-signin-imp-error=""
            className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
          >
            <span className="min-w-0 break-words">
              {"Couldn't load it: " + loadWords(q.error) + '. The switch stays as it was.'}
            </span>
            <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
              Try again
            </Button>
          </div>
        ) : null}
        {iv ? (
          <>
            <div className="flex items-start gap-2">
              <ApplySwitch
                id={switchId}
                checked={iv.allowed}
                label={IMP_SWITCH}
                onApply={onApply}
                data-signin-action="impersonation"
              />
              <label htmlFor={switchId} className="cursor-pointer pt-1.5 text-sm">
                {IMP_SWITCH}
              </label>
            </div>
            <SignInErr errKey={ERR_KEY} />
            {running.length ? (
              <div className="space-y-2">
                <p className="text-xs font-medium uppercase tracking-wide text-text-muted">Running now</p>
                <ul className="space-y-2">
                  {running.map((r) => (
                    <Row key={r.id} r={r} now={now} stopping={stopping !== null} onStop={() => void onStop(r)} />
                  ))}
                </ul>
              </div>
            ) : (
              <p data-signin-imp-none="" className="text-sm text-text-muted">
                {'Nobody is signed in as someone else right now. Start one from a person' + "'" + 's page on ' + host + '.'}
              </p>
            )}
          </>
        ) : !q.error ? (
          <Skeleton data-signin-imp-loading="" className="h-16 w-full" />
        ) : null}
      </div>
    </SettingsCard>
  );
}
