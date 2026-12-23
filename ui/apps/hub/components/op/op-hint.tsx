'use client';

/**
 * <OpHint record instance onLeave>: an operation's actionable hint
 * (contract §11.7), as text that wraps. Only a hint with a structured
 * `hint_action` gets *Open Settings* (data-open-ports="<id>"; the old UI
 * gave every hint the button):
 * - `ports` leaves (onLeave: the sheet or dialog closes), opens the
 *   instance's Settings tab and scrolls to and flashes its Host ports
 *   section ([data-ports]) once it is drawn;
 * - `settings` leaves and opens the Settings tab.
 * It navigates through the leave guard (useGuardedNavigate). Without an
 * instance (a batch's inline details) the hint is text only.
 */
import * as React from 'react';
import type { HintAction, OpRecord } from '@portcullis/api';
import { Button } from '@portcullis/ui';
import { useGuardedNavigate } from '../instance/leave-guard';
import { instanceHref } from '../../lib/updates/format';

/** How long Open Settings waits for the Host ports section to be drawn. */
const REVEAL_WAIT_MS = 5000;
const REVEAL_STEP_MS = 100;

/**
 * Scrolls to the first element matching selector once it is in the page
 * (polled, up to REVEAL_WAIT_MS) and flashes it (data-opt-flash, as the
 * Settings tab's ?opt= does). Not tied to a component: the hint that asked
 * is gone by then.
 */
export function revealWhenShown(selector: string): void {
  const started = Date.now();
  const tick = () => {
    const el = document.querySelector<HTMLElement>(selector);
    if (el) {
      el.scrollIntoView?.({ behavior: 'smooth', block: 'start' });
      el.setAttribute('data-opt-flash', '');
      window.setTimeout(() => el.removeAttribute('data-opt-flash'), 2500);
      return;
    }
    if (Date.now() - started < REVEAL_WAIT_MS) window.setTimeout(tick, REVEAL_STEP_MS);
  };
  window.setTimeout(tick, 0);
}

function OpenSettings({ instance, action, onLeave }: { instance: string; action: HintAction; onLeave?: () => void }) {
  const navigate = useGuardedNavigate();
  const open = () => {
    // The leave guard answers first: Stay keeps the sheet (or dialog) open and flashes nothing.
    void navigate(instanceHref(instance, 'settings')).then((left) => {
      if (!left) return;
      onLeave?.();
      if (action === 'ports') revealWhenShown('[data-ports]');
    });
  };
  return (
    <Button variant="outline" size="lg" className="mt-2 px-4" data-open-ports={instance} onClick={open}>
      Open Settings
    </Button>
  );
}

export interface OpHintProps {
  record: Pick<OpRecord, 'hint' | 'hint_action'>;
  /** The instance Open Settings opens; without it the hint is text only. */
  instance?: string;
  /** Called first by Open Settings: the sheet or dialog closes. */
  onLeave?: () => void;
}

export function OpHint({ record, instance, onLeave }: OpHintProps) {
  const hint = (record.hint ?? '').trim();
  if (!hint) return null;
  const action = record.hint_action === 'ports' || record.hint_action === 'settings' ? record.hint_action : undefined;
  return (
    <div data-op-hint="" className="text-sm text-text-muted">
      <p className="[overflow-wrap:anywhere]">{hint}</p>
      {instance && action && <OpenSettings instance={instance} action={action} onLeave={onLeave} />}
    </div>
  );
}
