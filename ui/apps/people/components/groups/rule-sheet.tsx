'use client';

/**
 * Edit rule… (the old openRuleEditor / saveRule): the rule editor in a
 * sheet (wide; full screen below md) with the fields line, Cancel and Save
 * rule. Save stays off while the rule is incomplete or in error; a parse
 * error goes back into the editor and the sheet stays open.
 */
import * as React from 'react';
import { api, unwrap, ruleErrorOf } from '@portcullis/api';
import {
  Button,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  useLeaveGuard,
  useMediaQuery,
} from '@portcullis/ui';
import type { DirGroup } from '../../lib/groups/rows';
import type { FieldLike } from '../../lib/rules/tree';
import { RuleEditor, type RuleEditorState, type RuleError } from '../rule-editor/rule-editor';
import { useGroupAct, type WriteAnswer } from './use-group-act';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));

type FieldInfo = FieldLike & { admin_only?: boolean };

/** "Fields: city, team, manager (person), office (admin-only), phone." plus what the rule may use. */
export function fieldsLine(g: DirGroup, fields: readonly FieldInfo[]): string {
  const names = fields.map((f) => f.name + (f.kind === 'person' ? ' (person)' : f.admin_only ? ' (admin-only)' : ''));
  const head = names.length ? `Fields: ${names.join(', ')}.` : 'No fields yet.';
  const allow = (g as { allow_any_field?: unknown }).allow_any_field;
  if (!(g as { guarding?: boolean }).guarding)
    return `${head} This group grants no extra rights, so any field may be used.`;
  if (allow === true) return `${head} “Allow any profile field” is on, so any field may be used.`;
  return `${head} Its rule may use only admin-only fields.`;
}

/** The editor's sheet frame (Edit rule… and Make rule-based…). */
export function RuleSheetFrame({
  title,
  sub,
  busy,
  onClose,
  children,
  footer,
}: {
  title: string;
  sub: string;
  busy: boolean;
  onClose: () => void;
  children: React.ReactNode;
  footer: React.ReactNode;
}) {
  const wide = useMediaQuery('(min-width: 768px)');
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o && !busy) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        closeProps={PD_DIALOG_CLOSE}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[720px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle id={PD_DIALOG_TITLE_ID} className="[overflow-wrap:anywhere]">
            {title}
          </SheetTitle>
          <SheetDescription>{sub}</SheetDescription>
        </SheetHeader>
        <div className="min-w-0 flex-1 space-y-4">{children}</div>
        <div className="flex flex-wrap justify-end gap-2 border-t border-border pt-3">{footer}</div>
      </SheetContent>
    </Sheet>
  );
}

export function RuleSheet({
  g,
  fields,
  usernames,
  onClose,
}: {
  g: DirGroup;
  fields: readonly FieldInfo[];
  usernames: readonly string[];
  onClose: () => void;
}) {
  const { run } = useGroupAct(g.name);
  const [st, setSt] = React.useState<RuleEditorState | null>(null);
  const [error, setError] = React.useState<RuleError | null>(null);
  const [refusal, setRefusal] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  // The body as opened: a change from it is unsaved.
  const [first, setFirst] = React.useState<string | null>(null);
  const onState = React.useCallback((s: RuleEditorState) => {
    const key = JSON.stringify(s.body);
    setFirst((f) => (f === null ? key : f));
    setSt(s);
    setRefusal('');
  }, []);
  const dirty = !!st && first !== null && JSON.stringify(st.body) !== first;
  useLeaveGuard('rule-sheet', dirty, 'the rule');

  const save = async () => {
    if (!st || st.problem || st.hasError) return;
    setBusy(true);
    setRefusal('');
    try {
      await run(
        async () =>
          unwrap<WriteAnswer>(
            await api.PUT('/api/directory/groups/{group}/rule', {
              params: { path: { group: g.name } },
              body: st.body as never,
            })
          ),
        `Rule of ${g.name} saved`
      );
    } catch (e) {
      setBusy(false);
      const re = ruleErrorOf(e);
      if (re) setError({ ...re });
      else setRefusal(errText(e));
      return;
    }
    setBusy(false);
    setFirst(JSON.stringify(st.body));
    onClose();
  };

  return (
    <RuleSheetFrame
      title={`Rule of ${g.name}`}
      sub="Who is in the group: people who match, plus those added by hand, minus those kept out"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
            Cancel
          </Button>
          <Button
            type="button"
            write
            data-act="rule-save"
            data-group={g.name}
            disabled={busy || !st || !!st.problem || st.hasError}
            onClick={() => void save()}
          >
            Save rule
          </Button>
        </>
      }
    >
      <RuleEditor initial={g.rule} fields={fields} usernames={usernames} onState={onState} error={error} />
      <p className="text-sm text-text-muted">{fieldsLine(g, fields)}</p>
      {refusal ? (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {refusal}
        </p>
      ) : null}
    </RuleSheetFrame>
  );
}
