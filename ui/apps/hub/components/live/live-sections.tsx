'use client';

/**
 * <LiveSections v now>: the Live page's sections (web/live.js's sections,
 * the Plan 5 mockup's live.html), in the drawn order, each a
 * data-live-sec box:
 *
 * - strip: the count tiles (data-live-strip, stripItems);
 * - imp: who is signed in as someone else (data-live-imp, role=status),
 *   with "Stop it in Settings → Sign-in";
 * - people and ops, side by side from lg: the people (data-live-people,
 *   rows data-live-person, data-live-by) and the operations
 *   (data-live-ops, rows data-live-op-row: Show progress, data-live-op, for
 *   a running instance op, else Open), the failed ones folded
 *   (details data-live-details="failed", data-live-failed);
 * - apps (data-live-apps, rows data-live-app; the quiet ones folded:
 *   details data-live-details="quiet", data-live-quiet);
 * - signins (data-live-signins, rows data-live-signin="<kind>"; the
 *   failures by address folded: details data-live-details="ips",
 *   data-live-ips).
 *
 * A source that can't be read says so (data-live-cant, a dashed box),
 * never "nobody"; a real empty says what it means (data-live-empty). An
 * administrator acting as someone is the amber eye tag "<admin> as
 * <person>". From md the lists are tables; below md, rows. Each
 * <details>' open state is React state by its name and every row is
 * keyed, so a poll keeps what is open and what has the focus. Server
 * values are text nodes only.
 */
import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, Boxes, ChevronRight, Eye, KeyRound, Loader, Users, XCircle } from 'lucide-react';
import type { LiveApp, LiveOp, LivePerson, LiveSignIn, LiveView } from '@portcullis/api';
import {
  Button,
  Mono,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import { useOpProgress } from '../op/op-progress-context';
import { useHubTime } from '../../lib/time/hub-time';
import {
  SIGNIN_STOP_HREF,
  agoText,
  appHref,
  fmtRate,
  opLine,
  personHref,
  plural,
  signinWhat,
  stripItems,
  who,
} from '../../lib/live/model';

type Open = Record<string, boolean>;

const LINK =
  'text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const MUTED = 'text-xs text-text-muted';
// Text on a warn tint is the body colour: warn-text (amber-700) on bg-warn/10
// is 4.2:1 in the light theme; the border and the icons carry the amber.
const WARN = 'rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text';
const TAG =
  'inline-flex items-center gap-1 rounded-full border border-warn/60 bg-warn/15 px-2 py-0.5 text-xs font-medium text-text';
const ROW = 'border-b border-border py-2 last:border-0';
const SUMMARY =
  'flex min-h-[var(--pc-touch)] cursor-pointer list-none items-center gap-1 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus [&::-webkit-details-marker]:hidden';

function Cant({ why }: { why: string }) {
  return (
    <p data-live-cant="" className="flex items-start gap-2 rounded-md border border-dashed border-border px-3 py-2 text-sm text-text-muted">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
      <span>Can’t be read right now: {why}</span>
    </p>
  );
}

function Empty({ children }: { children: React.ReactNode }) {
  return (
    <p data-live-empty="" className="text-sm text-text-muted">
      {children}
    </p>
  );
}

/** The amber eye tag: "<as> as <user>". */
function AsTag({ as, user }: { as: string; user: string }) {
  return (
    <span
      title={`${as} signed in as ${user}`}
      className={cn(TAG, 'max-w-full')}
    >
      <Eye className="h-3.5 w-3.5 shrink-0 text-warn-text" aria-hidden="true" />
      <span className="min-w-0 break-all">
        {as} as {user}
      </span>
    </span>
  );
}

/** The person, linking to their sign-in history. */
function Person({ user }: { user: string }) {
  return (
    <Link href={personHref(user)} title={`${user}’s sign-in history (IP and browser)`} className={LINK}>
      <Mono className="break-all">{user}</Mono>
    </Link>
  );
}

/** "<by> as <user>" when an administrator acted, else the person. */
function Who({ user, by }: { user: string; by?: string }) {
  const w = who(user, by);
  return w.as ? <AsTag as={w.as} user={w.user} /> : <Person user={w.user} />;
}

function Card({ k, icon: Icon, title, children }: { k: string; icon: typeof Users; title: string; children: React.ReactNode }) {
  const id = React.useId();
  return (
    <section
      data-live-sec={k}
      aria-labelledby={id}
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id={id} className="flex items-center gap-2 text-base font-semibold">
        <Icon className="h-4 w-4 text-text-muted" aria-hidden="true" />
        {title}
      </h2>
      {children}
    </section>
  );
}

/** A <details> whose open state is the page's, by name. */
function Fold({
  name,
  open,
  onOpen,
  summary,
  children,
}: {
  name: string;
  open: Open;
  onOpen: (name: string, open: boolean) => void;
  summary: string;
  children: React.ReactNode;
}) {
  return (
    <details
      data-live-details={name}
      open={!!open[name]}
      onToggle={(e) => onOpen(name, e.currentTarget.open)}
      className="group"
    >
      <summary className={SUMMARY}>
        <ChevronRight className="h-4 w-4 shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        {summary}
      </summary>
      <div className="pt-2">{children}</div>
    </details>
  );
}

function Strip({ v }: { v: LiveView }) {
  return (
    <div data-live-sec="strip">
      <div data-live-strip="" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
        {stripItems(v).map((i) => (
          <div key={i.label} className="rounded-lg border border-border bg-surface px-3 py-2">
            <div className={cn('text-xl font-semibold tabular-nums', i.bad && 'text-danger-text')}>{i.value}</div>
            <div className={MUTED}>{i.label}</div>
          </div>
        ))}
      </div>
    </div>
  );
}

function Impersonations({ v }: { v: LiveView }) {
  const t = useHubTime();
  const run = v.impersonations || [];
  return (
    <div data-live-sec="imp" className="empty:hidden">
      {run.length > 0 && (
        <div data-live-imp="" role="status" className={cn(WARN, 'space-y-2')}>
          <div className="flex flex-wrap items-center gap-2 font-semibold">
            <Eye className="h-4 w-4 shrink-0 text-warn-text" aria-hidden="true" />
            <span>Signed in as someone else</span>
            <span className="flex-1" />
            <Link
              href={SIGNIN_STOP_HREF}
              title="Settings → Sign-in: the running ones and Stop"
              className="inline-flex min-h-[var(--pc-touch)] items-center rounded-md border border-border bg-surface px-3 text-sm font-medium text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
            >
              Stop it in Settings → Sign-in
            </Link>
          </div>
          <ul className="space-y-1">
            {run.map((r) => (
              <li key={r.id} data-live-imp-row={r.id} className="break-words text-text">
                <b>{r.admin}</b> as <Mono>{r.person}</Mono> since {t.hhmm(r.started)}, until {t.hhmm(r.until)}
                {r.reason ? ` — “${r.reason}”` : ''}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function Activity({ r, now }: { r: LivePerson; now: number }) {
  if (r.active)
    return (
      <span className="inline-flex items-center gap-1.5 text-sm text-success-text">
        <span className="h-2 w-2 rounded-full bg-success" aria-hidden="true" />
        active now
      </span>
    );
  return <span>idle {agoText(r.last_access, now)}</span>;
}

function PersonWho({ r }: { r: LivePerson }) {
  return (
    <span className="inline-flex min-w-0 flex-wrap items-center gap-1.5">
      {r.by && <AsTag as={r.by} user={r.user} />}
      <Person user={r.user} />
      {r.impersonated_by && (
        <span
          title="no session could be matched to it"
          className={cn(TAG, 'max-w-full')}
        >
          <Eye className="h-3.5 w-3.5 shrink-0 text-warn-text" aria-hidden="true" />
          <span className="min-w-0 break-all">being impersonated by {r.impersonated_by}</span>
        </span>
      )}
    </span>
  );
}

const personHooks = (r: LivePerson) => ({ 'data-live-person': r.user, ...(r.by ? { 'data-live-by': r.by } : {}) });

function People({ v, now, wide }: { v: LiveView; now: number; wide: boolean }) {
  const t = useHubTime();
  const p = v.people || ({} as LiveView['people']);
  const rows = p.rows || [];
  let body: React.ReactNode;
  if (p.error) body = <Cant why={p.error} />;
  else if (!rows.length) body = <Empty>Nobody is signed in.</Empty>;
  else
    body = (
      <>
        {p.marks_error ? (
          <p className={WARN}>
            Who started each session can’t be read ({p.marks_error}): every person someone is signed in as is marked.
          </p>
        ) : (
          p.marks_partial && (
            <p data-live-marks-partial="" className={WARN}>
              More people were signed in as someone else this hour than could be read: a session not matched is marked
              on its person instead.
            </p>
          )
        )}
        {p.truncated && (
          <p data-live-truncated="" className={MUTED}>
            Showing {p.sessions} of {p.total > 0 ? p.total : 'more'} sessions.
          </p>
        )}
        {wide ? (
          <Table data-live-people="">
            <TableHeader>
              <TableRow>
                <TableHead>Person</TableHead>
                <TableHead>Sessions</TableHead>
                <TableHead>Activity</TableHead>
                <TableHead>Signed in</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((r) => (
                <TableRow key={`${r.user}\n${r.by}`} {...personHooks(r)}>
                  <TableCell>
                    <PersonWho r={r} />
                  </TableCell>
                  <TableCell className="tabular-nums">{r.sessions}</TableCell>
                  <TableCell>
                    <Activity r={r} now={now} />
                  </TableCell>
                  <TableCell className="tabular-nums">{t.hhmm(r.started)}</TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div data-live-people="">
            {rows.map((r) => (
              <div key={`${r.user}\n${r.by}`} {...personHooks(r)} className={ROW}>
                <div className="flex flex-wrap items-center gap-2">
                  <PersonWho r={r} />
                  <span className="flex-1" />
                  <Activity r={r} now={now} />
                </div>
                <div className={MUTED}>
                  {plural(r.sessions, 'session', 'sessions')} · signed in {t.hhmm(r.started)}
                </div>
              </div>
            ))}
          </div>
        )}
      </>
    );
  return (
    <Card k="people" icon={Users} title="People">
      {body}
    </Card>
  );
}

function OpRow({ o, failed, now }: { o: LiveOp; failed: boolean; now: number }) {
  const t = useHubTime();
  const progress = useOpProgress();
  const l = opLine(o, failed, now, t.hhmm);
  const parts = [l.step, l.by, l.when].filter(Boolean);
  return (
    <div data-live-op-row={o.key} className={ROW}>
      <div className="flex flex-wrap items-center gap-2">
        <b className="min-w-0 break-words font-semibold">{l.what}</b>
        <span className="flex-1" />
        {l.action?.kind === 'progress' && (
          <Button
            type="button"
            variant="outline"
            size="sm"
            data-live-op={o.key}
            onClick={() => progress.open(o.key, o.op_id || undefined)}
          >
            Show progress
          </Button>
        )}
        {l.action?.kind === 'open' && (
          <Link href={l.action.href} className={cn(LINK, 'inline-flex min-h-[var(--pc-touch)] items-center text-sm')}>
            Open
          </Link>
        )}
      </div>
      <div className={cn(MUTED, 'break-words')}>
        {l.error && (
          <>
            <span className="text-danger-text">{l.error}</span>
            {' · '}
          </>
        )}
        {parts.join(' · ')}
        {l.stopping && ' · stopping…'}
      </div>
    </div>
  );
}

function Ops({ v, now, open, onOpen }: { v: LiveView; now: number; open: Open; onOpen: (n: string, o: boolean) => void }) {
  const run = v.ops || [];
  const bad = v.failed_ops || [];
  return (
    <Card k="ops" icon={Loader} title="Operations">
      {run.length ? (
        <div data-live-ops="">
          {run.map((o) => (
            <OpRow key={o.key} o={o} failed={false} now={now} />
          ))}
        </div>
      ) : (
        <Empty>Nothing is running.</Empty>
      )}
      {bad.length > 0 && (
        <Fold name="failed" open={open} onOpen={onOpen} summary={`Failed in the last hour (${bad.length})`}>
          <div data-live-failed="">
            {bad.map((o) => (
              <OpRow key={o.key} o={o} failed now={now} />
            ))}
          </div>
        </Fold>
      )}
    </Card>
  );
}

function Opened({ a }: { a: LiveApp }) {
  const t = useHubTime();
  const opened = a.opened || [];
  if (!opened.length) return <span className={MUTED}>nobody</span>;
  return (
    <>
      {opened.map((o, i) => (
        <React.Fragment key={`${o.user}\n${o.by}\n${o.at}`}>
          {i > 0 && ', '}
          <Who user={o.user} by={o.by} /> <span className={MUTED}>{t.hhmm(o.at)}</span>
        </React.Fragment>
      ))}
    </>
  );
}

function Rate({ n, ge }: { n: number | null; ge: string }) {
  const r = fmtRate(n);
  return r ? <>{ge + r}</> : <span className={MUTED}>not measured</span>;
}

function Network({ a }: { a: LiveApp }) {
  const ge = a.net_partial ? '≥ ' : '';
  return (
    <>
      <Rate n={a.net_rx_bps} ge={ge} /> in · <Rate n={a.net_tx_bps} ge={ge} /> out
    </>
  );
}

function Native({ a }: { a: LiveApp }) {
  if (a.oidc_active == null) return <span className={MUTED}>—</span>;
  return (
    <>
      {a.oidc_active}
      {a.oidc_offline ? (
        <>
          {' '}
          <span className={MUTED}>+ {a.oidc_offline} offline</span>
        </>
      ) : null}
    </>
  );
}

function AppLink({ a }: { a: LiveApp }) {
  return (
    // At least 24 px tall (WCAG 2.5.8 target size): the phone list's names sit one per row.
    <Link href={appHref(a.instance)} className={cn(LINK, 'inline-flex min-h-6 max-w-full items-center break-words')}>
      {a.name || a.instance}
    </Link>
  );
}

function AppList({ rows, wide, hook }: { rows: LiveApp[]; wide: boolean; hook: 'data-live-apps' | 'data-live-quiet' }) {
  const hooks = { [hook]: '' };
  if (!wide)
    return (
      <div {...hooks}>
        {rows.map((a) => (
          <div key={a.instance} data-live-app={a.instance} className={ROW}>
            <div className="font-medium">
              <AppLink a={a} />
            </div>
            <div className={cn(MUTED, 'break-words')}>
              Opened: <Opened a={a} />
            </div>
            <div className={MUTED}>
              Network: <Network a={a} /> · native sessions: <Native a={a} />
            </div>
          </div>
        ))}
      </div>
    );
  return (
    <Table {...hooks}>
      <TableHeader>
        <TableRow>
          <TableHead>App</TableHead>
          <TableHead>Opened in the last 15 min</TableHead>
          <TableHead>Network now</TableHead>
          <TableHead>Native sign-in sessions</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((a) => (
          <TableRow key={a.instance} data-live-app={a.instance}>
            <TableCell>
              <AppLink a={a} />
            </TableCell>
            <TableCell>
              <Opened a={a} />
            </TableCell>
            <TableCell className="tabular-nums">
              <Network a={a} />
            </TableCell>
            <TableCell className="tabular-nums">
              <Native a={a} />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Apps({ v, wide, open, onOpen }: { v: LiveView; wide: boolean; open: Open; onOpen: (n: string, o: boolean) => void }) {
  const a = v.apps || ({} as LiveView['apps']);
  const rows = a.rows || [];
  const busy = rows.filter((r) => !r.quiet);
  const quiet = rows.filter((r) => r.quiet);
  return (
    <Card k="apps" icon={Boxes} title="Apps">
      {a.opened_error && <Cant why={'who opened which app: ' + a.opened_error} />}
      {a.net_error && <Cant why={'the network figures: ' + a.net_error} />}
      {a.oidc_error && <Cant why={'the native sign-in sessions: ' + a.oidc_error} />}
      {a.incomplete && (
        <p data-live-incomplete="" className={WARN}>
          A replica couldn’t be read: who opened which app may be missing some.
        </p>
      )}
      {a.partial && (
        <p data-live-partial="" className={WARN}>
          The opened log is longer than one read: the earliest opens of the last 15 minutes may be missing.
        </p>
      )}
      {!rows.length ? (
        <Empty>No app is enabled.</Empty>
      ) : (
        <>
          {busy.length ? (
            <AppList rows={busy} wide={wide} hook="data-live-apps" />
          ) : (
            <Empty>{a.opened_error ? 'No app shows any activity that could be read.' : 'No app shows any activity.'}</Empty>
          )}
          <p className={MUTED}>
            Network is every container’s traffic, the app’s own database included: activity, not web traffic. Opened is
            the first request of a session to the app.
          </p>
          {quiet.length > 0 && (
            <Fold name="quiet" open={open} onOpen={onOpen} summary={`Show quiet apps (${quiet.length})`}>
              <AppList rows={quiet} wide={wide} hook="data-live-quiet" />
            </Fold>
          )}
        </>
      )}
    </Card>
  );
}

function SignInWho({ e }: { e: LiveSignIn }) {
  if (e.removed)
    return (
      <span data-live-removed="" className={MUTED}>
        an account Keycloak no longer has
      </span>
    );
  if (e.unresolved || !e.user)
    return (
      <span data-live-unresolved="" className={MUTED}>
        name unavailable
      </span>
    );
  return <Who user={e.user} by={e.by} />;
}

function SignInWhat({ e }: { e: LiveSignIn }) {
  if (e.kind !== 'failed') return <>{signinWhat(e)}</>;
  return (
    <span className="inline-flex items-start gap-1 text-danger-text">
      <XCircle data-live-fail="" className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="break-words">{signinWhat(e)}</span>
    </span>
  );
}

function SignIns({ v, wide, open, onOpen }: { v: LiveView; wide: boolean; open: Open; onOpen: (n: string, o: boolean) => void }) {
  const t = useHubTime();
  const s = v.signins || ({} as LiveView['signins']);
  const ips = s.failed_ips || [];
  const evs = s.events || [];
  // Keyed on what the event is (an occurrence suffix only for exact
  // duplicates), never its index: a new sign-in on top keeps every row.
  const seen = new Map<string, number>();
  const keys = evs.map((e) => {
    const base = `${e.at}|${e.kind}|${e.user}|${e.by}`;
    const n = seen.get(base) ?? 0;
    seen.set(base, n + 1);
    return n ? `${base}|${n}` : base;
  });
  const key = (_e: LiveSignIn, i: number) => keys[i]!;
  let list: React.ReactNode;
  if (s.error) list = <Cant why={s.error} />;
  else if (!evs.length) list = <Empty>No sign-ins in the last hour.</Empty>;
  else
    list = (
      <>
        {wide ? (
          <Table data-live-signins="">
            <TableHeader>
              <TableRow>
                <TableHead>Time</TableHead>
                <TableHead>Person</TableHead>
                <TableHead>What</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {evs.map((e, i) => (
                <TableRow key={key(e, i)} data-live-signin={e.kind}>
                  <TableCell className="tabular-nums">{t.hhmm(e.at)}</TableCell>
                  <TableCell>
                    <SignInWho e={e} />
                  </TableCell>
                  <TableCell>
                    <SignInWhat e={e} />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        ) : (
          <div data-live-signins="">
            {evs.map((e, i) => (
              <div key={key(e, i)} data-live-signin={e.kind} className={ROW}>
                <div className="flex flex-wrap items-center gap-2">
                  <Mono className="text-xs">{t.hhmm(e.at)}</Mono>
                  <SignInWho e={e} />
                </div>
                <div className="text-sm">
                  <SignInWhat e={e} />
                </div>
              </div>
            ))}
          </div>
        )}
        {s.truncated && <p className={MUTED}>The newest {evs.length} are shown.</p>}
      </>
    );
  return (
    <Card k="signins" icon={KeyRound} title="Sign-ins, last hour">
      {s.failures_error ? (
        <Cant why={'the failed sign-ins: ' + s.failures_error} />
      ) : (
        <>
          {s.unknown_failures ? (
            <p data-live-unknown="" className="text-sm">
              {plural(s.unknown_failures, 'failed sign-in', 'failed sign-ins')} for unknown accounts.
            </p>
          ) : null}
          {ips.length > 0 && (
            <Fold name="ips" open={open} onOpen={onOpen} summary={`Failed sign-ins by address (${ips.length})`}>
              <ul data-live-ips="" className="space-y-1 text-sm">
                {ips.map((i) => (
                  <li key={i.ip}>
                    {plural(i.count, 'failure', 'failures')} from <Mono>{i.ip}</Mono>
                  </li>
                ))}
              </ul>
            </Fold>
          )}
        </>
      )}
      {list}
    </Card>
  );
}

export function LiveSections({ v, now }: { v: LiveView; now: number }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [open, setOpen] = React.useState<Open>({});
  const onOpen = React.useCallback(
    (name: string, isOpen: boolean) => setOpen((o) => (!!o[name] === isOpen ? o : { ...o, [name]: isOpen })),
    []
  );
  return (
    <div className="space-y-4">
      <Strip v={v} />
      <Impersonations v={v} />
      <div className="grid gap-4 lg:grid-cols-2">
        <People v={v} now={now} wide={wide} />
        <Ops v={v} now={now} open={open} onOpen={onOpen} />
      </div>
      <Apps v={v} wide={wide} open={open} onOpen={onOpen} />
      <SignIns v={v} wide={wide} open={open} onOpen={onOpen} />
    </div>
  );
}
