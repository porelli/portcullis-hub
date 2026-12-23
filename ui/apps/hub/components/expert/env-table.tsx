'use client';

/**
 * <EnvTable id name>: the Expert tab's environment variables (contract
 * §11.9, the old renderEnvRows / envClick / changeEnv), in [data-env-box]:
 * per variable its default and where it comes from, your value with its
 * state and the actions (Override…, Save, Reset to default, Remove,
 * Cancel). A row you can't change says why, with a lock. Below `md` each
 * variable is a stacked card.
 *
 * "Add your own variable" opens a name / value form; a name outside
 * ENV_NAME_RE (or a PORTCULLIS_ one) is refused inline and nothing is
 * sent. A server refusal shows at its row (or the add form). After a
 * change the rows are read again and [data-env-msg] says what it does.
 *
 * A secret row never has an input: its default stays masked and its value
 * is never shown or typed here. A value typed into an open override, an
 * edited value or an add form with something typed makes leaving ask (an
 * open override with nothing typed doesn't).
 */
import * as React from 'react';
import Link from 'next/link';
import { Check, Lock, Plus } from 'lucide-react';
import { api, unwrap, type EnvChange } from '@portcullis/api';
import { Badge, Button, Mono, useCanWrite, useMediaQuery } from '@portcullis/ui';
import {
  SETTING_LINK_WORDS,
  SOURCE_LABEL,
  envChangeText,
  envNameRefusal,
  envRefusalText,
  envRows,
  type EnvRow,
} from '../../lib/expert/env';
import { loadFailed, useEnvRows } from '../../lib/expert/queries';
import { instanceHref } from '../../lib/updates/format';
import { useLeaveGuard } from '../instance/leave-guard';
import { OverviewCard } from '../instance/overview/card';

export const ENV_SENTENCE = 'Your values are written after every template, Hub and Settings value; an enabled app restarts.';

const inputClass =
  'h-10 w-full min-w-0 rounded border border-border bg-surface px-3 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
/** 44 px touch targets. */
const TOUCH: React.CSSProperties = { minHeight: 'var(--pc-touch)' };

interface AddForm {
  name: string;
  value: string;
  error: string;
}

function Lockline({ id, row }: { id: string; row: EnvRow }) {
  const l = row.locked!;
  let words: React.ReactNode = l.why;
  if (l.link && l.why.endsWith(SETTING_LINK_WORDS)) {
    const tab = new URLSearchParams(l.link).get('tab') || undefined;
    words = (
      <>
        {l.why.slice(0, l.why.length - SETTING_LINK_WORDS.length)}
        <Link className="text-accent underline" href={instanceHref(id, tab)}>
          {SETTING_LINK_WORDS}
        </Link>
      </>
    );
  }
  return (
    <span data-env-lock="" className="inline-flex items-start gap-1.5 text-sm text-text-muted">
      <Lock aria-hidden="true" className="mt-0.5 h-4 w-4 shrink-0" />
      <span>{words}</span>
    </span>
  );
}

function DefaultOf({ row }: { row: EnvRow }) {
  if (row.default === undefined) return <span className="text-text-muted">—</span>;
  if (row.secret) return <span className="text-text-muted">{row.default}</span>;
  if (row.default === '') return <span className="text-text-muted">(empty)</span>;
  return <Mono className="break-all">{row.default}</Mono>;
}

function Tags({ row }: { row: EnvRow }) {
  return (
    <>
      <Badge variant="secondary">{SOURCE_LABEL[row.source]}</Badge>
      {row.secret && <Badge variant="secondary">secret</Badge>}
    </>
  );
}

function StateTag({ row }: { row: EnvRow }) {
  if (row.state === 'added') return <Badge variant="success">added</Badge>;
  if (row.state === 'overridden') return <Badge variant="warn">overridden</Badge>;
  return null;
}

export function EnvTable({ id, name }: { id: string; name?: string }) {
  return (
    <OverviewCard title="Environment variables">
      <p className="mb-3 text-sm text-text-muted">{ENV_SENTENCE}</p>
      <EnvBox id={id} name={name} />
    </OverviewCard>
  );
}

function EnvBox({ id, name }: { id: string; name?: string }) {
  const env = useEnvRows(id);
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();

  // Typed values by variable (an overridden row's edit, an open override's).
  const [edits, setEdits] = React.useState<Record<string, string>>({});
  // Rows whose Override… is open.
  const [opened, setOpened] = React.useState<Record<string, true>>({});
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [busy, setBusy] = React.useState<string | null>(null);
  const [msg, setMsg] = React.useState('');
  const [add, setAdd] = React.useState<AddForm | null>(null);
  const focusOn = React.useRef<string | null>(null);
  const rootRef = React.useRef<HTMLDivElement>(null);

  const rows = React.useMemo(() => (env.data ? envRows(env.data) : []), [env.data]);

  React.useEffect(() => {
    const sel = focusOn.current;
    if (!sel) return;
    focusOn.current = null;
    rootRef.current?.querySelector<HTMLInputElement>(sel)?.focus();
  });

  // Only real edits: an open Override… with nothing typed loses nothing.
  const dirty =
    rows.some((r) => r.name in edits && edits[r.name] !== (r.value ?? '')) ||
    (!!add && (add.name.trim() !== '' || add.value !== ''));
  useLeaveGuard('env:' + id, dirty, name || id);

  const forget = (n: string) => {
    setEdits(({ [n]: _e, ...rest }) => rest);
    setOpened(({ [n]: _o, ...rest }) => rest);
    setErrors(({ [n]: _r, ...rest }) => rest);
  };

  const change = async (n: string, value: string | null, fromAdd: boolean, row?: EnvRow) => {
    if (busy) return;
    setBusy(n);
    setMsg('');
    if (fromAdd) setAdd((a) => (a ? { ...a, error: '' } : a));
    else setErrors(({ [n]: _r, ...rest }) => rest);
    const path = { params: { path: { id, name: n } } };
    try {
      const res = await unwrap<EnvChange>(
        value === null
          ? await api.DELETE('/api/instances/{id}/env/{name}', path)
          : await api.PUT('/api/instances/{id}/env/{name}', { ...path, body: { value } })
      );
      await env.refetch();
      forget(n);
      if (fromAdd) setAdd(null);
      const kind = value !== null ? 'saved' : row && row.state === 'added' ? 'removed' : 'reset';
      setMsg(envChangeText(n, kind, res.effect === 'restart'));
    } catch (err) {
      const text = envRefusalText(n, value === null, err as { status?: number; message?: string });
      if (fromAdd) setAdd((a) => (a ? { ...a, error: text } : a));
      else setErrors((m) => ({ ...m, [n]: text }));
    } finally {
      setBusy(null);
    }
  };

  const submitAdd = () => {
    if (!add) return;
    const n = add.name.trim();
    const why = envNameRefusal(n);
    if (why) {
      setAdd({ ...add, error: why });
      return;
    }
    void change(n, add.value, true);
  };

  if (env.error) {
    return (
      <div data-env-box="">
        <p role="alert" className="text-sm text-danger-text">
          {loadFailed(env.error)}
        </p>
      </div>
    );
  }
  if (!env.data) {
    return (
      <div data-env-box="">
        <p className="text-sm text-text-muted">Loading…</p>
      </div>
    );
  }

  /** The value part of a row (the input, its state, or "default"), and its refusal. */
  const valuePart = (r: EnvRow, phone: boolean) => {
    const err = errors[r.name];
    const alert = err ? (
      <p role="alert" className="mt-1 text-sm text-danger-text">
        {err}
      </p>
    ) : null;
    if (r.locked) {
      return (
        <div>
          <Lockline id={id} row={r} />
          {alert}
        </div>
      );
    }
    const open = !!opened[r.name];
    if (r.state === 'default' && !open) {
      return phone ? (
        alert
      ) : (
        <div data-env-cell="">
          <span className="text-sm text-text-muted">default</span>
          {alert}
        </div>
      );
    }
    const input = (
      <input
        type="text"
        data-env-input=""
        aria-label={r.name}
        aria-invalid={err ? true : undefined}
        spellCheck={false}
        autoComplete="off"
        placeholder="your value"
        disabled={!canWrite}
        className={inputClass}
        style={TOUCH}
        value={edits[r.name] ?? r.value ?? ''}
        onChange={(e) => {
          const v = e.target.value;
          setEdits((m) => ({ ...m, [r.name]: v }));
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && canWrite) {
            e.preventDefault();
            void change(r.name, edits[r.name] ?? r.value ?? '', false, r);
          }
        }}
      />
    );
    return (
      <div data-env-cell="">
        {phone ? (
          input
        ) : (
          <div className="flex items-center gap-2">
            {input}
            <StateTag row={r} />
          </div>
        )}
        {alert}
      </div>
    );
  };

  /** A row's buttons. */
  const actions = (r: EnvRow, phone: boolean) => {
    const cls = phone ? 'flex-1' : undefined;
    const size = phone ? 'default' : 'sm';
    const off = busy !== null;
    const reset = (
      <Button
        write
        key="reset"
        variant="outline"
        size={size}
        className={cls}
        data-env-reset=""
        disabled={off}
        onClick={() => void change(r.name, null, false, r)}
      >
        {r.state === 'added' ? 'Remove' : 'Reset to default'}
      </Button>
    );
    if (r.locked) return r.state === 'default' ? [] : [reset];
    const open = !!opened[r.name];
    if (r.state === 'default' && !open) {
      return [
        <Button
          write
          key="override"
          variant="outline"
          size={size}
          className={cls}
          data-env-override=""
          onClick={() => {
            focusOn.current = `[data-env-row="${r.name}"] [data-env-input]`;
            setOpened((m) => ({ ...m, [r.name]: true }));
          }}
        >
          Override…
        </Button>,
      ];
    }
    const save = (
      <Button
        write
        key="set"
        size={size}
        className={cls}
        data-env-set=""
        disabled={off}
        onClick={() => void change(r.name, edits[r.name] ?? r.value ?? '', false, r)}
      >
        Save
      </Button>
    );
    if (open) {
      return [
        save,
        <Button key="cancel" variant="outline" size={size} className={cls} data-env-cancel="" onClick={() => forget(r.name)}>
          Cancel
        </Button>,
      ];
    }
    return [save, reset];
  };

  const addForm = add && (
    <div data-env-add-form="" className="mt-3 rounded border border-border bg-surface-2 p-3">
      <div className="grid gap-3 md:grid-cols-[1fr_1fr_auto] md:items-end">
        <div className="space-y-1">
          <label htmlFor={`env-new-name-${id}`} className="text-sm font-medium">
            Name
          </label>
          <input
            id={`env-new-name-${id}`}
            type="text"
            data-env-new-name=""
            placeholder="MY_VARIABLE"
            spellCheck={false}
            autoComplete="off"
            aria-invalid={add.error ? true : undefined}
            aria-describedby={add.error ? `env-new-err-${id}` : undefined}
            className={inputClass}
            style={TOUCH}
            value={add.name}
            onChange={(e) => {
              const v = e.target.value;
              setAdd((a) => (a ? { ...a, name: v, error: '' } : a));
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && canWrite) {
                e.preventDefault();
                submitAdd();
              }
            }}
          />
        </div>
        <div className="space-y-1">
          <label htmlFor={`env-new-value-${id}`} className="text-sm font-medium">
            Value
          </label>
          <input
            id={`env-new-value-${id}`}
            type="text"
            data-env-new-value=""
            placeholder="value"
            spellCheck={false}
            autoComplete="off"
            className={inputClass}
            style={TOUCH}
            value={add.value}
            onChange={(e) => {
              const v = e.target.value;
              setAdd((a) => (a ? { ...a, value: v } : a));
            }}
          />
        </div>
        <div className="flex gap-2">
          <Button write size="sm" className="flex-1 md:flex-none" data-env-add="" disabled={busy !== null} onClick={submitAdd}>
            Add
          </Button>
          <Button variant="outline" size="sm" className="flex-1 md:flex-none" data-env-add-cancel="" onClick={() => setAdd(null)}>
            Cancel
          </Button>
        </div>
      </div>
      {add.error && (
        <p id={`env-new-err-${id}`} role="alert" className="mt-2 text-sm text-danger-text">
          {add.error}
        </p>
      )}
    </div>
  );

  return (
    <div data-env-box="" ref={rootRef}>
      {wide ? (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead>
              <tr className="border-b border-border text-left text-text-muted">
                <th scope="col" className="py-2 pr-3 font-medium">Variable</th>
                <th scope="col" className="py-2 pr-3 font-medium">Default (template / Hub)</th>
                <th scope="col" className="py-2 pr-3 font-medium">Your value</th>
                <th scope="col" className="py-2 font-medium">
                  <span className="sr-only">Actions</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.name} data-env-row={r.name} className="border-b border-border align-top">
                  <td className="py-2 pr-3">
                    <Mono className="break-all">{r.name}</Mono>
                  </td>
                  <td className="py-2 pr-3">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <DefaultOf row={r} />
                      <Tags row={r} />
                    </div>
                  </td>
                  <td className="py-2 pr-3">{valuePart(r, false)}</td>
                  <td className="py-2">
                    <div className="flex flex-wrap gap-2">{actions(r, false)}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="divide-y divide-border">
          {rows.map((r) => {
            const btns = actions(r, true);
            return (
              <li key={r.name} data-env-row={r.name} className="space-y-2 py-3">
                <div className="flex flex-wrap items-center gap-2">
                  <Mono className="break-all font-medium">{r.name}</Mono>
                  <StateTag row={r} />
                </div>
                <div className="flex flex-wrap items-center gap-1.5 text-sm">
                  <span>default</span> <DefaultOf row={r} />
                  <span aria-hidden="true">·</span>
                  <Tags row={r} />
                </div>
                {valuePart(r, true)}
                {btns.length > 0 && (
                  <div data-env-buttons="" className="flex gap-2">
                    {btns}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {addForm}
      <div className="mt-3 flex flex-wrap items-center gap-3">
        {!add && (
          <Button
            write
            variant="outline"
            size="sm"
            data-env-add-open=""
            onClick={() => {
              focusOn.current = '[data-env-new-name]';
              setAdd({ name: '', value: '', error: '' });
            }}
          >
            <Plus aria-hidden="true" className="h-4 w-4" />
            Add your own variable
          </Button>
        )}
        <span data-env-msg="" role="status" className="inline-flex items-center gap-1.5 text-sm">
          {msg && <Check aria-hidden="true" className="h-4 w-4 text-success" />}
          {msg}
        </span>
      </div>
    </div>
  );
}
