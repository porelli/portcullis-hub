'use client';

/**
 * <DoctorPage>: /doctor/ (the old #doctor tab, web/doctor.js draw(); the
 * Plan 5 mockup's doctor.html): the header (Doctor; the status line "Last
 * disk scan: <date> · read <n> s ago", data-dr-last, or the running
 * scan's progress; "N operations running", data-dr-ops-running, a link to
 * the Live page, while any run; the primary action Run disk checks, data-dr-scan), the
 * intro, the note slot (data-dr-scan-result: the scan's result, a link's
 * gone note), the DNS and mail alerts, the severity chips ("Show", toggle
 * buttons with aria-pressed; a chip with none: "No <notes> to show."), then one section per
 * non-empty group (data-dr-sev) and the muted findings folded in
 * <details data-dr-sev="muted">. Nothing unmuted: "The doctor found
 * nothing", with the last scan and the muted count.
 *
 * ?instance=<id> (the app page's Doctor line) narrows the page to that
 * app's findings, shown as "Apps: <id> ×"; ?fp=&fix= is useDoctorFocus.
 * The page owns the cards' fix and mute panels (useDoctorPanels, by fp),
 * renders them into each card's data-dr-panel, and follows every busy
 * fix's op (FixOpWatch); a fix with an op keeps its card after the report
 * drops its finding (Review Focus 1). Unmute, Dismiss (the styled confirm)
 * and the scan are its other writes.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import type { DoctorFinding, DoctorReport } from '@portcullis/api';
import { Button, Mono, Skeleton, cn, useQueryParam } from '@portcullis/ui';
import Link from 'next/link';
import { chips, groups, lastScan, muted, opsRunningLine, SEV_TITLE, SEVERITIES, type SevFilter } from '../../lib/doctor/model';
import { useDoctorReport, useFolderNames, useUnmute } from '../../lib/doctor/queries';
import { syncDoctorBadge } from '../../lib/doctor/badges';
import { useNavCounts } from '../../lib/nav/queries';
import { useQueryClient } from '@tanstack/react-query';
import { useInstances } from '../../lib/apps/queries';
import { instName } from '../../lib/apps/model';
import { useHubTime, useNow } from '../../lib/time/hub-time';
import { useOpProgress } from '../op/op-progress-context';
import { FindingCard, WARN_NOTE, type DoctorPanel } from './finding-card';
import { useDoctorFocus } from './doctor-focus';
import { FixOpWatch, FixPanel } from './fix-panel';
import { MutePanel } from './mute-panel';
import { keptFindings, panelOf, useDoctorPanels, type FixPanelState, type PanelState } from './panel-store';
import { ScanButton, ScanProgress, ScanResult, useDoctorScan } from './scan-button';
import { useDismiss } from './use-dismiss';
import { HostCareSection } from './host-care/host-care-section';

const CHIP =
  'inline-flex min-h-[var(--pc-touch)] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';
const OFF = 'border-border bg-surface text-text hover:bg-surface-2';
const ON = 'border-accent bg-accent/15 text-text';
const DOT: Record<string, string> = { problem: 'bg-danger', warning: 'bg-warn', info: 'bg-info' };
const HEAD: Record<string, string> = { problem: 'text-danger-text', warning: 'text-warn-text', info: 'text-info-text' };

/** ?instance=<id> (or none) in the address bar, without a navigation. */
function writeInstanceParam(id: string) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('instance', id);
  else url.searchParams.delete('instance');
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

/** The report narrowed to one app's findings, its counts recounted. */
export function forApp(r: DoctorReport, id: string): DoctorReport {
  const findings = (r.findings || []).filter((f) => (f.instances || []).includes(id));
  const counts: Record<string, number> = {};
  for (const sev of SEVERITIES) counts[sev] = findings.filter((f) => !f.muted && f.severity === sev).length;
  return { ...r, findings, counts, muted: findings.filter((f) => !!f.muted).length };
}

/** "Last disk scan: <date> · read <n> s ago" (or "never"). */
function Status({ report, readAt }: { report: DoctorReport; readAt: number }) {
  const time = useHubTime();
  const now = useNow(1000);
  const last = lastScan(report);
  const read = Math.max(0, Math.round((now - readAt) / 1000));
  return (
    <p data-dr-last="" className="text-sm text-text-muted">
      Last disk scan: {last ? time.dateTime(last) : 'never'} · read {read} s ago
    </p>
  );
}

/** "Apps: <id> ×": the ?instance= filter, removable. */
function AppFilter({ id, name, onClear }: { id: string; name?: string; onClear: () => void }) {
  return (
    <span
      data-dr-app-filter=""
      title={name}
      className="inline-flex min-w-0 max-w-full items-center gap-1 self-start rounded-full border border-accent bg-accent/15 pl-3 text-sm"
    >
      <span className="shrink-0">Apps:</span>{' '}
      <Mono className="truncate font-semibold">{id}</Mono>
      <button
        type="button"
        aria-label="Show every app"
        onClick={onClear}
        className="inline-flex min-h-[var(--pc-touch)] min-w-[var(--pc-touch)] shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        <X className="h-4 w-4" aria-hidden="true" />
      </button>
    </span>
  );
}

function Chips({ report, value, onChange }: { report: DoctorReport; value: SevFilter; onChange: (v: SevFilter) => void }) {
  const showId = React.useId();
  return (
    <div role="group" aria-labelledby={showId} data-dr-chips="" className="flex flex-wrap items-center gap-1.5">
      <span id={showId} className="mr-1 text-xs text-text-muted">
        Show
      </span>
      {chips(report).map((c) => {
        const pressed = value === c.key;
        return (
          <button
            key={c.key}
            type="button"
            data-dr-chip={c.key}
            aria-pressed={pressed}
            onClick={() => onChange(pressed || c.key === 'all' ? 'all' : c.key)}
            className={cn(CHIP, pressed ? ON : OFF)}
          >
            {c.key === 'all' ? (
              <>
                All <span className="text-text-muted">{c.count}</span>
              </>
            ) : (
              <>
                {DOT[c.key] && <span aria-hidden="true" className={cn('h-2 w-2 rounded-full', DOT[c.key])} />}
                {c.label}
              </>
            )}
          </button>
        );
      })}
    </div>
  );
}

/** "Last disk scan <date>. <n> finding is muted." (each part only when it applies). */
function nothingLine(last: string | undefined, nMuted: number, dateTime: (iso: string) => string): string {
  const parts: string[] = [];
  if (last) parts.push(`Last disk scan ${dateTime(last)}.`);
  if (nMuted) parts.push(nMuted === 1 ? '1 finding is muted.' : `${nMuted} findings are muted.`);
  return parts.join(' ');
}

/** Whether the severity filter shows f. */
function filterShows(filter: SevFilter, f: DoctorFinding): boolean {
  if (filter === 'all') return true;
  return f.muted ? filter === 'muted' : filter === f.severity;
}

export function DoctorPage() {
  const q = useDoctorReport();
  const qc = useQueryClient();
  // The sidebar's Doctor badge is this report's count (never the
  // ?instance= one), also when the nav's own read lands after it.
  const navAt = useNavCounts().dataUpdatedAt;
  React.useEffect(() => {
    if (q.data) syncDoctorBadge(qc, q.data);
  }, [qc, q.data, navAt]);
  const folderNames = useFolderNames();
  const instances = useInstances();
  const time = useHubTime();
  const param = useQueryParam('instance');
  const [app, setApp] = React.useState(param ?? '');
  const [filter, setFilter] = React.useState<SevFilter>('all');
  const [mutedOpen, setMutedOpen] = React.useState(false);
  const panels = useDoctorPanels();
  const [note, setNote] = React.useState<React.ReactNode>(null);
  const scan = useDoctorScan();
  const dismiss = useDismiss();
  const unmute = useUnmute();
  const progress = useOpProgress();
  /** A refused Unmute, by fp. */
  const [unmuteErrors, setUnmuteErrors] = React.useState<Record<string, string>>({});
  /** The fps whose Unmute DELETE runs (the ref: a second click in the same tick). */
  const [unmuting, setUnmuting] = React.useState<Record<string, boolean>>({});
  const unmutingRef = React.useRef(new Set<string>());

  const appNames = React.useMemo(
    () => Object.fromEntries((instances.data || []).map((i) => [i.id, instName(i)])),
    [instances.data]
  );
  const clearApp = React.useCallback(() => {
    writeInstanceParam('');
    setApp('');
  }, []);
  const act = React.useMemo(() => {
    const byFp = (fp: string) => (q.data?.findings || []).find((x) => x.fp === fp);
    return {
      openPanel: (p: DoctorPanel) => {
        const f = byFp(p.fp);
        if (f) panels.open(p, f);
      },
      gone: (text: string) => setNote(<div className={WARN_NOTE}>{text}</div>),
      reveal: (fp: string) => {
        const f = byFp(fp);
        if (!f) return false;
        let changed = false;
        if (app && !(f.instances || []).includes(app)) {
          clearApp();
          changed = true;
        }
        if (!filterShows(filter, f)) {
          setFilter('all');
          changed = true;
        }
        return changed;
      },
    };
  }, [q.data, panels, app, filter, clearApp]);
  useDoctorFocus(q.data, act);

  // Every other panel whose finding left the report goes with it.
  React.useEffect(() => {
    if (q.data) panels.prune(new Set((q.data.findings || []).map((f) => f.fp)));
  }, [q.data, panels]);

  // A fix applying or with an op keeps its card once the report drops the finding (Review Focus 1).
  const kept = q.data ? keptFindings(panels.all, q.data.findings || []) : [];
  const keptFps = new Set(kept.map((f) => f.fp));
  const withKept = q.data && kept.length ? { ...q.data, findings: [...(q.data.findings || []), ...kept] } : q.data;
  const report = withKept && app ? { ...forApp(withKept, app), counts: forApp(q.data!, app).counts } : withKept;

  const choose = (v: SevFilter) => {
    setFilter(v);
    if (v === 'muted') setMutedOpen(true);
  };

  const startScan = () => {
    setNote(null);
    scan.start();
  };

  // One DELETE per fp at a time: a second would 404 and audit a failed doctor.unmute.
  const onUnmute = (f: DoctorFinding) => {
    if (unmutingRef.current.has(f.fp)) return;
    unmutingRef.current.add(f.fp);
    setUnmuting((u) => ({ ...u, [f.fp]: true }));
    setUnmuteErrors(({ [f.fp]: _, ...rest }) => rest);
    unmute.mutate(f.fp, {
      onError: (err) => setUnmuteErrors((e) => ({ ...e, [f.fp]: (err as Error).message || 'Failed' })),
      onSettled: () => {
        unmutingRef.current.delete(f.fp);
        setUnmuting(({ [f.fp]: _, ...rest }) => rest);
      },
    });
  };

  const panelBody = (f: DoctorFinding, s: PanelState | undefined) => {
    if (s?.kind === 'mute') return <MutePanel fp={f.fp} token={f.token || ''} onClose={() => panels.close(f.fp)} />;
    if (s?.kind !== 'fix') return null;
    const spec = (f.fixes || []).find((x) => x.kind === s.fix) ?? (s.finding.fixes || []).find((x) => x.kind === s.fix);
    if (!spec) return null;
    return <FixPanel fp={f.fp} fix={spec} finding={f} state={s} panels={panels} gone={keptFps.has(f.fp)} />;
  };

  const card = (f: DoctorFinding) => {
    const s = panels.all.get(f.fp);
    return (
      <FindingCard
        key={f.fp}
        f={f}
        folderNames={folderNames}
        appNames={appNames}
        panel={panelOf(f.fp, s)}
        onPanel={(p) => (p ? panels.open(p, f) : panels.close(f.fp))}
        onUnmute={onUnmute}
        onDismiss={(_, d) => void dismiss(d, appNames[d.instance] || d.instance)}
        error={unmuteErrors[f.fp]}
        unmuting={!!unmuting[f.fp]}
        gone={keptFps.has(f.fp)}
        onShowOp={(instance, opId) => progress.open(instance, opId)}
      >
        {panelBody(f, s)}
      </FindingCard>
    );
  };

  const watched = [...panels.all].filter(
    (e): e is [string, FixPanelState] => e[1].kind === 'fix' && e[1].busy && !!e[1].op
  );

  return (
    <section className="space-y-6 p-4 md:p-6">
      {watched.map(([fp, s]) => (
        <FixOpWatch key={`${fp}\n${s.op!.opId}`} fp={fp} state={s} panels={panels} />
      ))}
      <header className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
        <div className="space-y-1">
          <h1 className="text-xl font-semibold">Doctor</h1>
          {scan.busy ? <ScanProgress scan={scan} /> : q.data && <Status report={q.data} readAt={q.dataUpdatedAt} />}
          {q.data && <OpsRunning n={q.data.ops_running} />}
        </div>
        <ScanButton scan={{ ...scan, start: startScan }} className="self-start" />
      </header>
      <p className="max-w-3xl text-sm text-text-muted">
        What the Hub finds wrong or risky in the apps&apos; folders, ports and settings. The doctor never changes
        anything by itself: every fix is previewed first, and applied only when you click Apply.
      </p>
      <div data-dr-scan-result="" aria-live="polite" className="space-y-2 empty:hidden">
        <ScanResult scan={scan} />
        {note}
      </div>
      {q.isPending && <Skeleton className="h-32" />}
      {q.isError && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-lg border border-danger/40 bg-danger/10 px-3 py-2 text-sm"
        >
          <span>Can&apos;t be read: {(q.error.message || 'Failed').replace(/\.+$/, '')}.</span>
          <Button type="button" variant="outline" size="sm" onClick={() => void q.refetch()}>
            Try again
          </Button>
        </div>
      )}
      {report && (
        <Body
          report={report}
          filter={filter}
          onFilter={choose}
          app={app}
          appName={appNames[app]}
          onClearApp={clearApp}
          mutedOpen={mutedOpen}
          onMutedOpen={setMutedOpen}
          card={card}
          nothing={nothingLine(lastScan(report), report.muted || 0, time.dateTime)}
        />
      )}
      <HostCareSection />
    </section>
  );
}

/** "N operations running", linking to them on the Live page (none: nothing). */
function OpsRunning({ n }: { n: number | undefined }) {
  const line = opsRunningLine(n);
  if (!line) return null;
  return (
    <p data-dr-ops-running="" className="text-sm">
      <Link
        href="/live/"
        className="text-accent underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
      >
        {line}
      </Link>
    </p>
  );
}

function Body({
  report,
  filter,
  onFilter,
  app,
  appName,
  onClearApp,
  mutedOpen,
  onMutedOpen,
  card,
  nothing,
}: {
  report: DoctorReport;
  filter: SevFilter;
  onFilter: (v: SevFilter) => void;
  app: string;
  appName?: string;
  onClearApp: () => void;
  mutedOpen: boolean;
  onMutedOpen: (open: boolean) => void;
  card: (f: DoctorFinding) => React.ReactNode;
  nothing: string;
}) {
  const shown = groups(report, filter);
  const folded = muted(report);
  const live = (report.findings || []).some((f) => !f.muted);
  return (
    <>
      {report.dns_unavailable && (
        <div data-dr-dns-unavailable="" className={WARN_NOTE}>
          DNS checks didn&apos;t run: the domains service couldn&apos;t be read (or a lookup failed)
        </div>
      )}
      {report.mail_unavailable && (
        <div data-dr-mail-unavailable="" className={WARN_NOTE}>
          Mail checks didn&apos;t run: mailctl couldn&apos;t be read
        </div>
      )}
      <div className="flex flex-col gap-3">
        {app && <AppFilter id={app} name={appName} onClear={onClearApp} />}
        <Chips report={report} value={filter} onChange={onFilter} />
        {filter !== 'all' && filter !== 'muted' && shown.length === 0 && (
          <p data-dr-none="" className="text-sm text-text-muted">
            No {SEV_TITLE[filter].toLowerCase()} to show.
          </p>
        )}
      </div>
      {!live && filter === 'all' && (
        <div data-dr-empty="" className="rounded-lg border border-border bg-surface p-8 text-center">
          <h2 className="text-lg font-semibold">The doctor found nothing</h2>
          {nothing && <p className="mt-2 text-sm text-text-muted">{nothing}</p>}
        </div>
      )}
      {shown.map((g) => (
        <section key={g.sev} data-dr-sev={g.sev} className="space-y-3">
          <h2 className={cn('text-base font-semibold', HEAD[g.sev])}>
            {g.title} ({g.findings.length})
          </h2>
          {g.findings.map(card)}
        </section>
      ))}
      {folded.length > 0 && (filter === 'all' || filter === 'muted') && (
        <details
          data-dr-sev="muted"
          open={mutedOpen}
          onToggle={(e) => onMutedOpen(e.currentTarget.open)}
          className="space-y-3"
        >
          <summary className="flex min-h-[var(--pc-touch)] cursor-pointer items-center text-base font-semibold">
            Muted ({folded.length})
          </summary>
          <div className="space-y-3 pt-3">{folded.map(card)}</div>
        </details>
      )}
    </>
  );
}
