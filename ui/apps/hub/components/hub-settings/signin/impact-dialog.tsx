'use client';

/**
 * Settings → Sign-in's ask-the-Hub-first dialog (the old impactHtml,
 * web/signin.js). The controls' err slots are <SignInErr> (signin-err.tsx).
 *
 * - askImpact({imp, key, title, applyLabel}): opens Plan 2's confirm()
 *   (danger: the red apply button; Cancel has the focus) with
 *   <ImpactDialog> as its body; resolves true once approved. The dialog
 *   is data-signin-impact, its buttons data-signin-action="impact-apply"
 *   / "impact-cancel". Titles: "Switch off <label>?", "Make <name> the
 *   default?", "Use <name> for <page>?"; applyLabel "Switch off anyway"
 *   for a method, "Apply anyway" otherwise.
 * - <ImpactDialog imp confirmKey>: the body, in data-signin-confirm="<key>":
 *   "<n> people would no longer be able to sign in:" (n counts each
 *   blocked person once, over every app, never clipped), one item per app
 *   "**Jellyfin**: **bob** (password only) · **dave** (password only)"
 *   clipped at LIST_MAX with "· and N more"; with unknown, "Who this
 *   change blocks isn't known: <unknown>" and "Applying it anyway is
 *   allowed."; then "Nothing changes until you apply.".
 *
 * The cards hand askImpact to useGuarded(askImpact) (lib/ never reaches
 * into components/).
 *
 * Every name, reason and app name is a text node.
 */
import * as React from 'react';
import type { AffectedApp, SignInImpact } from '@portcullis/api';
import { confirm } from '@portcullis/ui';
import { LIST_MAX, blockedParts, plural } from '../../../lib/hub-settings/signin/model';
import type { AskImpact } from '../../../lib/hub-settings/signin/guarded';

/**
 * Below md the dialog is a bottom sheet (the same classes as Plan 6's
 * dialogs; there is no shared constant in lib/ or packages/ui, and the
 * Settings code doesn't reach into components/ssh for one).
 */
const PHONE_SHEET =
  'max-md:top-auto! max-md:bottom-0 max-md:left-0! max-md:max-w-none! max-md:translate-x-0! max-md:translate-y-0! max-md:rounded-b-none';

/** Everyone the impact blocks, each person once. */
export function blockedCount(imp: SignInImpact): number {
  const users = new Set<string>();
  for (const a of imp.affected || []) for (const b of a.blocked || []) users.add(b.user);
  return users.size;
}

function AppLine({ a }: { a: AffectedApp }) {
  const { shown, more } = blockedParts(a.blocked, LIST_MAX);
  return (
    <li>
      <b>{a.name}</b>:{' '}
      {shown.map((b, i) => (
        <React.Fragment key={i}>
          {i > 0 ? ' · ' : null}
          <b>{b.user}</b> ({b.why})
        </React.Fragment>
      ))}
      {more > 0 ? ` · and ${more} more` : null}
    </li>
  );
}

export function ImpactDialog({ imp, confirmKey }: { imp: SignInImpact; confirmKey: string }) {
  const n = blockedCount(imp);
  const apps = (imp.affected || []).filter((a) => (a.blocked || []).length > 0);
  return (
    <div data-signin-confirm={confirmKey} className="space-y-2 text-sm text-text">
      {n > 0 ? (
        <>
          <p>{plural(n, 'person', 'people')} would no longer be able to sign in:</p>
          <ul className="max-h-64 list-disc space-y-1 overflow-y-auto break-words pl-5">
            {apps.map((a, i) => (
              <AppLine key={`${i}:${a.kind}:${a.instance}`} a={a} />
            ))}
          </ul>
        </>
      ) : null}
      {imp.unknown ? (
        <>
          <p className="break-words">Who this change blocks isn&apos;t known: {imp.unknown}</p>
          <p className="text-text-muted">Applying it anyway is allowed.</p>
        </>
      ) : null}
      <p className="text-text-muted">Nothing changes until you apply.</p>
    </div>
  );
}

export type { AskImpact };

/** The who-it-blocks dialog; true once approved (nothing is applied here). */
export function askImpact({ imp, key, title, applyLabel }: AskImpact): Promise<boolean> {
  return confirm({
    title,
    body: <ImpactDialog imp={imp} confirmKey={key} />,
    confirmLabel: applyLabel,
    danger: true,
    // A bottom sheet below md that scrolls inside itself (Review Focus 5).
    className: `max-h-[90dvh] overflow-y-auto ${PHONE_SHEET}`,
    hooks: { dialog: 'signin-impact', approve: 'signin-action=impact-apply', cancel: 'signin-action=impact-cancel' },
  });
}
