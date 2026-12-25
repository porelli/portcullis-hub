'use client';

/**
 * <ProviderSheet provider? kinds focusField? onClose> (was index.html
 * #ai-modal: openProviderDialog / submitProvider; the mockup's provider
 * sheets): add a model provider, or edit one, in a wide Sheet (full screen
 * below md). Mounted while open; the section renders it.
 *
 * - The root #ai-modal, its body #ai-modal-box, the title #ai-modal-title
 *   ("Add a model provider" / "Edit <name>"), the sub-line "Settings → AI →
 *   Model providers" or the kind's label. The × (Close) and Cancel carry
 *   data-ai-modal-close. Closing gives the focus back to its opener.
 * - No offered kind (an add): the amber note with Open the Marketplace,
 *   and Close only. An edit whose kind is missing: "Unknown kind <k>.".
 * - The form #ai-prov-form (data-mode add|edit, data-name, autocomplete
 *   off): Kind #ai-prov-kind (offered kinds; off when editing), Name
 *   #ai-prov-name (read only when editing), Label #ai-prov-label, the live
 *   egress note data-ai-egress (amber for external and configured, info
 *   for self_hosted), <KindFields> (drawn again on a kind change), the
 *   restart note data-ai-prov-restarts (an edit whose used_by restarts),
 *   the result #ai-prov-result, Cancel and Add provider / Save provider.
 * - Save: useProviderSubmit. Saved: closed, the toast "Model provider
 *   <name> saved. Restarting: <ids>.". A secret failed: it stays open with
 *   "Provider saved. …" (ok), one alert per failure and "Type the failed
 *   secret(s) again.". Refused: the refusal and "Nothing was saved; type
 *   the secrets again.".
 * - Secrets: never held here. Every secret input is emptied on close, Esc,
 *   Cancel, an outside click, pagehide, a kind change and unmount. While a
 *   save runs the sheet doesn't close (its outcome is shown here).
 * - focusField (the deep link): that secret's input is focused and
 *   flashed; else Label (edit) or Name (add) is focused.
 * - While impersonating (ruling R7): the sheet opens so the admin can read
 *   it; Add/Save and every Clear it are off with READ_ONLY_REASON and
 *   nothing is sent; the secret inputs are off too.
 *
 * Every label and server text is a text node (Review Focus 6).
 */
import * as React from 'react';
import Link from 'next/link';
import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { ProviderKindView, ProviderView, SecretView } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  Mono,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { egressText, kindOf } from '../../../lib/hub-settings/ai/model';
import { KindFields } from './kind-fields';
import { ProviderRefusal } from './delete-provider';
import { NOTHING_SAVED, TYPE_AGAIN, emptySecrets, restartWords, useProviderSubmit, type SubmitOutcome } from './use-provider-submit';

export const NO_KIND_NOTE =
  'No installed AI page supports a model provider kind: install an AI page app (a template with an AI page, like LibreChat) first.';
export const ADD_TITLE = 'Add a model provider';
export const ADD_SUB = 'Settings → AI → Model providers';
export const KIND_HINT_ADD = 'Only the kinds an installed AI page supports.';
export const KIND_HINT_EDIT = 'The kind and the name can’t change: add another provider instead.';
export const NAME_HINT = 'Lowercase letters, digits and -, starting with a letter.';
/** ^[a-z][a-z0-9-]{0,30}$; the "-" escaped: browsers compile pattern= with the v flag, where a bare "-" in a class is a syntax error (and the pattern ignored). */
export const NAME_PATTERN = '^[a-z][a-z0-9\\-]{0,30}$';
const FLASH_MS = 2500;

const CONTROL =
  'flex w-full rounded border border-border bg-surface px-3 py-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:cursor-not-allowed disabled:opacity-50';

type Tone = 'warn' | 'info' | 'ok';
const TONE: Record<Tone, { box: string; icon: React.ReactNode }> = {
  warn: {
    box: 'border-warn/60 bg-warn/10',
    icon: <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-warn" aria-hidden="true" />,
  },
  info: {
    box: 'border-border bg-surface-2',
    icon: <Info className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden="true" />,
  },
  ok: {
    box: 'border-success/40 bg-success/10',
    icon: <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-success" aria-hidden="true" />,
  },
};

/** The section's notes (amber, info, ok); children are text. */
export function AINote({
  tone = 'warn',
  children,
  ...rest
}: { tone?: Tone; children: React.ReactNode } & Record<`data-${string}`, string | undefined>) {
  return (
    <div {...rest} data-tone={tone} className={cn('flex gap-2 rounded-md border px-3 py-2 text-sm text-text', TONE[tone].box)}>
      {TONE[tone].icon}
      <div className="min-w-0 [overflow-wrap:anywhere]">{children}</div>
    </div>
  );
}

/** The AI pages a change restarts (used_by with restarts), each once. */
const restartingOf = (p?: ProviderView) => [...new Set((p?.used_by || []).filter((u) => u.restarts).map((u) => u.instance))];

function RestartNote({ ids }: { ids: string[] }) {
  const one = ids.length === 1;
  return (
    <AINote data-ai-prov-restarts="">
      Saving a change restarts{' '}
      {ids.map((id, i) => (
        <React.Fragment key={id}>
          {i ? ', ' : ''}
          <Mono className="text-xs">{id}</Mono>
        </React.Fragment>
      ))}{' '}
      {one
        ? '(the AI page that selects it): it reads its providers and keys at start.'
        : '(the AI pages that select it): they read their providers and keys at start.'}
    </AINote>
  );
}

export interface ProviderSheetProps {
  /** The provider to edit; none: an add. */
  provider?: ProviderView;
  /** GET /api/ai/providers' kinds. */
  kinds: ProviderKindView[];
  /** The deep link's secret field: focused and flashed. */
  focusField?: string;
  onClose: () => void;
}

const sheetClass = (wide: boolean) =>
  cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[640px]!' : 'h-dvh max-h-dvh');

export function ProviderSheet(props: ProviderSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const busyRef = React.useRef(false);
  const { onClose } = props;
  // The element that opened it (Edit…, Add…): the focus goes back there.
  // The providers table may draw its rows again while the sheet is open
  // (a refetch), so an Edit… or Add… opener is found again by its hook.
  const [opener] = React.useState(() => {
    if (typeof document === 'undefined') return null;
    const el = document.activeElement as HTMLElement | null;
    const edit = el?.getAttribute('data-ai-prov-edit');
    const hook =
      edit != null
        ? `[data-ai-prov-edit="${CSS.escape(edit)}"]`
        : el?.hasAttribute('data-ai-prov-add')
          ? '[data-ai-prov-add]'
          : undefined;
    return { el, hook };
  });
  const back = () => {
    if (!opener) return null;
    if (opener.el && opener.el !== document.body && opener.el.isConnected) return opener.el;
    return opener.hook ? document.querySelector<HTMLElement>(opener.hook) : null;
  };
  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (o || busyRef.current) return;
        emptySecrets(document.getElementById('ai-modal-box'));
        onClose();
      }}
    >
      <SheetContent
        id="ai-modal"
        side={wide ? 'right' : 'bottom'}
        className={sheetClass(wide)}
        closeProps={{ 'data-ai-modal-close': '' }}
        // The sheet focuses its first field (or the deep link's) itself.
        onOpenAutoFocus={(e) => e.preventDefault()}
        onCloseAutoFocus={(e) => {
          const to = back();
          if (to) {
            e.preventDefault();
            to.focus();
          }
        }}
        onEscapeKeyDown={(e) => {
          if (busyRef.current) e.preventDefault();
        }}
        onInteractOutside={(e) => {
          if (busyRef.current) e.preventDefault();
        }}
      >
        <ProviderSheetBody {...props} busyRef={busyRef} />
      </SheetContent>
    </Sheet>
  );
}

function ProviderSheetBody({
  provider,
  kinds,
  focusField,
  onClose,
  busyRef,
}: ProviderSheetProps & { busyRef: React.MutableRefObject<boolean> }) {
  const canWrite = useCanWrite();
  const { submit, busy } = useProviderSubmit();
  const formRef = React.useRef<HTMLFormElement>(null);
  const boxRef = React.useRef<HTMLDivElement>(null);
  React.useEffect(() => {
    busyRef.current = busy;
  }, [busy, busyRef]);
  // An add becomes the new provider's edit once its definition saved.
  const [created, setCreated] = React.useState<ProviderView | undefined>();
  const p = provider ?? created;
  const editing = !!p;
  const offered = kinds.filter((k) => k.offered);
  const [kindName, setKindName] = React.useState(() => provider?.kind ?? offered[0]?.kind ?? '');
  const kind = kindOf(kinds, p ? p.kind : kindName);
  const [label, setLabel] = React.useState(provider?.label ?? '');
  const [errors, setErrors] = React.useState<Record<string, string>>({});
  const [outcome, setOutcome] = React.useState<SubmitOutcome | null>(null);
  const [statuses, setStatuses] = React.useState<Record<string, SecretView>>({});
  // The deep link's field is flashed from the first render, for FLASH_MS.
  const [flash, setFlash] = React.useState<string | undefined>(focusField);

  const close = React.useCallback(() => {
    if (busyRef.current) return;
    emptySecrets(boxRef.current);
    onClose();
  }, [onClose, busyRef]);

  // pagehide (and unmount): no secret left in an input.
  React.useEffect(() => {
    const box = boxRef.current;
    const hide = () => emptySecrets(box);
    window.addEventListener('pagehide', hide);
    return () => {
      window.removeEventListener('pagehide', hide);
      emptySecrets(box);
    };
  }, []);

  // The first focus: the deep link's secret (flashed), else Label or Name.
  React.useEffect(() => {
    const target = focusField ? document.getElementById(`ai-sec-${focusField}`) : null;
    if (target) {
      target.focus();
      const t = window.setTimeout(() => setFlash(undefined), FLASH_MS);
      return () => window.clearTimeout(t);
    }
    document.getElementById(provider ? 'ai-prov-label' : 'ai-prov-name')?.focus();
    return undefined;
    // Once, when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const onSubmit = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget;
    if (!canWrite || !kind) {
      // Read only: nothing is read and nothing is sent.
      emptySecrets(form);
      return;
    }
    setErrors({});
    setOutcome(null);
    const out = await submit(form, {
      kind,
      name: p?.name,
      onDefinition: setCreated,
      onSecret: (field, sv) => setStatuses((s) => ({ ...s, [field]: sv })),
    });
    if (out.kind === 'skipped') return;
    if (out.kind === 'invalid') setErrors(out.errors);
    if (out.kind === 'saved') {
      toast.success(`Model provider ${out.name} saved.${restartWords(out.restarts)}`);
      emptySecrets(form);
      onClose();
      return;
    }
    setOutcome(out);
  };

  const title = editing ? `Edit ${p.name}` : ADD_TITLE;
  const sub = editing ? (kind?.label ?? p.kind) : ADD_SUB;

  let body: React.ReactNode;
  if (!editing && !offered.length) {
    body = (
      <div className="space-y-4">
        <AINote data-ai-no-kind="">
          {NO_KIND_NOTE}{' '}
          <Link className="text-accent underline" href="/apps/?view=marketplace">
            Open the Marketplace
          </Link>
        </AINote>
        <div className="flex justify-end">
          <Button type="button" variant="outline" data-ai-modal-close="" onClick={close}>
            Close
          </Button>
        </div>
      </div>
    );
  } else if (!kind) {
    body = (
      <div className="space-y-4">
        <AINote>Unknown kind {p?.kind}.</AINote>
        <div className="flex justify-end">
          <Button type="button" variant="outline" data-ai-modal-close="" onClick={close}>
            Close
          </Button>
        </div>
      </div>
    );
  } else {
    const restarting = editing ? restartingOf(p) : [];
    const kindChoices = editing ? [kind] : offered;
    body = (
      <form
        id="ai-prov-form"
        ref={formRef}
        data-mode={editing ? 'edit' : 'add'}
        data-name={p?.name}
        autoComplete="off"
        className="flex min-w-0 flex-col gap-4"
        onSubmit={(e) => void onSubmit(e)}
      >
        <div className="space-y-1">
          <Label htmlFor="ai-prov-kind">Kind</Label>
          <select
            id="ai-prov-kind"
            name="kind"
            className={CONTROL}
            style={{ minHeight: 'var(--pc-touch)' }}
            value={kind.kind}
            disabled={editing}
            aria-describedby="ai-prov-kind-hint"
            onChange={(e) => {
              // The old kind's fields go: no typed secret stays behind.
              emptySecrets(formRef.current);
              setErrors({});
              setOutcome(null);
              setKindName(e.target.value);
            }}
          >
            {kindChoices.map((k) => (
              <option key={k.kind} value={k.kind}>
                {k.label}
              </option>
            ))}
          </select>
          <p id="ai-prov-kind-hint" className="text-xs text-text-muted">
            {editing ? KIND_HINT_EDIT : KIND_HINT_ADD}
          </p>
        </div>
        <div className="grid gap-4 md:grid-cols-2">
          <div className="space-y-1">
            <Label htmlFor="ai-prov-name">Name</Label>
            <Input
              id="ai-prov-name"
              name="name"
              className="font-mono"
              required
              pattern={NAME_PATTERN}
              maxLength={31}
              spellCheck={false}
              placeholder="e.g. ollama"
              defaultValue={p?.name ?? ''}
              readOnly={editing}
              aria-describedby="ai-prov-name-hint"
            />
            <p id="ai-prov-name-hint" className="text-xs text-text-muted">
              {NAME_HINT}
            </p>
          </div>
          <div className="space-y-1">
            <Label htmlFor="ai-prov-label">Label (shown to people)</Label>
            <Input
              id="ai-prov-label"
              name="label"
              required
              maxLength={64}
              value={label}
              onChange={(e) => setLabel(e.target.value)}
            />
          </div>
        </div>
        <AINote data-ai-egress="" tone={kind.egress === 'self_hosted' ? 'info' : 'warn'}>
          {egressText(label)}
        </AINote>
        <KindFields
          key={kind.kind}
          kind={kind}
          provider={p}
          errors={errors}
          readOnly={!canWrite}
          // Locked while a save runs: nothing can be typed that the running save would drop.
          locked={busy}
          statuses={statuses}
          flashField={flash}
        />
        {restarting.length ? <RestartNote ids={restarting} /> : null}
        <div id="ai-prov-result" aria-live="polite" className="space-y-2 empty:hidden">
          {busy ? (
            <p role="status" className="text-sm text-text-muted">
              Saving…
            </p>
          ) : null}
          <Outcome outcome={outcome} />
        </div>
        <div className="mt-auto flex flex-wrap justify-end gap-2">
          <Button type="button" variant="outline" data-ai-modal-close="" disabled={busy} onClick={close}>
            Cancel
          </Button>
          <Button write type="submit" disabled={busy}>
            {editing ? 'Save provider' : 'Add provider'}
          </Button>
        </div>
      </form>
    );
  }

  return (
    <>
      <SheetHeader className="pr-10 text-left">
        <SheetTitle className="[overflow-wrap:anywhere]">
          <span id="ai-modal-title">{title}</span>
        </SheetTitle>
        <SheetDescription className="[overflow-wrap:anywhere]">{sub}</SheetDescription>
      </SheetHeader>
      <div id="ai-modal-box" ref={boxRef} className="min-w-0">
        {body}
      </div>
    </>
  );
}

function Outcome({ outcome }: { outcome: SubmitOutcome | null }) {
  if (!outcome) return null;
  if (outcome.kind === 'invalid') {
    return outcome.hint ? <p className="text-sm text-text-muted">{TYPE_AGAIN}</p> : null;
  }
  if (outcome.kind === 'refused') {
    return (
      <>
        {outcome.refusal ? <ProviderRefusal refusal={outcome.refusal} /> : null}
        {outcome.hint ? (
          <p data-ai-prov-again="" className="text-sm text-text-muted">
            {NOTHING_SAVED}
          </p>
        ) : null}
      </>
    );
  }
  if (outcome.kind === 'partial') {
    return (
      <>
        <AINote tone="ok" data-ai-prov-saved="">
          Provider saved.{restartWords(outcome.restarts)}
        </AINote>
        {outcome.failures.map((f, i) => (
          <p key={i} role="alert" data-ai-prov-failed="" className="text-sm text-danger-text [overflow-wrap:anywhere]">
            {f}
          </p>
        ))}
        <p data-ai-prov-again="" className="text-sm text-text-muted">
          {outcome.failures.length === 1 ? 'Type the failed secret again.' : 'Type the failed secrets again.'}
        </p>
      </>
    );
  }
  return null;
}
