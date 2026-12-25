'use client';

/**
 * <TemplateEditorSheet template? onClose>: Settings → Sign-in's template
 * editor (the old editorHtml / runPreview / saveEditor / deleteTemplate,
 * web/signin.js; the mockup's editor sheets). Without template it is a
 * new one.
 *
 * - A wide Sheet (data-signin-editor; 820 px, full screen below md):
 *   "New template" / "Edit template: <name>", under it "Settings →
 *   Sign-in → Templates" or "built-in · used by <uses>". Its body
 *   data-signin-ed carries data-id, data-new="1" for a new one and
 *   data-unused="1" when nothing uses it.
 * - Name (data-signin-field="name", 48) and, new only, Id
 *   (data-signin-field="id", 32, "from the name", "It never changes."):
 *   the id follows idFromName(name) until the admin types in it.
 * - "Rule": <RuleTree> with the latest preview's marks, and its note.
 * - The right column, from usePreview (300 ms after the last edit, an
 *   older draft's answer dropped; again when ['signin'] changes): Score
 *   (data-signin-score: "2.0 / 5", "…" while pending, "—" when it
 *   failed), the reason, the scoring rule, "In plain English"
 *   (data-signin-sentence), the problem (data-signin-problem,
 *   role="status": the preview's problem or why it failed) and "Who it
 *   affects" (data-signin-affects).
 * - The footer: Delete… (custom templates only; for a built-in, "Built-in:
 *   it can be edited and disabled, not deleted."), Cancel and Save
 *   template. Save is off while the preview is pending, failed or reports
 *   a problem (Review Focus 1). While impersonating, Save and Delete are
 *   off with one "Read-only while impersonating" (Review Focus 6), and no
 *   preview is asked for (the Hub refuses every write, the preview's POST
 *   included, ruling R13): the right column shows the template's saved
 *   score, reason, sentence and problem from the view, and "Who it
 *   affects" says it shows when you're signed in as yourself.
 * - Save: POST {id, name, rule} (new) or PUT {name, rule}; done → "Template
 *   saved.", afterChange, closed. Delete…: confirm() (danger, Cancel
 *   focused), then DELETE; done → "Template deleted.", afterChange, closed.
 *   A refusal shows at data-signin-err="save" (an in_use one with what
 *   uses it), the draft is kept, and the view and the counts are read
 *   again. Saved but the view couldn't be read again: it stays open
 *   saying so.
 * - It opens with the focus in Name. Cancel and Esc close it, but Cancel,
 *   Esc and outside clicks wait while a save or delete is in flight (the
 *   section keeps the template as last seen, so a view read again without
 *   it keeps the sheet and its draft). While dirty it registers
 *   useLeaveGuard('signin-editor', …, 'the template editor').
 *
 * Every name, sentence, reason and problem is a text node.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertCircle } from 'lucide-react';
import { api, unwrap, type RuleNode, type SignInChange, type SignInTemplateView } from '@portcullis/api';
import {
  Button,
  Input,
  READ_ONLY_REASON,
  ReadOnlyReasonScope,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  confirm,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { RuleTree } from './rule-tree';
import { WhoItAffects } from './who-it-affects';
import { SignInErr } from './signin-err';
import { useLeaveGuard } from '../../instance/leave-guard';
import { invalidateSettingsCounts } from '../../../lib/hub-settings/attention';
import { refusalOf, shownRefusal } from '../../../lib/hub-settings/refusal';
import { idFromName, scoreText, usedByText } from '../../../lib/hub-settings/signin/model';
import { marksFor } from '../../../lib/hub-settings/signin/rule';
import { setSignInErr } from '../../../lib/hub-settings/signin/errs';
import { SIGNIN_KEY, afterChange, usePreview, type PreviewDraft } from '../../../lib/hub-settings/signin/queries';

/** A new template's rule (the old "+ New template"). */
export const NEW_RULE: RuleNode = { op: 'any', items: ['family:passkey'] };

export const TREE_NOTE =
  "Groups nest up to 3 levels, at most 8 items each. Greyed-out parts can't be met with the methods that are on: they don't count.";

export const SCORE_RULE = 'all of = the strongest part + 0.4 per extra part · any of = the weakest part · at most 5';

export const BUILT_IN_NOTE = 'Built-in: it can be edited and disabled, not deleted.';

/** "Who it affects" while impersonating (no preview is asked for). */
export const AFFECTS_READ_ONLY = "Read-only while impersonating: who it affects shows when you're signed in as yourself.";

export const TEMPLATE_SAVED = 'Template saved.';
export const TEMPLATE_DELETED = 'Template deleted.';

const ERR_KEY = 'save';

export interface TemplateEditorSheetProps {
  /** The template to edit; none: a new one. */
  template?: SignInTemplateView;
  onClose: () => void;
}

/** "built-in · used by Nextcloud · Family, Immich"; with neither (or a new one) where it lives. */
function subLine(t: SignInTemplateView | undefined): string {
  const parts = t ? [t.built_in ? 'built-in' : '', (t.used_by || []).length ? 'used by ' + usedByText(t) : ''] : [];
  return parts.filter(Boolean).join(' · ') || 'Settings → Sign-in → Templates';
}

export function TemplateEditorSheet({ template, onClose }: TemplateEditorSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const t = template;
  // While a save or delete is in flight, Cancel, Esc and outside clicks wait.
  const busyRef = React.useRef(false);
  const nameRef = React.useRef<HTMLInputElement>(null);
  return (
    <Sheet open onOpenChange={(open) => (open || busyRef.current ? undefined : onClose())}>
      <SheetContent
        data-signin-editor=""
        side={wide ? 'right' : 'bottom'}
        onOpenAutoFocus={(e) => {
          // The focus starts in Name, not on the close button.
          e.preventDefault();
          nameRef.current?.focus();
        }}
        onEscapeKeyDown={(e) => busyRef.current && e.preventDefault()}
        onInteractOutside={(e) => busyRef.current && e.preventDefault()}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[820px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="break-words">{t ? 'Edit template: ' + t.name : 'New template'}</SheetTitle>
          <SheetDescription className="break-words">
            {subLine(t)}
          </SheetDescription>
        </SheetHeader>
        <EditorBody t={t} onClose={onClose} busyRef={busyRef} nameRef={nameRef} />
      </SheetContent>
    </Sheet>
  );
}

function Label2({ children }: { children: React.ReactNode }) {
  return <div className="text-xs font-medium uppercase tracking-wide text-text-muted">{children}</div>;
}

function EditorBody({
  t,
  onClose,
  busyRef,
  nameRef,
}: {
  t?: SignInTemplateView;
  onClose: () => void;
  busyRef: React.MutableRefObject<boolean>;
  nameRef: React.RefObject<HTMLInputElement | null>;
}) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const ids = { name: React.useId(), id: React.useId(), idHint: React.useId(), ro: React.useId() };
  const initName = t ? t.name : '';
  const initRule = t ? t.rule : NEW_RULE;
  const [name, setName] = React.useState(initName);
  const [id, setId] = React.useState('');
  const [idTyped, setIdTyped] = React.useState(false);
  const [rule, setRule] = React.useState<RuleNode>(initRule);
  const [busy, setBusyState] = React.useState(false);
  const setBusy = (b: boolean) => {
    busyRef.current = b;
    setBusyState(b);
  };
  // A new template once created (a later Save updates it).
  const [savedId, setSavedId] = React.useState(t ? t.id : '');
  const isNew = !t;
  const unused = isNew || !(t.used_by || []).length;

  const draft = React.useMemo<PreviewDraft>(() => ({ id: t ? t.id : undefined, name, rule }), [t, name, rule]);
  // While impersonating the Hub refuses the preview's POST like any other
  // write: none is sent, and the template's saved values show instead.
  const pv = usePreview(canWrite ? draft : null);
  const p = canWrite ? pv.preview : undefined;
  const marks = React.useMemo(() => marksFor(rule, p), [rule, p]);
  const problem = canWrite ? (pv.error ?? p?.problem ?? '') : (t?.problem ?? '');

  const dirty = name !== initName || JSON.stringify(rule) !== JSON.stringify(initRule) || (isNew && idTyped && id !== '');
  useLeaveGuard('signin-editor', dirty, 'the template editor');

  // The save slot belongs to this editor: empty when it opens and closes.
  React.useEffect(() => {
    setSignInErr(qc, ERR_KEY, null);
    return () => setSignInErr(qc, ERR_KEY, null);
  }, [qc]);

  const edited = () => setSignInErr(qc, ERR_KEY, null);

  const refused = (err: unknown) => {
    const r = shownRefusal(err);
    if (r) setSignInErr(qc, ERR_KEY, r);
    // What the Hub holds now (the draft stays as it is).
    void qc.invalidateQueries({ queryKey: SIGNIN_KEY, exact: true });
    void invalidateSettingsCounts(qc);
    setBusy(false);
  };

  const finish = async (ch: SignInChange | null, done: string, words: string) => {
    toast.success(words);
    try {
      await afterChange(qc, ch);
    } catch (err) {
      const r = refusalOf(err);
      setSignInErr(qc, ERR_KEY, { ...r, text: done + ", but the sign-in settings couldn't be read again: " + r.text });
      setBusy(false);
      return;
    }
    onClose();
  };

  const save = async () => {
    setBusy(true);
    setSignInErr(qc, ERR_KEY, null);
    const n = name.trim();
    let ch: SignInChange;
    try {
      if (!savedId) {
        const newId = id.trim() || idFromName(n);
        ch = await unwrap<SignInChange>(await api.POST('/api/signin/templates', { body: { id: newId, name: n, rule } }));
        setSavedId(newId);
      } else {
        ch = await unwrap<SignInChange>(
          await api.PUT('/api/signin/templates/{id}', { params: { path: { id: savedId } }, body: { name: n, rule } })
        );
      }
    } catch (err) {
      refused(err);
      return;
    }
    await finish(ch, 'Saved', TEMPLATE_SAVED);
  };

  const del = async () => {
    if (!t) return;
    const uses = (t.used_by || []).length;
    const ok = await confirm({
      title: 'Delete the template ' + t.name + '?',
      body: "This can't be undone. " + (uses ? 'Used by ' + usedByText(t) + '.' : 'No app or page uses it.'),
      confirmLabel: 'Delete',
      danger: true,
      hooks: { dialog: 'signin-delete' },
    });
    if (!ok) return;
    setBusy(true);
    setSignInErr(qc, ERR_KEY, null);
    let ch: SignInChange | undefined;
    try {
      ch = await unwrap<SignInChange | undefined>(
        await api.DELETE('/api/signin/templates/{id}', { params: { path: { id: t.id } } })
      );
    } catch (err) {
      refused(err);
      return;
    }
    await finish(ch ?? null, 'Deleted', TEMPLATE_DELETED);
  };

  const saveOff = busy || pv.pending || !!pv.error || !!problem;
  // The score, reason and sentence: the latest preview's, or the saved ones while impersonating.
  const shown = canWrite ? p : t;
  const scoreShown = canWrite && pv.pending ? '…' : shown ? scoreText(shown.score) : '—';

  return (
    <div
      data-signin-ed=""
      data-id={t ? t.id : ''}
      {...(isNew ? { 'data-new': '1' } : {})}
      {...(unused ? { 'data-unused': '1' } : {})}
      className="flex min-w-0 flex-1 flex-col gap-4"
    >
      <div className="grid min-w-0 gap-6 md:grid-cols-[minmax(0,1fr)_16rem]">
        <div className="min-w-0 space-y-3">
          <div className={cn('grid gap-3', isNew && 'sm:grid-cols-2')}>
            <div className="space-y-1">
              <label htmlFor={ids.name} className="text-sm font-medium">
                Name
              </label>
              <Input
                ref={nameRef}
                id={ids.name}
                type="text"
                maxLength={48}
                autoComplete="off"
                data-signin-field="name"
                value={name}
                onChange={(e) => {
                  const v = e.target.value;
                  setName(v);
                  if (isNew && !idTyped) setId(idFromName(v));
                  edited();
                }}
              />
            </div>
            {isNew ? (
              <div className="space-y-1">
                <label htmlFor={ids.id} className="text-sm font-medium">
                  Id
                </label>
                <Input
                  id={ids.id}
                  type="text"
                  maxLength={32}
                  autoComplete="off"
                  spellCheck={false}
                  placeholder="from the name"
                  aria-describedby={ids.idHint}
                  data-signin-field="id"
                  value={id}
                  onChange={(e) => {
                    setId(e.target.value);
                    setIdTyped(true);
                    edited();
                  }}
                />
                <p id={ids.idHint} className="text-xs text-text-muted">
                  It never changes.
                </p>
              </div>
            ) : null}
          </div>
          <Label2>Rule</Label2>
          <RuleTree
            rule={rule}
            marks={marks}
            onEdit={(r) => {
              setRule(r);
              edited();
            }}
          />
          <p className="text-xs text-text-muted">{TREE_NOTE}</p>
        </div>

        <div className="min-w-0 space-y-2">
          <Label2>Score</Label2>
          <div data-signin-score="" className="text-2xl font-semibold tabular-nums">
            {scoreShown}
          </div>
          <p data-signin-reason="" className="break-words text-sm text-text-muted">
            {shown ? shown.score.reason : ''}
          </p>
          <p className="text-xs text-text-muted">{SCORE_RULE}</p>
          <Label2>In plain English</Label2>
          <p data-signin-sentence="" className="break-words text-sm">
            {shown ? shown.sentence : ''}
          </p>
          <div
            data-signin-problem=""
            role="status"
            className={cn(problem && 'flex gap-2 rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm text-danger-text')}
          >
            {problem ? (
              <>
                <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="min-w-0 break-words">{problem}</span>
              </>
            ) : null}
          </div>
          <Label2>Who it affects</Label2>
          <div data-signin-affects="">
            {canWrite ? (
              <WhoItAffects preview={pv.pending ? undefined : p} unused={unused} />
            ) : (
              <span className="text-sm text-text-muted">{AFFECTS_READ_ONLY}</span>
            )}
          </div>
        </div>
      </div>

      <ReadOnlyReasonScope id={ids.ro}>
        <div className="mt-auto space-y-2 border-t border-border pt-3">
          <div className="flex flex-wrap items-center justify-end gap-2">
            <span className="mr-auto text-sm text-text-muted">
              {t && t.built_in ? BUILT_IN_NOTE : null}
              {!canWrite ? (
                <span id={ids.ro} className={cn('text-xs', t && t.built_in && 'ml-2')}>
                  {READ_ONLY_REASON}
                </span>
              ) : null}
            </span>
            {t && !t.built_in ? (
              <Button
                write
                type="button"
                variant="outline"
                size="sm"
                data-signin-action="delete"
                disabled={busy}
                onClick={() => void del()}
                className="border-danger/50 text-danger-text hover:bg-danger/10"
              >
                Delete…
              </Button>
            ) : null}
            <Button type="button" variant="outline" size="sm" data-signin-action="cancel" disabled={busy} onClick={onClose}>
              Cancel
            </Button>
            <Button write type="button" size="sm" data-signin-action="save" disabled={saveOff} onClick={() => void save()}>
              Save template
            </Button>
          </div>
          <SignInErr errKey={ERR_KEY} />
        </div>
      </ReadOnlyReasonScope>
    </div>
  );
}
