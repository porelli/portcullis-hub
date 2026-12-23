'use client';

/**
 * <LogsTab id> (the pane is data-ipane="logs"): first the last operation
 * record when it failed (its error, its hint, its Output), then the
 * pickers (service, line count, Refresh) and the container logs (GET
 * /api/templates/logs/{id}?service=&lines=, contract §11.9) as structured
 * rows: service, the local HH:MM:SS, a word chip for error and warn, the
 * line. Read on open and on Refresh (or a picker change), never polled
 * (the old loadLogs). Lines are text, never markup: ANSI escapes are
 * stripped and secrets redacted on the server.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type LogLine, type LogsView, type OpRecord } from '@portcullis/api';
import { Button, Mono, cn } from '@portcullis/ui';
import { shortDate } from '../../lib/instance/format';
import { useLastOp } from '../../lib/instance/queries';
import { opPhase } from '../op/op-words';
import { useOpProgress } from '../op/op-progress-context';
import { StatusBadge } from '../apps/status-badge';

const LINE_COUNTS = ['100', '200', '500'] as const;
const DEFAULT_LINES = '200';

/** GET /api/templates/logs/{id}: read when shown and on Refresh only (no polling, no refetch on focus). */
function useLogs(id: string, service: string, lines: string) {
  return useQuery({
    queryKey: ['logs', id, service, lines],
    queryFn: async () =>
      unwrap<LogsView>(
        await api.GET('/api/templates/logs/{id}', {
          params: { path: { id }, query: { lines: Number(lines), ...(service ? { service } : {}) } },
        })
      ),
    placeholderData: (prev) => prev,
    staleTime: 0,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
}

const pad = (n: number) => String(n).padStart(2, '0');

/** HH:MM:SS of an RFC 3339 timestamp in the browser's local clock; "" for "" or an unreadable one. */
export function clockTime(ts: string): string {
  if (!ts) return '';
  // Date reads milliseconds only: drop the engine's extra fraction digits.
  const d = new Date(ts.replace(/(\.\d{3})\d+/, '$1'));
  if (Number.isNaN(d.getTime())) return '';
  return pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
}

/** Output's line count (a trailing newline ends the last line, it adds none). */
function lineCount(s: string): number {
  return s.replace(/\n$/, '').split('\n').length;
}

/** The last operation, shown only when it failed (not ok, running, stopping or stopped). */
function FailedOp({ id, r }: { id: string; r: OpRecord }) {
  const progress = useOpProgress();
  return (
    <div data-log-lastop="" className="rounded border border-l-4 border-border border-l-danger bg-surface px-3 py-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <b>Last operation: {r.op}</b>
        <StatusBadge status={{ text: 'failed', tone: 'danger', dot: 'none' }} />
        {r.rolled_back && <StatusBadge status={{ text: 'rolled back', tone: 'info', dot: 'none' }} />}
        <Mono className="text-xs text-text-muted">{shortDate(r.at)}</Mono>
        {(r.steps || []).length > 0 && (
          <button
            type="button"
            data-op-show={id}
            onClick={() => progress.open(id, r.op_id)}
            className="ml-auto inline-flex items-center text-accent underline underline-offset-2"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            show steps
          </button>
        )}
      </div>
      {r.rolled_back && (
        <p className="mt-1 text-text-muted">rolled back (compose down: containers and network removed, volumes kept)</p>
      )}
      {r.error && <p className="mt-1 text-danger-text">{r.error}</p>}
      {/* hint_action (Plan 3d) adds Open Settings; until then the hint is plain text. */}
      {r.hint && <p className="mt-2 rounded border border-info/50 bg-surface-2 px-3 py-2">{r.hint}</p>}
      {r.output && (
        <details className="mt-2">
          <summary
            className="flex cursor-pointer select-none items-center text-text-muted"
            style={{ minHeight: 'var(--pc-touch)' }}
          >
            Output ({lineCount(r.output)} lines)
          </summary>
          <pre className="mt-1 max-h-64 max-w-full overflow-auto whitespace-pre-wrap break-words rounded border border-neutral-700 bg-neutral-950 p-2 font-mono text-xs text-neutral-300">
            {r.output}
          </pre>
        </details>
      )}
    </div>
  );
}

const LEVEL_CHIP: Partial<Record<LogLine['level'], string>> = {
  error: 'text-red-400 ring-red-400/70',
  warn: 'text-amber-400 ring-amber-400/70',
};
const LEVEL_LINE: Partial<Record<LogLine['level'], string>> = {
  error: 'text-red-300',
  warn: 'text-amber-200',
};

function Row({ l, width }: { l: LogLine; width: number }) {
  const chip = LEVEL_CHIP[l.level];
  return (
    <span data-log-row="" className="block whitespace-pre-wrap break-words md:whitespace-pre">
      <span data-log-service-name="" className="text-teal-300">
        {l.service.padEnd(width)}
      </span>{' '}
      <span data-log-time="" className="text-neutral-400">
        {clockTime(l.ts) || ' '.repeat(8)}
      </span>{' '}
      {chip && (
        <>
          <span data-log-level={l.level} className={cn('rounded px-1 ring-1 ring-inset', chip)}>
            {l.level}
          </span>{' '}
        </>
      )}
      <span className={LEVEL_LINE[l.level]}>{l.line}</span>
    </span>
  );
}

const SELECT = 'h-10 min-w-0 rounded border border-border bg-surface px-2 text-sm';

export function LogsTab({ id }: { id: string }) {
  const [service, setService] = React.useState('');
  const [lines, setLines] = React.useState<string>(DEFAULT_LINES);
  const { data: last } = useLastOp(id);
  const logs = useLogs(id, service, lines);
  const viewer = React.useRef<HTMLPreElement>(null);

  const services = [...(logs.data?.services ?? [])];
  if (service && !services.includes(service)) services.push(service);
  const rows = logs.data?.lines;
  const width = Math.max(0, ...(rows ?? []).map((l) => l.service.length));

  // The newest lines are at the bottom (the old UI's scrollTop = scrollHeight).
  React.useEffect(() => {
    const v = viewer.current;
    if (v && rows) v.scrollTop = v.scrollHeight;
  }, [rows]);

  const failed = last && !last.ok && !['running', 'stopping', 'stopped', 'ok'].includes(opPhase(last));

  return (
    <div className="min-w-0 space-y-3">
      {failed && <FailedOp id={id} r={last} />}
      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor="log-service" className="text-sm text-text-muted">
          Show
        </label>
        <select
          id="log-service"
          data-log-service=""
          data-log-service-pick=""
          className={cn(SELECT, 'flex-1 md:max-w-xs')}
          style={{ minHeight: 'var(--pc-touch)' }}
          value={service}
          onChange={(e) => setService(e.target.value)}
        >
          <option value="">All containers</option>
          {services.map((s) => (
            <option key={s} value={s}>
              {s}
            </option>
          ))}
        </select>
        <select
          data-log-lines-pick=""
          aria-label="Lines"
          className={SELECT}
          style={{ minHeight: 'var(--pc-touch)' }}
          value={lines}
          onChange={(e) => setLines(e.target.value)}
        >
          {LINE_COUNTS.map((n) => (
            <option key={n} value={n}>
              {n} lines
            </option>
          ))}
        </select>
        <Button
          type="button"
          variant="outline"
          size="sm"
          data-log-reload=""
          style={{ minHeight: 'var(--pc-touch)' }}
          disabled={logs.isFetching}
          onClick={() => void logs.refetch()}
        >
          Refresh
        </Button>
      </div>
      {logs.error && !logs.isFetching ? (
        <div role="alert" className="text-sm text-danger-text">
          Failed to load container logs: {logs.error.message}
        </div>
      ) : (
        <pre
          ref={viewer}
          role="log"
          aria-live="off"
          aria-label="Container logs"
          tabIndex={0}
          data-log-lines=""
          className="container-logs max-h-[70vh] max-w-full overflow-auto rounded border border-neutral-700 bg-neutral-950 p-3 font-mono text-xs leading-relaxed text-neutral-200"
        >
          {!rows ? 'Loading logs…' : rows.length === 0 ? 'No log lines.' : rows.map((l, i) => <Row key={i} l={l} width={width} />)}
        </pre>
      )}
    </div>
  );
}
