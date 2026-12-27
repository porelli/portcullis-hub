'use client';

/**
 * A group page's header actions (administrators): Edit rule… and Make
 * manual… on a rule group, Make rule-based… on a manual group the Hub
 * allows a rule on.
 */
import * as React from 'react';
import { api, unwrap } from '@portcullis/api';
import type { DirField as DirectoryField } from '../../lib/setup/fields';
import { Button, confirm, type AnyDirectoryView } from '@portcullis/ui';
import type { DirGroup } from '../../lib/groups/rows';
import { useGroupAct, type WriteAnswer } from './use-group-act';
import { RuleSheet } from './rule-sheet';
import { ConvertSheet } from './convert-sheet';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

export function manualWords(g: string) {
  return {
    title: `Make ${g} manual?`,
    body: 'Its current members stay as they are; the rule and its exceptions are dropped and nobody is added or removed automatically any more.',
    confirm: 'Make manual',
  };
}

export function RuleActions({ g, dir }: { g: DirGroup; dir: AnyDirectoryView }) {
  const { run } = useGroupAct(g.name);
  const [open, setOpen] = React.useState<'rule' | 'convert' | null>(null);
  const fields = (dir.fields || []) as DirectoryField[];
  const usernames = React.useMemo(() => (dir.users || []).map((u) => u.username), [dir.users]);
  const close = () => setOpen(null);

  const makeManual = () => {
    const w = manualWords(g.name);
    void confirm({
      title: w.title,
      body: w.body,
      cancelLabel: 'Cancel',
      confirmLabel: w.confirm,
      onApprove: async () => {
        await run(
          async () =>
            unwrap<WriteAnswer>(
              await api.PUT('/api/directory/groups/{group}/rule', {
                params: { path: { group: g.name } },
                body: { manual: true } as never,
              })
            ),
          `${g.name} is now manual`
        );
      },
      refusal: (e) => (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {errText(e)}
        </p>
      ),
    });
  };

  if (g.builtin) return null;
  if (g.rule) {
    return (
      <div className="flex flex-wrap gap-2">
        <Button
          type="button"
          variant="outline"
          write
          data-act="rule-open"
          data-group={g.name}
          onClick={() => setOpen('rule')}
        >
          Edit rule…
        </Button>
        <Button type="button" variant="ghost" write data-act="make-manual" data-group={g.name} onClick={makeManual}>
          Make manual…
        </Button>
        {open === 'rule' ? <RuleSheet g={g} fields={fields} usernames={usernames} onClose={close} /> : null}
      </div>
    );
  }
  if (!g.rule_allowed) return null;
  return (
    <div className="flex flex-wrap gap-2">
      <Button
        type="button"
        variant="outline"
        write
        data-act="convert-open"
        data-group={g.name}
        onClick={() => setOpen('convert')}
      >
        Make rule-based…
      </Button>
      {open === 'convert' ? <ConvertSheet g={g} fields={fields} usernames={usernames} onClose={close} /> : null}
    </div>
  );
}
