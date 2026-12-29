'use client';

/**
 * <FindingCard f> (data-dr-fp, data-dr-token; the old web/doctor.js card(),
 * the Plan 5 mockup's doctor.html): the severity badge and the title
 * (data-dr-title), the why and the fix text, the facts line (Apps as links
 * to their pages, Folders by name, Paths in mono), the partial-scan note,
 * the op note (data-dr-op: an operation runs on what it concerns — Show
 * progress for an instance's, else a link to its page; the severity stays),
 * who muted it, when (Hub time) and why, then the action row as drawn:
 * - one button per fixes entry (data-dr-fix, its label), unless muted: the
 *   first teal, the others outlined (ruling R12);
 * - Explain (data-dr-explain, aria-expanded), toggling <ol data-dr-steps>;
 * - "Dismiss <user>…" per dismiss entry (data-dr-dismiss, data-dr-dis-*);
 * - the finding's link (data-dr-link, linkOf);
 * - Mute… (data-dr-mute) or Unmute (data-dr-unmute) at the far right.
 * On the phone every button wraps to full width.
 *
 * data-dr-panel holds the open fix or mute panel: the page owns which one
 * is open (panel, onPanel) and passes its content as children;
 * data-dr-open names it (the fix kind, or "mute"), and the fix buttons and
 * Mute… point aria-controls at it. error is a refused Unmute; unmuting
 * turns Unmute off while its DELETE runs. A gone card (kept for its fix's
 * op) has no action row and no steps. Every server string goes
 * through mdNodes or is a text node.
 */
import * as React from 'react';
import Link from 'next/link';
import type { DoctorFinding } from '@portcullis/api';
import { Badge, Button, Mono, cn } from '@portcullis/ui';
import { mdNodes } from '../../lib/doctor/md';
import { COUNT_WORDS, factsParts, linkOf, opNote, type Severity } from '../../lib/doctor/model';
import { useHubTime } from '../../lib/time/hub-time';

/** The one open panel on the page: a fix of a finding, or its mute form. */
type DoctorDismiss = NonNullable<DoctorFinding['dismiss']>[number];

export type DoctorPanel = { fp: string; kind: 'fix'; fix: string } | { fp: string; kind: 'mute' };

const TONE: Record<Severity, 'danger' | 'warn' | 'info'> = { problem: 'danger', warning: 'warn', info: 'info' };
const EDGE: Record<Severity, string> = {
  problem: 'border-l-danger',
  warning: 'border-l-warn',
  info: 'border-l-info',
};

/** Every action: full width on the phone, as drawn. */
const ACT = 'max-sm:w-full';

/** Body text on the warn tint: warn-text (amber-700) on bg-warn/10 is only 4.2:1 in the light theme. */
export const WARN_NOTE = 'rounded-md border border-warn/60 bg-warn/10 px-3 py-2 text-sm text-text';

export interface FindingCardProps {
  f: DoctorFinding;
  folderNames: Record<string, string>;
  /** Instance id → its name, for the Apps links' titles. */
  appNames?: Record<string, string>;
  /** The page's open panel when it is this card's, else null. */
  panel: DoctorPanel | null;
  /** Opens a panel of this card (null: closes it). */
  onPanel: (p: DoctorPanel | null) => void;
  /** Unmute and Dismiss (Task 8). */
  onUnmute?: (f: DoctorFinding) => void;
  onDismiss?: (f: DoctorFinding, d: DoctorDismiss) => void;
  /** A refused Unmute (shown under the action row, role=alert). */
  error?: string;
  /** Its Unmute's DELETE runs: Unmute is off (a second one would 404 and audit a failure). */
  unmuting?: boolean;
  /** A kept card (its finding left the report): no action row, only its panel. */
  gone?: boolean;
  /** Opens an instance operation's progress (the op note's Show progress). */
  onShowOp?: (instance: string, opId: string) => void;
  /** The open panel's content, in data-dr-panel. */
  children?: React.ReactNode;
}

export function FindingCard({
  f,
  folderNames,
  appNames,
  panel,
  onPanel,
  onUnmute,
  onDismiss,
  error,
  unmuting,
  gone,
  onShowOp,
  children,
}: FindingCardProps) {
  const time = useHubTime();
  const [explain, setExplain] = React.useState(false);
  const stepsId = React.useId();
  const titleId = React.useId();
  const panelId = React.useId();
  const steps = f.steps || [];
  const link = linkOf(f);
  const open = panel && panel.fp === f.fp ? panel : null;
  const openFix = open?.kind === 'fix' ? open.fix : null;
  const toggle = (p: DoctorPanel) =>
    onPanel(open && open.kind === p.kind && (p.kind === 'mute' || openFix === p.fix) ? null : p);

  return (
    <article
      data-dr-fp={f.fp}
      data-dr-token={f.token || ''}
      aria-labelledby={titleId}
      className={cn(
        'space-y-2 rounded-lg border border-l-4 border-border bg-surface p-4 transition-shadow',
        f.muted ? 'border-l-border' : EDGE[f.severity],
        // A link to this finding rings it (useDoctorFocus sets data-flash).
        'data-[flash]:ring-2 data-[flash]:ring-accent data-[flash]:ring-offset-2'
      )}
    >
      <div className="flex flex-wrap items-start gap-2">
        <Badge data-dr-sev-badge="" variant={f.muted ? 'secondary' : TONE[f.severity]} className="shrink-0">
          {COUNT_WORDS[f.severity][0]}
        </Badge>
        <div id={titleId} data-dr-title="" className="min-w-0 flex-1 font-medium [overflow-wrap:anywhere]">
          {mdNodes(f.title)}
        </div>
      </div>
      {f.why && <p className="text-sm [overflow-wrap:anywhere]">{mdNodes(f.why)}</p>}
      {f.fix_text && <p className="text-sm text-text-muted [overflow-wrap:anywhere]">{mdNodes(f.fix_text)}</p>}
      <Facts f={f} folderNames={folderNames} appNames={appNames} />
      {f.partial && <div className={WARN_NOTE}>Based on a partial disk scan: the real counts can be higher.</div>}
      <OpNote f={f} onShowOp={onShowOp} />
      {f.muted && (
        <p data-dr-muted-by="" className="text-sm text-text-muted [overflow-wrap:anywhere]">
          Muted by {f.muted.actor} on {time.dateTime(f.muted.at)}: “{f.muted.reason}”
        </p>
      )}
      {!gone && (
        <div data-dr-actions="" className="flex flex-wrap items-center gap-2 pt-1">
          {!f.muted &&
            (f.fixes || []).map((x, i) => (
              <Button
                key={x.kind}
                write
                type="button"
                size="sm"
                // Ruling R12: the first fix is teal, every further one an outline, as drawn.
                variant={i === 0 ? 'default' : 'outline'}
                data-dr-fix={x.kind}
                aria-expanded={openFix === x.kind}
                aria-controls={panelId}
                className={ACT}
                onClick={() => toggle({ fp: f.fp, kind: 'fix', fix: x.kind })}
              >
                {x.label}
              </Button>
            ))}
          {steps.length > 0 && (
            <Button
              type="button"
              size="sm"
              variant="outline"
              data-dr-explain=""
              aria-expanded={explain}
              aria-controls={stepsId}
              className={ACT}
              onClick={() => setExplain((v) => !v)}
            >
              Explain
            </Button>
          )}
          {(f.dismiss || []).map((d) => (
            <Button
              key={`${d.instance}/${d.companion}/${d.user}`}
              write
              type="button"
              size="sm"
              variant="outline"
              data-dr-dismiss=""
              data-dr-dis-inst={d.instance}
              data-dr-dis-comp={d.companion}
              data-dr-dis-user={d.user}
              className={cn(ACT, 'border-danger/50 text-danger-text')}
              onClick={() => onDismiss?.(f, d)}
            >
              Dismiss {d.user}…
            </Button>
          ))}
          {link && (
            <Button asChild size="sm" variant="outline" className={ACT}>
              <Link data-dr-link="" href={link.href}>
                {link.label}
              </Link>
            </Button>
          )}
          <span aria-hidden="true" className="hidden flex-1 sm:block" />
          {f.muted ? (
            <Button
              write
              type="button"
              size="sm"
              variant="ghost"
              data-dr-unmute=""
              disabled={unmuting}
              className={ACT}
              onClick={() => onUnmute?.(f)}
            >
              Unmute
            </Button>
          ) : (
            <Button
              write
              type="button"
              size="sm"
              variant="ghost"
              data-dr-mute=""
              aria-expanded={open?.kind === 'mute'}
              aria-controls={panelId}
              className={ACT}
              onClick={() => toggle({ fp: f.fp, kind: 'mute' })}
            >
              Mute…
            </Button>
          )}
        </div>
      )}
      {!gone && steps.length > 0 && (
        <ol id={stepsId} data-dr-steps="" hidden={!explain} className="list-decimal space-y-1 pl-6 text-sm">
          {steps.map((s, i) => (
            <li key={i}>{mdNodes(s)}</li>
          ))}
        </ol>
      )}
      {error && (
        <div role="alert" className="rounded-md border border-danger/40 bg-danger/10 px-3 py-2 text-sm">
          {error}
        </div>
      )}
      <div id={panelId} data-dr-panel="" data-dr-open={open ? (open.kind === 'fix' ? open.fix : 'mute') : undefined}>
        {open ? children : null}
      </div>
    </article>
  );
}

/** The op note: an operation runs on what f concerns (op_in_progress), and where to follow it. */
function OpNote({ f, onShowOp }: { f: DoctorFinding; onShowOp?: (instance: string, opId: string) => void }) {
  const textId = React.useId();
  const note = opNote(f.op_in_progress);
  if (!note) return null;
  const a = note.action;
  return (
    <div
      data-dr-op={f.op_in_progress!.id}
      className="flex flex-wrap items-center gap-2 rounded-md border border-info/50 bg-info/10 px-3 py-2 text-sm text-text"
    >
      <span id={textId} className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        {note.text}
      </span>
      {a?.kind === 'progress' && onShowOp && (
        <Button
          type="button"
          size="sm"
          variant="outline"
          aria-describedby={textId}
          className={ACT}
          onClick={() => onShowOp(a.key, a.opId)}
        >
          Show progress
        </Button>
      )}
      {a?.kind === 'open' && (
        <Button asChild size="sm" variant="outline" className={ACT}>
          <Link href={a.href} aria-describedby={textId}>
            Show the operation
          </Link>
        </Button>
      )}
    </div>
  );
}

/** "Apps: <links> · Folders: <names> · Paths: <mono>", the empty parts left out. */
function Facts({
  f,
  folderNames,
  appNames,
}: {
  f: DoctorFinding;
  folderNames: Record<string, string>;
  appNames?: Record<string, string>;
}) {
  const parts = factsParts(f, folderNames);
  if (!parts.length) return null;
  return (
    <div data-dr-facts="" className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-text-muted">
      {parts.map((p) => (
        <span key={p.kind} className="min-w-0 [overflow-wrap:anywhere]">
          {p.kind === 'apps' && (
            <>
              Apps:{' '}
              {p.items.map((id, i) => (
                <React.Fragment key={id}>
                  {i > 0 && ', '}
                  <Link
                    href={`/apps/instance/?id=${encodeURIComponent(id)}`}
                    title={appNames?.[id]}
                    className="font-mono text-text underline underline-offset-2"
                  >
                    {id}
                  </Link>
                </React.Fragment>
              ))}
            </>
          )}
          {p.kind === 'folders' && <>Folders: {p.items.join(', ')}</>}
          {p.kind === 'paths' && (
            <>
              Paths:{' '}
              {p.items.map((path, i) => (
                <React.Fragment key={path}>
                  {i > 0 && ', '}
                  <Mono>{path}</Mono>
                </React.Fragment>
              ))}
            </>
          )}
        </span>
      ))}
    </div>
  );
}
