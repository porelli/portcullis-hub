'use client';

/**
 * <UsageTab id>: an instance's CPU, memory and disk (the old
 * PortcullisUsage.renderInstance, instance-tabs.html's Usage frames): the
 * three cards, the containers (Container, CPU, Memory) and the storage
 * items (Kind, What, Size). Read every 15 s, only while the tab is shown
 * (the page mounts the active tab only; usePoll pauses while hidden).
 * Every figure's reason is in words: "not measured (…)", "shared, not in
 * total", and a figure older than 48 h is dimmed with its age. On the
 * phone the rows stack.
 * Plan 5 Task 9 adds: "Last hour" section with sparklines.
 */
import * as React from 'react';
import { Mono, Skeleton, Table, TableBody, TableCell, TableHead, TableHeader, TableRow, cn, useMediaQuery } from '@portcullis/ui';
import {
  containerRows,
  statusText,
  storageRows,
  usageCards,
  type ContainerRow,
  type StorageRow,
  type UsageCard,
} from '../../lib/usage/instance';
import { useInstanceUsage, useUsageOverview } from '../../lib/usage/queries';
import { Sparkline } from '../usage/sparkline';

/**
 * A dimmed figure: the muted text colour, never an opacity (60 % opacity
 * took the muted words under it below AA contrast, in both themes).
 */
const DIM = 'text-text-muted';
const SECTION = 'min-w-0 space-y-2 rounded-lg border border-border bg-surface p-4';

function Card({ c }: { c: UsageCard }) {
  return (
    <div
      data-usage-card={c.key}
      data-usage-stale={c.stale ? '' : undefined}
      className={cn('min-w-0 rounded-lg border border-border bg-surface p-4', c.stale && DIM)}
    >
      <div className="text-sm text-text-muted">{c.title}</div>
      <div className="text-2xl font-semibold">{c.value}</div>
      {c.detail && <div className="text-sm text-text-muted">{c.detail}</div>}
    </div>
  );
}

function What({ r }: { r: StorageRow }) {
  return r.mono ? <Mono className="break-all text-xs">{r.what}</Mono> : <span>{r.what}</span>;
}

function Containers({ rows, wide, headingId }: { rows: ContainerRow[]; wide: boolean; headingId: string }) {
  if (!rows.length) return <p className="text-sm text-text-muted">No containers.</p>;
  const nameCell = (r: ContainerRow) => (
    <>
      <Mono className="text-xs">{r.name}</Mono>
      {r.state && <span className="text-text-muted"> {r.state}</span>}
      {r.notes.map((n) => (
        <span key={n} className="text-warn-text">
          {' '}
          · {n}
        </span>
      ))}
    </>
  );
  if (!wide) {
    return (
      <ul className="divide-y divide-border">
        {rows.map((r) => (
          <li key={r.key} data-usage-ctr="" className={cn('py-2 text-sm', r.dim && DIM)}>
            <div className="min-w-0 break-words">{nameCell(r)}</div>
            <div className="text-text-muted">
              CPU {r.cpu} · Memory {r.memory}
            </div>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table aria-labelledby={headingId}>
      <TableHeader>
        <TableRow>
          <TableHead>Container</TableHead>
          <TableHead>CPU</TableHead>
          <TableHead>Memory</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r) => (
          <TableRow key={r.key} data-usage-ctr="" className={cn(r.dim && DIM)}>
            <TableCell>{nameCell(r)}</TableCell>
            <TableCell>{r.cpu}</TableCell>
            <TableCell>{r.memory}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Storage({ rows, wide, headingId }: { rows: StorageRow[]; wide: boolean; headingId: string }) {
  if (!wide) {
    return (
      <ul className="divide-y divide-border">
        {rows.map((r, i) => (
          <li key={i} data-usage-store="" data-usage-age={r.age} className={cn('py-2 text-sm', r.dim && DIM)}>
            <div className="flex items-baseline justify-between gap-2">
              <span className="min-w-0 break-words">
                <What r={r} />
              </span>
              {r.size && <span className="shrink-0">{r.size}</span>}
            </div>
            <div className="text-text-muted">{[r.kind, r.note].filter(Boolean).join(' · ')}</div>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table aria-labelledby={headingId}>
      <TableHeader>
        <TableRow>
          <TableHead>Kind</TableHead>
          <TableHead>What</TableHead>
          <TableHead>Size</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((r, i) => (
          <TableRow key={i} data-usage-store="" data-usage-age={r.age} className={cn(r.dim && DIM)}>
            <TableCell>{r.kind}</TableCell>
            <TableCell>
              <What r={r} />
            </TableCell>
            <TableCell>
              {r.size}
              {r.size && r.note ? ' ' : ''}
              {r.note && <span className="text-text-muted">{r.note}</span>}
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export function UsageTab({ id }: { id: string }) {
  const usage = useInstanceUsage(id);
  const overview = useUsageOverview();
  const wide = useMediaQuery('(min-width: 768px)');
  const ctrId = React.useId();
  const histId = React.useId();
  const stId = React.useId();

  const g = usage.data;
  if (!g) {
    if (usage.error) {
      return (
        <p role="alert" className="text-sm text-danger-text">
          {"Usage can't be read: " + (usage.error.message || 'failed')}
        </p>
      );
    }
    return <Skeleton className="h-32" />;
  }
  const now = new Date();
  const host = overview.data && overview.data.hosts ? overview.data.hosts[g.server || 'primary'] : undefined;
  const status = statusText(g);
  const rows = storageRows(g, now);
  const hist = g.history;

  return (
    <div className="space-y-4" data-usage-instance={id}>
      {usage.error && (
        <p role="alert" className="text-sm text-danger-text">
          {"Usage can't be read: " + (usage.error.message || 'failed') + ' (showing the last figures)'}
        </p>
      )}
      {status && <p className="text-sm text-text-muted">{status}</p>}
      <div className="grid gap-3 md:grid-cols-3">
        {usageCards(g, host, now).map((c) => (
          <Card key={c.key} c={c} />
        ))}
      </div>
      <section className={SECTION} aria-labelledby={ctrId}>
        <h2 id={ctrId} className="text-base font-semibold">
          Containers
        </h2>
        <Containers rows={containerRows(g, host)} wide={wide} headingId={ctrId} />
      </section>
      {hist && Object.keys(hist.mem_bytes || {}).length > 0 && (
        <section className={SECTION} aria-labelledby={histId} data-usage-history="">
          <h2 id={histId} className="text-base font-semibold">
            Last hour
          </h2>
          <Table aria-labelledby={histId}>
            <TableHeader>
              <TableRow>
                <TableHead>Container</TableHead>
                <TableHead>CPU</TableHead>
                <TableHead>Memory</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {Object.keys(hist.mem_bytes)
                .sort()
                .map((k) => (
                  <TableRow key={k}>
                    <TableCell>
                      <Mono className="text-xs">{k}</Mono>
                    </TableCell>
                    <TableCell>
                      <Sparkline values={hist.cpu_cores[k] || []} t={hist.t} w={160} h={28} />
                    </TableCell>
                    <TableCell>
                      <Sparkline values={hist.mem_bytes[k] || []} t={hist.t} w={160} h={28} />
                    </TableCell>
                  </TableRow>
                ))}
            </TableBody>
          </Table>
        </section>
      )}
      <section className={SECTION} aria-labelledby={stId}>
        <h2 id={stId} className="text-base font-semibold">
          Storage
        </h2>
        <p className="text-sm text-text-muted">Figures older than 48 h are dimmed. Refreshes every 15 s while shown.</p>
        {g.storage ? (
          rows.length ? (
            <Storage rows={rows} wide={wide} headingId={stId} />
          ) : (
            <p className="text-sm text-text-muted">No storage measured yet.</p>
          )
        ) : (
          <p className="text-sm text-text-muted">Not measured yet.</p>
        )}
      </section>
    </div>
  );
}
