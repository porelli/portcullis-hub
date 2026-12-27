'use client';

/**
 * <AddPeople>: a group's Add people (the mockup's add_people; the old
 * addPeopleHtml, pickAdd, pickSubmit, leaveOk). Picked people are only
 * staged, as amber "pending: press Add" chips, until Add sends them one
 * at a time; Add names the count. While picks exist, leaving the page asks
 * first (useLeaveGuard with the picks' own words; the browser's own prompt
 * on a reload). The picks live in this component, for this group only.
 */
import * as React from 'react';
import { X } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  cn,
  confirm,
  Input,
  Label,
  Mono,
  pickMatches,
  pickSource,
  toast,
  useDirectory,
  useLeaveGuard,
  useSession,
} from '@portcullis/ui';
import {
  addLabel,
  chipNote,
  leaveWords,
  pendingNote,
  pickCandidates,
  submitProblem,
  type Picks,
} from '../../lib/groups/picks';
import { lc, type DirGroup, type DirLike } from '../../lib/groups/rows';
import { hubLocalToISO } from '../../lib/groups/until';
import { MarkTag } from './parts';
import { useGroupAct, warningsOf, type WriteAnswer } from './use-group-act';
import { appliedNote } from '../../lib/applied';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AddPeople({ g, dir, initial }: { g: DirGroup; dir: DirLike; initial?: string | null }) {
  const session = useSession();
  const zone = session.time_zone || 'UTC';
  const { settle, invalidate } = useGroupAct(g.name);
  const directory = useDirectory();
  const src = React.useMemo(() => pickSource(directory.data), [directory.data]);
  const cands = pickCandidates(g, dir);
  const candSet = new Set(cands.map(lc));
  const canonical = (v: string) => cands.find((c) => lc(c) === lc(v.trim()));

  const [picks, setPicks] = React.useState<Picks>(() => {
    const first = initial ? canonical(initial) : undefined;
    return { group: g.name, users: first ? [first] : [], until: '', reason: '' };
  });
  const [typed, setTyped] = React.useState('');
  const [fieldErr, setFieldErr] = React.useState('');
  const [problem, setProblem] = React.useState('');
  const [failed, setFailed] = React.useState<string[]>([]);
  const [busy, setBusy] = React.useState(false);
  const field = React.useRef<HTMLInputElement>(null);

  // A pick that stopped being a candidate (added meanwhile, now protected) goes.
  const users = picks.users.filter((u) => candSet.has(lc(u)));
  const n = users.length;
  const current: Picks = { ...picks, users };
  const words = leaveWords(current);
  useLeaveGuard('group-picks', n > 0, g.name, n > 0 ? words : undefined);

  const exclude = dir.users
    .map((u) => u.username)
    .filter((u) => !candSet.has(lc(u)) || users.some((x) => lc(x) === lc(u)));
  const options = pickMatches('person', typed, src, exclude, { population: true });

  /** Stage the typed name: true when it was staged (or nothing was typed). */
  const stage = (): { ok: boolean; users: string[] } => {
    const v = typed.trim();
    if (!v) return { ok: true, users };
    const c = canonical(v);
    if (!c) {
      setFieldErr(`${v} can't be added here (unknown, protected or already added).`);
      return { ok: false, users };
    }
    const next = users.some((x) => lc(x) === lc(c)) ? users : [...users, c];
    setPicks((p) => ({ ...p, users: next }));
    setTyped('');
    setFieldErr('');
    field.current?.focus();
    return { ok: true, users: next };
  };

  const drop = (u: string) => {
    setPicks((p) => ({ ...p, users: p.users.filter((x) => x !== u) }));
    field.current?.focus();
  };

  const submit = async () => {
    setProblem('');
    setFailed([]);
    const st = stage();
    if (!st.ok) return;
    const who = st.users;
    const p = { ...current, users: who };
    const prob = submitProblem(g, p);
    if (prob) {
      setProblem(prob);
      if (who.length && g.rule) document.getElementById('pd-gp-reason')?.focus();
      return;
    }
    let until: string | null = null;
    if (g.name !== 'lldap_admin') {
      try {
        until = hubLocalToISO(picks.until, zone);
      } catch (e) {
        setProblem(errText(e));
        return;
      }
    }
    if (g.admin) {
      const many = who.length > 1;
      const ok = await confirm({
        title: `Make ${who.join(', ')} ${many ? 'administrators' : 'an administrator'} (${g.name})?`,
        body: `Administrators can no longer be invited from people.${session.domain}; they are recovered from the server.`,
        cancelLabel: 'Cancel',
        confirmLabel: many ? 'Make administrators' : 'Make administrator',
        danger: true,
      });
      if (!ok) return;
    }
    setBusy(true);
    const bad: string[] = [];
    const done: string[] = [];
    let note = false;
    for (const u of who) {
      const body: Record<string, string> = { username: u };
      if (until) body.until = until;
      if (g.rule) body.reason = picks.reason.trim();
      try {
        const res = await unwrap<WriteAnswer>(
          await api.POST('/api/directory/groups/{group}/members', {
            params: { path: { group: g.name } },
            body: body as never,
          })
        );
        done.push(u);
        setPicks((x) => ({ ...x, users: x.users.filter((y) => y !== u) }));
        // One "not applied yet" answer keeps the page's note: a later
        // applied answer in the same batch must not clear it.
        if (appliedNote(res)) {
          note = true;
          settle(res, '');
        } else if (!note) settle(res, '');
        else for (const w of warningsOf(res)) toast.warning(w);
      } catch (e) {
        bad.push(`${u}: ${errText(e)}`);
      }
    }
    setBusy(false);
    setFailed(bad);
    if (!bad.length) setPicks((x) => ({ ...x, until: '', reason: '' }));
    if (done.length && bad.length) toast.success(`Added ${done.length} of ${who.length}.`);
    else if (done.length && !note) toast.success(`Added ${done.join(', ')} to ${g.name}`);
    void invalidate();
  };

  const pendId = 'pd-gp-pending';
  return (
    <div role="group" aria-labelledby="pd-gp-add-h" className="pd-gp-add space-y-3 rounded border border-border p-3">
      <h3 id="pd-gp-add-h" className="font-semibold">
        Add people
      </h3>
      <form
        className="grid min-w-0 gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)_minmax(0,1fr)_auto] md:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          if (!busy) void submit();
        }}
      >
        <div className="min-w-0 space-y-1">
          <Label htmlFor="pd-gp-pick">Person</Label>
          <Input
            ref={field}
            id="pd-gp-pick"
            data-on="pick-input"
            data-pick="person"
            data-pick-population=""
            list="pd-gp-pick-list"
            autoComplete="off"
            placeholder="name, username or email"
            value={typed}
            aria-invalid={fieldErr ? true : undefined}
            aria-describedby={fieldErr ? 'pd-gp-pick-err' : undefined}
            onChange={(e) => {
              setTyped(e.target.value);
              setFieldErr('');
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                stage();
              }
            }}
          />
          <datalist id="pd-gp-pick-list">
            {options.map((o) => (
              <option key={o} value={o} />
            ))}
          </datalist>
          {fieldErr ? (
            <p id="pd-gp-pick-err" role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {fieldErr}
            </p>
          ) : null}
          <Button type="button" variant="ghost" size="sm" data-act="pick-add" onClick={() => stage()}>
            + person
          </Button>
        </div>
        {g.name !== 'lldap_admin' ? (
          <div className="min-w-0 space-y-1">
            <Label htmlFor="pd-gp-until">
              Until <span className="text-text-muted">(optional, your time: {zone})</span>
            </Label>
            <Input
              id="pd-gp-until"
              type="datetime-local"
              data-on="pick-until"
              value={picks.until}
              onChange={(e) => setPicks((p) => ({ ...p, until: e.target.value }))}
            />
          </div>
        ) : (
          <div />
        )}
        {g.rule ? (
          <div className="min-w-0 space-y-1">
            <Label htmlFor="pd-gp-reason">
              Reason <span className="text-text-muted">(required)</span>
            </Label>
            <Input
              id="pd-gp-reason"
              data-on="pick-reason"
              maxLength={500}
              placeholder="why?"
              autoComplete="off"
              value={picks.reason}
              onChange={(e) => setPicks((p) => ({ ...p, reason: e.target.value }))}
            />
          </div>
        ) : (
          <div />
        )}
        <div className="min-w-0">
          <Button
            type="submit"
            write
            data-act="pick-submit"
            data-group={g.name}
            disabled={busy}
            aria-describedby={n ? pendId : undefined}
            className={cn(n > 0 && 'pd-attn ring-2 ring-warn')}
          >
            {addLabel(n)}
          </Button>
        </div>
      </form>
      {n ? (
        <ul className="pd-gp-picks flex flex-wrap gap-2" aria-label="Picked, not added yet">
          {users.map((u) => {
            const note = chipNote(g, u);
            return (
              <li
                key={u}
                className="pd-pick-pending inline-flex min-w-0 items-center gap-2 rounded border border-warn bg-surface-2 py-1 pl-2"
              >
                <Mono className="[overflow-wrap:anywhere]">{u}</Mono>
                <MarkTag mark="pending" />
                {note ? <span className="text-xs text-text-muted">{note}</span> : null}
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  style={{ minWidth: 'var(--pc-touch)' }}
                  data-act="pick-remove"
                  data-user={u}
                  aria-label={`Don’t add ${u}`}
                  onClick={() => drop(u)}
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              </li>
            );
          })}
        </ul>
      ) : null}
      <div id={pendId} className="pd-gp-pending text-sm text-warn-text" role="status" aria-live="polite">
        {pendingNote(n)}
      </div>
      {problem ? (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {problem}
        </p>
      ) : null}
      {failed.length ? (
        <ul role="alert" className="space-y-1 text-sm text-danger-text">
          {failed.map((f) => (
            <li key={f} className="[overflow-wrap:anywhere]">
              {f}
            </li>
          ))}
        </ul>
      ) : null}
      {g.rule ? (
        <p className="text-sm text-text-muted">
          People added here stay in whether or not they match the rule, until the entry ends or is removed.
        </p>
      ) : null}
    </div>
  );
}
