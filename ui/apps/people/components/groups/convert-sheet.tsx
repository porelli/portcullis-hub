'use client';

/**
 * Make rule-based… (the old openConvert / convertReview / convertApply):
 * write the rule, review who joins and who stays (POST …/convert-preview),
 * untick whoever should go, then apply with the preview echoed. Any edit
 * after a review drops it; a 409 on apply (the group or the people
 * changed) reviews again, keeping the ticks of people still listed.
 */
import * as React from 'react';
import { api, unwrap, ApiError, ruleErrorOf } from '@portcullis/api';
import { Button, Mono, useLeaveGuard } from '@portcullis/ui';
import type { DirGroup } from '../../lib/groups/rows';
import type { FieldLike } from '../../lib/rules/tree';
import { RuleEditor, type RuleBody, type RuleEditorState, type RuleError } from '../rule-editor/rule-editor';
import { RuleSheetFrame, fieldsLine } from './rule-sheet';
import { useGroupAct, type WriteAnswer } from './use-group-act';

export type ConvertPreview = {
  matching: string[];
  kept_as_exception: string[];
  joining: string[];
  expiry_dropped: string[];
};

export const STALE_NOTE = 'The group or the people changed since you reviewed it: review again.';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const list = (x: unknown): string[] => (Array.isArray(x) ? x.filter((v): v is string => typeof v === 'string') : []);
const previewOf = (p: Partial<ConvertPreview> | undefined): ConvertPreview => ({
  matching: list(p && p.matching),
  kept_as_exception: list(p && p.kept_as_exception),
  joining: list(p && p.joining),
  expiry_dropped: list(p && p.expiry_dropped),
});

type Review = { body: RuleBody; text: string; preview: ConvertPreview; keep: Set<string>; note: string };

export function ConvertSheet({
  g,
  fields,
  usernames,
  onClose,
}: {
  g: DirGroup;
  fields: readonly (FieldLike & { admin_only?: boolean })[];
  usernames: readonly string[];
  onClose: () => void;
}) {
  const { run } = useGroupAct(g.name);
  const [st, setSt] = React.useState<RuleEditorState | null>(null);
  const [review, setReview] = React.useState<Review | null>(null);
  const [editing, setEditing] = React.useState(true);
  const [error, setError] = React.useState<RuleError | null>(null);
  const [refusal, setRefusal] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const onState = React.useCallback((s: RuleEditorState) => {
    setSt(s);
    setRefusal('');
    // Any edit drops the review.
    setReview((r) => (r && JSON.stringify(r.body) !== JSON.stringify(s.body) ? null : r));
  }, []);
  useLeaveGuard('convert-sheet', !!st && !st.problem, 'the rule');

  const runReview = async (body: RuleBody, text: string, note: string, keepOld: Set<string> | null) => {
    setBusy(true);
    setRefusal('');
    try {
      const p = previewOf(
        await unwrap<Partial<ConvertPreview>>(
          await api.POST('/api/directory/groups/{group}/convert-preview', {
            params: { path: { group: g.name } },
            body: body as never,
          })
        )
      );
      const keep = new Set(p.kept_as_exception.filter((u) => !keepOld || keepOld.has(u) || !wasListed(u)));
      setReview({ body, text, preview: p, keep, note });
      setEditing(false);
    } catch (e) {
      const re = ruleErrorOf(e);
      setEditing(true);
      setReview(null);
      if (re) setError({ ...re });
      else setRefusal(errText(e));
    } finally {
      setBusy(false);
    }
  };
  // A person newly listed after a stale review is ticked, as at first.
  const wasListed = (u: string) => !!review && review.preview.kept_as_exception.includes(u);

  const apply = async () => {
    if (!review) return;
    setBusy(true);
    setRefusal('');
    const keep = review.preview.kept_as_exception.filter((u) => review.keep.has(u));
    try {
      await run(
        async () =>
          unwrap<WriteAnswer>(
            await api.POST('/api/directory/groups/{group}/convert', {
              params: { path: { group: g.name } },
              body: { ...review.body, keep, preview: review.preview } as never,
            })
          ),
        `${g.name} is now rule-based`
      );
    } catch (e) {
      setBusy(false);
      if (e instanceof ApiError && e.status === 409) {
        await runReview(review.body, review.text, STALE_NOTE, review.keep);
        return;
      }
      setRefusal(errText(e));
      return;
    }
    setBusy(false);
    onClose();
  };

  const chips = (xs: string[], empty: string) =>
    xs.length ? (
      <ul className="flex flex-wrap gap-2">
        {xs.map((x) => (
          <li key={x}>
            <Mono className="[overflow-wrap:anywhere]">{x}</Mono>
          </li>
        ))}
      </ul>
    ) : (
      <p className="text-sm text-text-muted">{empty}</p>
    );

  const cancel = (
    <Button type="button" variant="outline" onClick={onClose} disabled={busy}>
      Cancel
    </Button>
  );
  const footer = editing ? (
    <>
      {cancel}
      <Button
        type="button"
        data-act="convert-review"
        data-group={g.name}
        disabled={busy || !st || !!st.problem || st.hasError}
        onClick={() => st && void runReview(st.body, st.text, '', null)}
      >
        Review changes
      </Button>
    </>
  ) : (
    <>
      {cancel}
      <Button
        type="button"
        write
        data-act="convert-apply"
        data-group={g.name}
        disabled={busy || !review}
        onClick={() => void apply()}
      >
        Make rule-based
      </Button>
    </>
  );

  const p = review && review.preview;
  return (
    <RuleSheetFrame
      title={`Make ${g.name} rule-based`}
      sub="Write the rule, review who joins and who stays, then apply"
      busy={busy}
      onClose={onClose}
      footer={footer}
    >
      <div hidden={!editing} className="space-y-4">
        <RuleEditor initial={null} fields={fields} usernames={usernames} onState={onState} error={error} />
        <p className="text-sm text-text-muted">{fieldsLine(g, fields)}</p>
      </div>
      {!editing && review && p ? (
        <div className="pd-convert-review space-y-3">
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <span className="text-sm text-text-muted">Rule</span>
            <code className="min-w-0 rounded bg-surface-2 px-2 py-1 font-mono text-sm [overflow-wrap:anywhere]">
              {review.text || ('rule' in review.body ? review.body.rule : 'the rule as built')}
            </code>
            <Button type="button" variant="ghost" size="sm" onClick={() => setEditing(true)}>
              Change the rule
            </Button>
          </div>
          {review.note ? (
            <p role="alert" className="rounded-md border border-warn bg-surface-2 p-3 text-sm text-warn-text">
              {review.note}
            </p>
          ) : null}
          <h3 className="font-semibold">Matching the rule ({p.matching.length})</h3>
          {chips(p.matching, 'Nobody.')}
          <h3 className="font-semibold">Current members who don’t match ({p.kept_as_exception.length})</h3>
          {p.kept_as_exception.length ? (
            <fieldset className="space-y-1">
              <legend className="text-sm text-text-muted">
                Ticked people stay, added by hand (reason: member before the rule). Untick whoever should go.
              </legend>
              {p.kept_as_exception.map((u) => (
                <label key={u} className="flex min-h-[var(--pc-touch)] items-center gap-2 text-sm">
                  <input
                    type="checkbox"
                    className="size-4"
                    name="cv-keep"
                    value={u}
                    checked={review.keep.has(u)}
                    onChange={(e) =>
                      setReview((r) => {
                        if (!r) return r;
                        const keep = new Set(r.keep);
                        if (e.target.checked) keep.add(u);
                        else keep.delete(u);
                        return { ...r, keep };
                      })
                    }
                  />
                  <Mono>{u}</Mono>
                </label>
              ))}
            </fieldset>
          ) : (
            <p className="text-sm text-text-muted">None.</p>
          )}
          <h3 className="font-semibold">Joining ({p.joining.length})</h3>
          {chips(p.joining, 'Nobody joins.')}
          {p.expiry_dropped.length ? (
            <>
              <h3 className="font-semibold">Membership end dates dropped ({p.expiry_dropped.length})</h3>
              {chips(p.expiry_dropped, '')}
            </>
          ) : null}
        </div>
      ) : null}
      {refusal ? (
        <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {refusal}
        </p>
      ) : null}
    </RuleSheetFrame>
  );
}
