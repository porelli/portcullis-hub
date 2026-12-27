'use client';

/**
 * <AnyFieldSwitch>: "Allow any profile field in this group’s rule" (the
 * mockup's anyfield; the old anyFieldHtml / setAnyField), on the app admin
 * and privileged-value groups the Hub offers it on (allow_any_field is a
 * boolean only there, only for administrators). The switch asks both ways
 * and keeps its old state until the Hub answers.
 */
import * as React from 'react';
import { api, unwrap } from '@portcullis/api';
import { Button, cn, confirm } from '@portcullis/ui';
import { accountOf, type DirGroup, type DirLike } from '../../lib/groups/rows';
import { ANY_FIELD_LABEL, anyFieldOffWords, anyFieldOnWords, suspendRemovals } from '../../lib/groups/impact';
import { useGroupAct, type WriteAnswer } from './use-group-act';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function AnyFieldSwitch({ g, dir }: { g: DirGroup; dir: DirLike }) {
  const { run } = useGroupAct(g.name);
  const value = (g as { allow_any_field?: unknown }).allow_any_field;
  if (typeof value !== 'boolean') return null;
  const on = value;
  const next = !on;

  const ask = () => {
    const n = g.rule ? suspendRemovals(g, (u) => !!accountOf(dir, u)?.protected).length : 0;
    const w = next ? anyFieldOnWords(g.name) : anyFieldOffWords(g.name, n);
    void confirm({
      title: w.title,
      body: w.body,
      cancelLabel: 'Cancel',
      confirmLabel: w.confirm,
      danger: true,
      onApprove: async () => {
        await run(
          async () =>
            unwrap<WriteAnswer>(
              await api.PUT('/api/directory/groups/{group}/allow-any-field', {
                params: { path: { group: g.name } },
                body: { allow: next } as never,
              })
            ),
          `${next ? 'Turned on' : 'Turned off'} “${ANY_FIELD_LABEL}” for ${g.name}`
        );
      },
      refusal: (e) => (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {errText(e)}
        </p>
      ),
    });
  };

  return (
    <div className="pd-gp-anyfield flex min-w-0 flex-wrap items-start justify-between gap-3 border-t border-border pt-3">
      <div className="min-w-0 flex-1">
        <span id="pd-gp-anyfield-l" className="font-medium">
          {ANY_FIELD_LABEL}
        </span>
        <p id="pd-gp-anyfield-hint" className="text-sm text-text-muted">
          {on ? 'On: its rule may use any profile field.' : 'Off: its rule may use only admin-only fields.'} A delegate
          who can edit those fields for others could then grant this group’s rights.
        </p>
      </div>
      <Button
        type="button"
        role="switch"
        aria-checked={on}
        aria-labelledby="pd-gp-anyfield-l"
        aria-describedby="pd-gp-anyfield-hint"
        variant="outline"
        write
        data-act="any-field"
        data-group={g.name}
        data-allow={String(next)}
        onClick={ask}
        className="gap-2"
      >
        <span
          aria-hidden="true"
          className={cn(
            'relative inline-block h-5 w-9 rounded-full border border-border transition-colors',
            on ? 'bg-warn' : 'bg-surface-2'
          )}
        >
          <span
            className={cn(
              'absolute top-0.5 size-3.5 rounded-full bg-text transition-all',
              on ? 'left-[1.15rem]' : 'left-0.5'
            )}
          />
        </span>
        {on ? 'on' : 'off'}
      </Button>
    </div>
  );
}
