'use client';

/**
 * <DeliveriesStrip deliveries retrying error onRetry>: the Settings tab's
 * deliveries (data-ps-strip), the old settings.js stripHtml as the mockup
 * draws it: "Deliveries · a run is queued (settings saved)" with *Retry*
 * (data-action="retry", primary while a unit failed; "Retrying…" while
 * it runs), then one line per unit (data-unit="<unit>", by unit name):
 * what it is (unitLabel), its result ("last applied: 3 shares", "failed:
 * …", SKIP_TEXT) and its time. A refused retry shows inline under the
 * head (role="alert"), never a toast.
 */
import * as React from 'react';
import { CheckCircle2, Circle, XCircle } from 'lucide-react';
import type { SettingsPanel, UnitResult } from '@portcullis/api';
import { Button, Mono } from '@portcullis/ui';
import { shortDate } from '../../lib/instance/format';
import { SKIP_TEXT } from '../../lib/settings/values';

export type DeliveryStatus = SettingsPanel['deliveries'];

/** A unit's name as the strip says it (the old unitLabel, verbatim). */
export function unitLabel(u: string): string {
  const kind = u.split(':')[0];
  const name = u.slice(u.indexOf(':') + 1);
  switch (kind) {
    case 'env':
      return name === 'values' ? 'Environment values written empty' : 'Environment (.env, read when the app starts)';
    case 'file':
      return 'Data file ' + name;
    case 'hook':
      return 'Hook ' + name;
    case 'claim':
      return 'Sign-in claim ' + name;
    case 'headers':
      return 'Request headers';
    case 'reload':
      return 'Reload';
    case 'restart':
      return 'Restart';
    case 'delivery':
      return 'Delivery';
  }
  return u;
}

/** A unit's result: failed, skipped (SKIP_TEXT) or last applied. */
export function unitResult(u: UnitResult): { kind: 'failed' | 'skipped' | 'ok'; text: string } {
  if (u.error) return { kind: 'failed', text: 'failed: ' + u.error };
  if (u.skipped) return { kind: 'skipped', text: SKIP_TEXT[u.skipped] || 'skipped: ' + u.skipped };
  return { kind: 'ok', text: 'last applied' + (u.message ? ': ' + u.message : '') };
}

export interface DeliveriesStripProps {
  deliveries: DeliveryStatus | undefined;
  /** A retry in flight. */
  retrying?: boolean;
  /** The refused retry's words ('' / undefined for none). */
  error?: string;
  onRetry: () => void;
  /** The section's id (the section strip's link). */
  id?: string;
}

export function DeliveriesStrip({ deliveries, retrying, error, onRetry, id }: DeliveriesStripProps) {
  const d = deliveries || { units: {}, pending: false };
  const units = Object.values(d.units || {}).sort((a, b) => a.unit.localeCompare(b.unit));
  const failed = units.some((u) => u.error);
  return (
    <section id={id} data-ps-strip="" aria-labelledby={id ? id + '-h' : undefined} className="min-w-0 scroll-mt-4 rounded-lg border border-border bg-surface p-4">
      <h2 id={id ? id + '-h' : undefined} className="flex flex-wrap items-center gap-x-2 gap-y-2 text-base font-semibold">
        <span>Deliveries</span>
        {d.pending && (
          <span className="text-sm font-normal text-text-muted">
            · a run is queued{d.trigger ? ' (' + d.trigger + ')' : ''}
          </span>
        )}
        <span className="flex-1" />
        <Button write type="button" variant={failed ? 'default' : 'outline'} size="sm" data-action="retry" disabled={!!retrying} onClick={onRetry}>
          {retrying ? 'Retrying…' : 'Retry'}
        </Button>
      </h2>
      {error && (
        <p role="alert" data-ps-strip-error="" className="mt-2 text-sm text-danger-text">
          {error}
        </p>
      )}
      {!units.length ? (
        <p className="mt-2 text-sm text-text-muted">Nothing delivered yet.</p>
      ) : (
        <ul className="mt-2 flex flex-col">
          {units.map((u) => {
            const r = unitResult(u);
            return (
              <li
                key={u.unit}
                data-unit={u.unit}
                data-unit-state={r.kind}
                className="grid min-w-0 grid-cols-[18px_minmax(0,1fr)] items-center gap-x-3 gap-y-0.5 border-b border-border/50 py-1.5 text-sm last:border-b-0 md:grid-cols-[18px_minmax(0,260px)_minmax(0,1fr)_auto]"
              >
                <span aria-hidden="true">
                  {r.kind === 'ok' ? (
                    <CheckCircle2 className="h-4 w-4 text-success" />
                  ) : r.kind === 'failed' ? (
                    <XCircle className="h-4 w-4 text-danger-text" />
                  ) : (
                    <Circle className="h-4 w-4 text-text-muted" />
                  )}
                </span>
                <span className="min-w-0 break-words">{unitLabel(u.unit)}</span>
                <span className={'col-start-2 min-w-0 break-words md:col-start-auto ' + (r.kind === 'failed' ? 'text-danger-text' : 'text-text-muted')}>
                  {r.text}
                </span>
                <Mono className="col-start-2 text-xs text-text-muted md:col-start-auto">{u.at ? shortDate(u.at) : ''}</Mono>
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}
