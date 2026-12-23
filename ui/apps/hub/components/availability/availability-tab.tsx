'use client';

/**
 * <AvailabilityTab inst>: an instance's availability on Kubernetes (the old
 * web/availability.js renderTab; instance-tabs.html's Availability frames):
 * the priority, where it runs (Runs on), Save, and "If one node fails
 * (N−1)". The registry shows the tab only on Kubernetes.
 *
 * A raise the N−1 check refuses (409 {error, n_minus_1}) puts the form back
 * to the saved choice, says "Not changed: still <P>." and asks inline
 * (data-avail-confirm): the server's sentence, the rows that don't fit,
 * Cancel (focused) and the red Raise anyway, which resends exactly the
 * refused body with confirm_n_minus_1 — never the form as edited since.
 * Any other refusal is an inline alert (data-avail-error).
 *
 * When the N−1 check can't say anything (a single node, no result, every
 * node unknown) data-avail-n1-error says why; Save still works, and no row
 * says "fits" unless the check said green. A read that fails (the cluster
 * unreachable) shows the error in words with Retry.
 */
import * as React from 'react';
import type { AvailabilityBody, AvailabilityRefusal, AvailabilityView, InstanceView, NMinus1Result } from '@portcullis/api';
import { Badge, Button, Mono, Skeleton, type BadgeProps } from '@portcullis/ui';
import { useQueryClient } from '@tanstack/react-query';
import {
  CLASSES,
  MODES,
  PRIORITIES,
  RAISE_NOTE,
  RESTART_NOTE,
  SMALL_NOTE,
  availBody,
  formOf,
  n1Problem,
  n1Rows,
  nodeOff,
  notChanged,
  sitesOf,
  type AvailForm,
  type Mode,
  type N1Level,
  type PreferKind,
  type Priority,
} from '../../lib/availability/model';
import { availabilityKey, putAvailability, useAvailability } from '../../lib/availability/queries';

const CHOICE = 'flex items-center gap-2 py-1';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;
const SELECT = 'rounded border border-border bg-surface px-2';

const BADGE: Record<N1Level, BadgeProps['variant']> = {
  fits: 'success',
  tight: 'warn',
  doesnt_fit: 'danger',
  unknown: 'outline',
};

/** The N−1 rows (the old n1Html), each with its level word. */
function N1List({ results, hook = true }: { results: readonly NMinus1Result[]; hook?: boolean }) {
  const rows = n1Rows(results);
  return (
    <ul className="space-y-2 text-sm" data-avail-n1={hook ? '' : undefined}>
      {rows.map((r) => (
        <li key={r.node} data-n1-level={r.level} className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <Badge variant={BADGE[r.level]}>{r.words}</Badge>
          <span className="min-w-0 break-words">
            If <Mono>{r.node}</Mono> fails:{' '}
            {r.who.length
              ? r.who.map((p, i) => (
                  <React.Fragment key={p + i}>
                    {i > 0 && ', '}
                    <Mono>{p}</Mono>
                  </React.Fragment>
                ))
              : r.level === 'fits'
                ? 'everything keeps running'
                : r.level === 'unknown'
                  ? 'not known'
                  : 'not enough room'}
          </span>
        </li>
      ))}
    </ul>
  );
}

function RefusalBox({
  refusal,
  onCancel,
  onRaise,
  busy,
}: {
  refusal: AvailabilityRefusal;
  onCancel: () => void;
  onRaise: () => void;
  busy: boolean;
}) {
  const cancel = React.useRef<HTMLButtonElement>(null);
  React.useEffect(() => cancel.current?.focus(), [refusal]);
  const bad = refusal.n_minus_1.filter((r) => r.level !== 'green');
  return (
    <div data-avail-confirm="" className="mt-3 space-y-2 rounded border border-danger px-3 py-2">
      <p role="alert" data-avail-n1-error="" className="break-words text-sm text-danger-text">
        {refusal.error}
      </p>
      {bad.length > 0 && <N1List results={bad} hook={false} />}
      <div className="flex flex-wrap items-center gap-2">
        <Button ref={cancel} type="button" variant="outline" size="sm" data-avail-act="cancel" onClick={onCancel} style={TOUCH}>
          Cancel
        </Button>
        <Button write type="button" variant="danger" size="sm" data-avail-act="confirm" disabled={busy} onClick={onRaise} style={TOUCH}>
          Raise anyway
        </Button>
      </div>
    </div>
  );
}

function Loaded({ id, v }: { id: string; v: AvailabilityView }) {
  const client = useQueryClient();
  const [form, setForm] = React.useState<AvailForm>(() => formOf(v));
  const [status, setStatus] = React.useState<{ text: string; warn: boolean } | null>(null);
  const [error, setError] = React.useState('');
  const [refused, setRefused] = React.useState<{ body: AvailabilityBody; refusal: AvailabilityRefusal } | null>(null);
  const [busy, setBusy] = React.useState(false);
  const name = React.useId();

  // A new saved view (a save, a re-read) is the form's new start.
  const [seen, setSeen] = React.useState(v);
  if (seen !== v) {
    setSeen(v);
    setForm(formOf(v));
  }

  const nodes = v.nodes || [];
  const sites = sitesOf(nodes);
  const set = (p: Partial<AvailForm>) => setForm((f) => ({ ...f, ...p }));
  const problem = n1Problem(nodes, v.n_minus_1);
  const showNodes = form.mode === 'only' || (form.mode === 'prefer' && form.prefer === 'nodes');

  const send = async (body: AvailabilityBody) => {
    setBusy(true);
    setError('');
    setStatus({ text: 'Saving…', warn: false });
    try {
      const r = await putAvailability(id, body);
      if (r.refused) {
        const { confirm_n_minus_1: _drop, ...plain } = body;
        void _drop;
        setRefused({ body: plain, refusal: r.refused });
        setForm(formOf(v));
        setStatus({ text: notChanged(v.priority), warn: true });
        return;
      }
      setRefused(null);
      client.setQueryData(availabilityKey(id), r.view);
      setStatus({ text: 'Saved.', warn: false });
    } catch (err) {
      setStatus(null);
      setError((err as Error).message || 'Failed');
    } finally {
      setBusy(false);
    }
  };

  const cancel = () => {
    setRefused(null);
    setForm(formOf(v));
    setStatus({ text: notChanged(v.priority), warn: false });
  };

  return (
    <div className="grid min-w-0 gap-4 lg:grid-cols-2">
      <section data-avail-tab="" aria-labelledby={name + 'h'} className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
        <h2 id={name + 'h'} className="text-base font-semibold">
          Priority and placement
        </h2>
        <div className="flex max-w-[420px] flex-col gap-1">
          <label htmlFor="avail-priority" className="text-sm font-medium">
            Priority
          </label>
          <select
            id="avail-priority"
            data-avail-priority=""
            value={form.priority}
            aria-describedby={name + 'pn'}
            onChange={(e) => set({ priority: e.target.value as Priority })}
            className={SELECT + ' w-full'}
            style={TOUCH}
          >
            {PRIORITIES.map((p) => (
              <option key={p.value} value={p.value}>
                {p.label + ' — ' + p.words}
              </option>
            ))}
          </select>
          <span id={name + 'pn'} className="text-sm text-text-muted">
            {RAISE_NOTE}
          </span>
        </div>

        <fieldset className="min-w-0">
          <legend className="text-sm font-semibold">Runs on</legend>
          {MODES.map((m) => (
            <React.Fragment key={m.value}>
              <label className={CHOICE} style={TOUCH}>
                <input
                  type="radio"
                  name={name + 'mode'}
                  value={m.value}
                  data-avail-mode=""
                  checked={form.mode === m.value}
                  onChange={() => set({ mode: m.value as Mode })}
                  className="h-5 w-5"
                />
                <span>
                  {m.label} <span className="text-sm text-text-muted">({m.hint})</span>
                </span>
              </label>
              {m.value === 'prefer' && form.mode === 'prefer' && (
                <div data-avail-prefer="" className="pl-7">
                  <label className={CHOICE + ' flex-wrap'} style={TOUCH}>
                    <input
                      type="radio"
                      name={name + 'prefer'}
                      value="class"
                      data-avail-prefer-kind=""
                      checked={form.prefer === 'class'}
                      onChange={() => set({ prefer: 'class' as PreferKind })}
                      className="h-5 w-5"
                    />
                    a class
                    <select
                      data-avail-class=""
                      aria-label="Class"
                      value={form.cls}
                      onChange={(e) => set({ cls: e.target.value, prefer: 'class' })}
                      className={SELECT}
                      style={TOUCH}
                    >
                      {CLASSES.map((c) => (
                        <option key={c} value={c}>
                          {c}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={CHOICE + ' flex-wrap'} style={TOUCH}>
                    <input
                      type="radio"
                      name={name + 'prefer'}
                      value="site"
                      data-avail-prefer-kind=""
                      checked={form.prefer === 'site'}
                      onChange={() => set({ prefer: 'site' })}
                      className="h-5 w-5"
                    />
                    a site
                    <select
                      data-avail-site=""
                      aria-label="Site"
                      value={form.site}
                      onChange={(e) => set({ site: e.target.value, prefer: 'site' })}
                      className={SELECT + ' max-w-full'}
                      style={TOUCH}
                    >
                      {sites.map((s) => (
                        <option key={s} value={s}>
                          {s}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className={CHOICE} style={TOUCH}>
                    <input
                      type="radio"
                      name={name + 'prefer'}
                      value="nodes"
                      data-avail-prefer-kind=""
                      checked={form.prefer === 'nodes'}
                      onChange={() => set({ prefer: 'nodes' })}
                      className="h-5 w-5"
                    />
                    some nodes
                  </label>
                </div>
              )}
            </React.Fragment>
          ))}
        </fieldset>

        {showNodes && (
          <fieldset data-avail-nodes="" className="min-w-0 rounded border border-border px-3 py-1">
            <legend className="px-1 text-sm">Nodes</legend>
            {nodes.map((n) => {
              const off = nodeOff(form, n);
              return (
                <label key={n.name} className={CHOICE + ' flex-wrap' + (off ? ' text-text-muted' : '')} style={TOUCH}>
                  <input
                    type="checkbox"
                    data-avail-node=""
                    value={n.name}
                    checked={!off && form.nodes.includes(n.name)}
                    disabled={off}
                    onChange={(e) =>
                      set({ nodes: e.target.checked ? [...form.nodes, n.name] : form.nodes.filter((x) => x !== n.name) })
                    }
                    className="h-5 w-5"
                  />
                  <Mono className="min-w-0 break-all">{n.name}</Mono>
                  <span className="text-sm text-text-muted">
                    {(n.class || '—') + ' · ' + (n.site || '—') + (n.small ? ' · ' + SMALL_NOTE : '')}
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}

        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <Button write type="button" size="sm" data-avail-act="save" disabled={busy} onClick={() => void send(availBody(form, nodes))} style={TOUCH}>
            Save
          </Button>
          <span className="text-sm text-text-muted">{RESTART_NOTE}</span>
        </div>
        <div data-avail-status="" role="status" className={'text-sm' + (status?.warn ? ' text-warn-text' : '')}>
          {status?.text ?? ''}
        </div>
        {error && (
          <p role="alert" data-avail-error="" className="break-words text-sm text-danger-text">
            {error}
          </p>
        )}
        {refused && (
          <RefusalBox
            refusal={refused.refusal}
            busy={busy}
            onCancel={cancel}
            onRaise={() => void send({ ...refused.body, confirm_n_minus_1: true })}
          />
        )}
      </section>

      <section aria-labelledby={name + 'n1'} className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4">
        <h2 id={name + 'n1'} className="text-base font-semibold">
          If one node fails (N−1)
        </h2>
        {problem && (
          <p data-avail-n1-error="" className="break-words text-sm text-warn-text">
            {problem}
          </p>
        )}
        {(v.n_minus_1 || []).length > 0 && <N1List results={v.n_minus_1} />}
      </section>
    </div>
  );
}

export function AvailabilityTab({ inst }: { inst: InstanceView }) {
  const { data, error, isPending, refetch, isFetching } = useAvailability(inst.id);
  if (isPending) return <Skeleton className="h-32" />;
  if (error || !data) {
    return (
      <div className="space-y-2">
        <p role="alert" data-avail-error="" className="break-words text-sm text-danger-text">
          {'The availability could not be read: ' + ((error as Error | null)?.message || 'no answer')}
        </p>
        <Button type="button" variant="outline" size="sm" disabled={isFetching} onClick={() => void refetch()} style={TOUCH}>
          Retry
        </Button>
      </div>
    );
  }
  return <Loaded id={inst.id} v={data} />;
}
