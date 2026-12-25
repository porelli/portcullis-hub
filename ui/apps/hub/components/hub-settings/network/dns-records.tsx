'use client';

/**
 * <DNSRecords name items main compact? onWritten> (was web/dns.js itemRow
 * and its Fix click; Network mockup, the DNS plan's table and the phone's
 * record cards).
 *
 * A table of Set, Name, Type, Wanted, Live, Status and the action; each
 * row is data-dns-item="<set>:<name>:<type>". Every value is a text node
 * in <code> that wraps; "—" when none. The status is a badge with the
 * item's own status word, coloured by its severity (an unknown one is
 * neutral), with its steps as a list under it.
 *
 * The action: Fix (data-dns-fix="<set>") only where the server says
 * item.can_fix, never inferred from status or fix; on the main plan never
 * a Fix, only the server command as text (mainFix). Fix POSTs {sets:
 * [set]} to /api/domains/{name}/dns/apply, is busy while it runs (a second
 * click sends nothing), toasts and asks the plan to be read again with
 * refresh (onWritten); a refusal shows under its row. Every write ends
 * with invalidateNetwork. A blocked write (impersonation) is <Button
 * write>'s.
 *
 * compact (phone): the record cards ("wanted / live" pairs, Fix full
 * width).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, Wrench } from 'lucide-react';
import { api, unwrap, type DNSPlanItem } from '@portcullis/api';
import {
  Badge,
  Button,
  Mono,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  cn,
  toast,
} from '@portcullis/ui';
import { mainCommand, mainFix, severityVariant } from '../../../lib/hub-settings/network/model';
import { invalidateNetwork, invalidateNetworkButPlans } from '../../../lib/hub-settings/network/queries';
import { refusalOf } from '../../../lib/hub-settings/refusal';

/** DNSApplyBody's sets. The item's set is sent as the server named it: can_fix is the server's, and it judges the body. */
type ApplySet = 'address' | 'caa' | 'nomail';

export const WRAP = '[overflow-wrap:anywhere]';

const list = <T,>(v: T[] | null | undefined): T[] => (Array.isArray(v) ? v : []);

export const itemKey = (it: Pick<DNSPlanItem, 'set' | 'name' | 'type'>) => `${it.set}:${it.name}:${it.type}`;

/** A record's values, each in <code>, wrapping; "—" when none. */
export function Values({ values }: { values: string[] | null | undefined }) {
  const v = list(values);
  if (!v.length) return <span className="text-text-muted">—</span>;
  return (
    <span className="flex min-w-0 flex-col gap-0.5">
      {v.map((x, i) => (
        <code key={i} className={cn('font-mono text-xs', WRAP)}>
          {String(x)}
        </code>
      ))}
    </span>
  );
}

/** "On the server: <code>command</code>": the main plan's fix, as text. */
export function ServerCommand({ set }: { set: string }) {
  return (
    <span className="text-xs text-text-muted">
      On the server: <code className={cn('font-mono', WRAP)}>{mainCommand(set)}</code>
    </span>
  );
}

function Status({ item }: { item: DNSPlanItem }) {
  const steps = list(item.steps);
  return (
    <div className="min-w-0">
      <Badge variant={severityVariant(item.severity)}>{item.status ?? '—'}</Badge>
      {steps.length ? (
        <ul className={cn('mt-1 list-disc pl-4 text-xs text-text-muted', WRAP)}>
          {steps.map((s, i) => (
            <li key={i}>{String(s)}</li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

function Refusal({ text }: { text: string }) {
  return (
    <p role="alert" className={cn('flex items-start gap-1 text-xs text-danger-text', WRAP)}>
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0">{text}</span>
    </p>
  );
}

export interface DNSRecordsProps {
  /** The plan's domain (an added one: Fix's route). */
  name: string;
  items: DNSPlanItem[] | null | undefined;
  /** The main domain's plan: the server command, never Fix. */
  main: boolean;
  compact?: boolean;
  /** After a Fix was accepted: read the plan again with refresh. */
  onWritten: () => void;
  /** The plan shown is the one read before (a refresh is loading): no Fix until it answers. */
  stale?: boolean;
}

/** A write control's props while the plan is being read again (shared with the DNSSEC block). */
export const waitProps = (waiting: boolean) => (waiting ? { disabled: true, 'aria-busy': true as const } : {});

export function DNSRecords({ name, items, main, compact, onWritten, stale = false }: DNSRecordsProps) {
  const qc = useQueryClient();
  const rows = list(items);
  const busyRef = React.useRef(new Set<string>());
  const [busy, setBusy] = React.useState<ReadonlySet<string>>(new Set());
  const [refused, setRefused] = React.useState<Record<string, string>>({});

  const fix = async (item: DNSPlanItem) => {
    const set = item.set;
    if (main || stale || !item.can_fix || busyRef.current.has(set)) return;
    busyRef.current.add(set);
    setBusy(new Set(busyRef.current));
    const key = itemKey(item);
    setRefused((r) => {
      const next = { ...r };
      delete next[key];
      return next;
    });
    try {
      await unwrap(await api.POST('/api/domains/{name}/dns/apply', { params: { path: { name } }, body: { sets: [set as ApplySet] } }));
      toast.success(`Writing the ${set} records of ${name}.`);
      // The refresh bump reads this plan again: the rest is invalidated.
      onWritten();
      void invalidateNetworkButPlans(qc);
    } catch (err) {
      setRefused((r) => ({ ...r, [key]: refusalOf(err).text }));
      void invalidateNetwork(qc);
    } finally {
      busyRef.current.delete(set);
      setBusy(new Set(busyRef.current));
    }
  };

  const action = (item: DNSPlanItem, wide: boolean) => {
    if (main) return mainFix(item) ? <ServerCommand set={item.set} /> : null;
    if (!item.can_fix) return null;
    return (
      <Button
        write
        type="button"
        variant="outline"
        size="sm"
        data-dns-fix={item.set}
        aria-label={`Fix the ${item.set} records`}
        {...waitProps(stale || busy.has(item.set))}
        className={wide ? 'w-full' : undefined}
        onClick={() => void fix(item)}
      >
        <Wrench className="h-4 w-4" aria-hidden="true" />
        Fix
      </Button>
    );
  };

  if (!rows.length) return <p className="text-sm text-text-muted">No records in the plan.</p>;

  if (compact) {
    return (
      <div className="flex flex-col gap-2">
        {rows.map((it, i) => {
          const key = itemKey(it);
          const act = action(it, true);
          return (
            <div key={`${key}#${i}`} data-dns-item={key} className="min-w-0 rounded border border-border p-3 text-sm">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Mono className={cn('min-w-0 flex-1 text-xs', WRAP)}>{it.name ?? '—'}</Mono>
                <span className="font-mono text-xs">{it.type ?? '—'}</span>
                <Badge variant={severityVariant(it.severity)}>{it.status ?? '—'}</Badge>
              </div>
              <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1">
                <dt className="text-xs text-text-muted">wanted</dt>
                <dd className="min-w-0">
                  <Values values={it.want} />
                </dd>
                <dt className="text-xs text-text-muted">live</dt>
                <dd className="min-w-0">
                  <Values values={it.live} />
                </dd>
              </dl>
              {list(it.steps).length ? (
                <ul className={cn('mt-1 list-disc pl-4 text-xs text-text-muted', WRAP)}>
                  {list(it.steps).map((s, j) => (
                    <li key={j}>{String(s)}</li>
                  ))}
                </ul>
              ) : null}
              {act ? <div className="mt-2">{act}</div> : null}
              {refused[key] ? (
                <div className="mt-1">
                  <Refusal text={refused[key]!} />
                </div>
              ) : null}
            </div>
          );
        })}
      </div>
    );
  }

  return (
    <Table className="table-fixed">
      <TableHeader>
        <TableRow>
          <TableHead className="w-[12%]">Set</TableHead>
          <TableHead className="w-[18%]">Name</TableHead>
          <TableHead className="w-[8%]">Type</TableHead>
          <TableHead>Wanted</TableHead>
          <TableHead>Live</TableHead>
          <TableHead className="w-[14%]">Status</TableHead>
          <TableHead className="w-[14%]">
            <span className="sr-only">Action</span>
          </TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {rows.map((it, i) => {
          const key = itemKey(it);
          return (
            <React.Fragment key={`${key}#${i}`}>
              <TableRow data-dns-item={key} className="align-top">
                <TableCell className={cn('text-xs', WRAP)}>{it.set ?? '—'}</TableCell>
                <TableCell>
                  <Mono className={cn('text-xs', WRAP)}>{it.name ?? '—'}</Mono>
                </TableCell>
                <TableCell className="font-mono text-xs">{it.type ?? '—'}</TableCell>
                <TableCell>
                  <Values values={it.want} />
                </TableCell>
                <TableCell>
                  <Values values={it.live} />
                </TableCell>
                <TableCell>
                  <Status item={it} />
                </TableCell>
                <TableCell>{action(it, false)}</TableCell>
              </TableRow>
              {refused[key] ? (
                <TableRow>
                  <TableCell colSpan={7}>
                    <Refusal text={refused[key]!} />
                  </TableCell>
                </TableRow>
              ) : null}
            </React.Fragment>
          );
        })}
      </TableBody>
    </Table>
  );
}
