'use client';

/** The People card's legend (notes choice 6): each mark's icon and word, and what it means. */
import { MARK_LEGEND, type Mark } from '../../lib/groups/rows';
import { MarkTag } from './parts';

const MEANS: Partial<Record<Mark, string>> = {
  rule: 'in while they match',
  hand: 'in until the entry ends or is removed',
  kept_out: 'out while the entry lasts',
  ending: 'has an end date',
  pending: 'picked below, not added yet',
};

export function MarkLegend() {
  return (
    <dl aria-label="Legend" className="pd-gp-legend flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
      {MARK_LEGEND.map((m) => (
        <div key={m} className="flex items-center gap-1">
          <dt>
            <MarkTag mark={m} />
          </dt>
          <dd>{MEANS[m]}</dd>
        </div>
      ))}
    </dl>
  );
}
