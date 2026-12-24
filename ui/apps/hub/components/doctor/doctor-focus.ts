'use client';

/**
 * useDoctorFocus(report, act): a link to one finding (doctorFindingHref,
 * /doctor/?fp=<fp>[&fix=<kind>|&fix=1]; the old data-doctor-fp /
 * data-doctor-fix, doctor.js applyFocus). Once the report has loaded, and
 * once per link:
 * - a muted finding's fold opens (its <details>; onToggle tells the page);
 * - its card is scrolled to and rung (data-flash) for FLASH_MS; a card
 *   the page's filters hide is revealed first (act.reveal), then rung;
 * - fix naming one of its fixes' kinds (fix=1: its first) opens that
 *   fix's panel (act.openPanel); a muted finding offers no fix;
 * - a finding that is gone gets GONE_NOTE (act.gone) in data-dr-scan-result.
 *
 * The ring is the card's own DOM attribute, as the old applyFocus set its
 * class: React never renders data-flash, so a re-render keeps it.
 */
import * as React from 'react';
import type { DoctorReport } from '@portcullis/api';
import { useQueryParam } from '@portcullis/ui';
import type { DoctorPanel } from './finding-card';

export const FLASH_MS = 2500;
export const GONE_NOTE = 'That finding is gone: what produced it changed since.';

export interface FocusActions {
  openPanel: (p: DoctorPanel) => void;
  gone: (note: string) => void;
  /**
   * The card isn't drawn: clear what hides it (the ?instance= app filter,
   * a severity chip). true: something changed, ring it once it is drawn.
   */
  reveal?: (fp: string) => boolean;
}

/** Scrolls to fp's card, opens its muted fold and rings it; false when it isn't drawn. */
function ring(fp: string, timer: React.RefObject<ReturnType<typeof setTimeout> | undefined>): boolean {
  const card = document.querySelector<HTMLElement>(`[data-dr-fp="${CSS.escape(fp)}"]`);
  if (!card) return false;
  const fold = card.closest('details');
  if (fold) fold.open = true;
  card.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  card.setAttribute('data-flash', '');
  clearTimeout(timer.current);
  timer.current = setTimeout(() => card.removeAttribute('data-flash'), FLASH_MS);
  return true;
}

/** The fix kind a link opens: fix=1 the first, else one the finding offers, else none. */
export function focusFix(kinds: string[], fix: string | null): string | undefined {
  if (!fix) return undefined;
  if (fix === '1') return kinds[0];
  return kinds.includes(fix) ? fix : undefined;
}

export function useDoctorFocus(report: DoctorReport | undefined, act: FocusActions): void {
  const fp = useQueryParam('fp');
  const fix = useQueryParam('fix');
  const handled = React.useRef<string | null>(null);
  const timer = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  /** A card revealed by clearing a filter, rung once it is drawn. */
  const pending = React.useRef<string | null>(null);

  React.useEffect(() => {
    // Clearing a filter changes act (the page's filters are its deps): this runs again, the card drawn.
    if (pending.current) {
      const p = pending.current;
      pending.current = null;
      ring(p, timer);
      return;
    }
    const key = fp ? `${fp}\n${fix ?? ''}` : null;
    if (!report || !key || handled.current === key) return;
    handled.current = key;
    const f = (report.findings || []).find((x) => x.fp === fp);
    if (!f) {
      act.gone(GONE_NOTE);
      return;
    }
    const kind = focusFix(f.muted ? [] : (f.fixes || []).map((x) => x.kind), fix);
    if (kind) act.openPanel({ fp: f.fp, kind: 'fix', fix: kind });
    // Hidden by ?instance= (or a chip): the filter goes, then it rings. Never a silent link.
    if (!ring(f.fp, timer) && act.reveal?.(f.fp)) pending.current = f.fp;
  }, [report, fp, fix, act]);

  React.useEffect(() => () => clearTimeout(timer.current), []);
}
