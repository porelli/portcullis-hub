'use client';

/**
 * <PeopleCard>: a group's People (the mockup's RROWS / manual rows; the old
 * groupPageHtml People section and the gp-* cases of onClick). Each row's
 * state is an icon plus a word, with a legend; an administrator gets each
 * row's actions (Keep out…, Change end…, Remove…, Let back in…), every one
 * visible, also on a phone. Anyone else reads the names only. Server text
 * is text.
 */
import * as React from 'react';
import Link from 'next/link';
import { Users } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import { Button, confirm, Mono, personHref, useDay, useMediaQuery } from '@portcullis/ui';
import { accountOf, lc, type DirGroup, type DirLike, type GroupRow, type RowAct } from '../../lib/groups/rows';
import { MarkLegend } from './mark-legend';
import { MarkTag, appName } from './parts';
import { EndDialog, KeepOutDialog } from './row-dialogs';
import { useGroupAct, type WriteAnswer } from './use-group-act';

const ACT_LABEL: Record<RowAct, { label: string; hook: string }> = {
  keepout: { label: 'Keep out…', hook: 'gp-keepout' },
  end: { label: 'Change end…', hook: 'gp-end' },
  remove: { label: 'Remove…', hook: 'gp-remove' },
  letin: { label: 'Let back in…', hook: 'gp-letin' },
};

/** "a", "a and b", "a, b and c". */
export function andList(xs: readonly string[]): string {
  if (xs.length <= 1) return xs.join('');
  return xs.slice(0, -1).join(', ') + ' and ' + xs[xs.length - 1];
}

/** The Remove… dialog's words (the mockup's DLGS.remove / remove_m). */
export function removeWords(g: DirGroup, user: string, names: ReadonlyMap<string, string>) {
  if (g.rule) {
    return {
      title: `Remove ${user}’s added-by-hand entry?`,
      body: `${user} stays in ${g.name} only while they match the rule.`,
      confirm: 'Remove the entry',
    };
  }
  const apps = (g.used_by || []).map((id) => appName(id, names));
  return {
    title: `Remove ${user} from ${g.name}?`,
    body: apps.length ? `${user} loses ${andList(apps)} at once.` : `${user} leaves ${g.name} at once.`,
    confirm: 'Remove',
  };
}

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type Open = { act: 'keepout' | 'end'; user: string } | null;

export function PeopleCard({
  g,
  rows,
  admin,
  dir,
  names,
  children,
}: {
  g: DirGroup;
  rows: GroupRow[];
  admin: boolean;
  dir: DirLike;
  names: ReadonlyMap<string, string>;
  /** Add people, below the rows (administrators). */
  children?: React.ReactNode;
}) {
  const wide = useMediaQuery('(min-width: 768px)');
  const day = useDay();
  const { run } = useGroupAct(g.name);
  const [open, setOpen] = React.useState<Open>(null);

  const onAct = (act: RowAct, user: string) => {
    if (act === 'keepout' || act === 'end') {
      setOpen({ act, user });
      return;
    }
    const w =
      act === 'remove'
        ? removeWords(g, user, names)
        : {
            title: `Let ${user} back into ${g.name}?`,
            body: 'The kept-out entry goes and the rule decides again.',
            confirm: 'Let back in',
          };
    const path = { group: g.name, username: user };
    void confirm({
      title: w.title,
      body: w.body,
      cancelLabel: 'Cancel',
      confirmLabel: w.confirm,
      danger: act === 'remove',
      onApprove: async () => {
        await run(
          async () =>
            unwrap<WriteAnswer>(
              act === 'remove'
                ? await api.DELETE('/api/directory/groups/{group}/members/{username}', {
                    params: { path },
                    body: {} as never,
                  })
                : await api.DELETE('/api/directory/groups/{group}/exceptions/{username}', {
                    params: { path },
                    body: {} as never,
                  })
            ),
          act === 'remove'
            ? g.rule
              ? `Removed ${user}’s entry in ${g.name}`
              : `Removed ${user} from ${g.name}`
            : `${user} is let back into ${g.name}`
        );
      },
      refusal: (e) => (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {errText(e)}
        </p>
      ),
    });
  };

  const person = (u: string) => {
    const acct = accountOf(dir, u);
    return (
      <span className="min-w-0">
        <Link
          href={personHref(u)}
          data-act="open-user"
          data-user={u}
          className="inline-flex min-h-[var(--pc-touch)] items-center font-mono text-accent underline-offset-2 hover:underline [overflow-wrap:anywhere] md:min-h-0"
        >
          {u}
        </Link>
        {acct && acct.display_name ? <span className="ml-2 text-sm text-text-muted">{acct.display_name}</span> : null}
      </span>
    );
  };

  const state = (r: GroupRow) => {
    if (!r.state) return null;
    const bits: string[] = [];
    if (r.state.until) bits.push(`until ${day(r.state.until)}`);
    if (r.state.reason) bits.push(`“${r.state.reason}”`);
    return bits.length ? <div className="pd-gp-state text-sm [overflow-wrap:anywhere]">{bits.join(' · ')}</div> : null;
  };

  const facts = (r: GroupRow) => (
    <>
      {r.marks.length ? (
        <div className="flex flex-wrap gap-1">
          {r.marks.map((m) => (
            <MarkTag key={m} mark={m} />
          ))}
        </div>
      ) : null}
      {state(r)}
      {r.notes.map((n) => (
        <div key={n} className="text-sm text-warn-text">
          {n}
        </div>
      ))}
    </>
  );

  const acts = (r: GroupRow) =>
    admin && r.acts.length ? (
      <div className="flex flex-wrap gap-2">
        {r.acts.map((a) => (
          <Button
            key={a}
            type="button"
            size="sm"
            variant={a === 'remove' ? 'danger' : 'outline'}
            write
            data-act={ACT_LABEL[a].hook}
            data-group={g.name}
            data-user={r.user}
            onClick={() => onAct(a, r.user)}
          >
            {ACT_LABEL[a].label}
          </Button>
        ))}
      </div>
    ) : null;

  const endOf = (u: string): string | null => {
    if (g.rule) {
      const e = (g.exceptions || []).find((x) => lc(x.user) === lc(u) && x.include);
      return (e && e.until) || null;
    }
    const hit = Object.entries(g.expiry || {}).find(([k]) => lc(k) === lc(u));
    return hit ? hit[1] : null;
  };

  return (
    <section
      aria-labelledby="pd-gp-people"
      className="min-w-0 space-y-3 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-gp-people" className="flex items-center gap-2 text-lg font-semibold">
        <Users className="size-4" aria-hidden="true" />
        People ({(g.members || []).length})
      </h2>
      {admin ? <MarkLegend /> : null}
      {!rows.length ? (
        <p className="text-sm text-text-muted">{g.rule ? 'Nobody matches yet.' : 'No members.'}</p>
      ) : wide ? (
        <div className="min-w-0 overflow-x-auto">
          <table className="pd-gp-people w-full text-sm">
            <caption className="sr-only">People in {g.name}</caption>
            <tbody>
              {rows.map((r) => (
                <tr key={r.user} data-user={r.user} className="border-b border-border align-top last:border-b-0">
                  <td className="py-2 pr-3">{person(r.user)}</td>
                  <td className="space-y-1 py-2 pr-3">{facts(r)}</td>
                  {admin ? <td className="py-2 text-right">{acts(r)}</td> : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="pd-gp-people space-y-2">
          {rows.map((r) => (
            <li key={r.user} data-user={r.user} className="space-y-1 rounded border border-border p-3">
              {person(r.user)}
              {facts(r)}
              {acts(r)}
            </li>
          ))}
        </ul>
      )}
      {children}
      {open && open.act === 'keepout' ? (
        <KeepOutDialog group={g.name} user={open.user} open onOpenChange={(o) => (o ? null : setOpen(null))} />
      ) : null}
      {open && open.act === 'end' ? (
        <EndDialog
          group={g.name}
          user={open.user}
          rule={!!g.rule}
          current={endOf(open.user)}
          open
          onOpenChange={(o) => (o ? null : setOpen(null))}
        />
      ) : null}
    </section>
  );
}
