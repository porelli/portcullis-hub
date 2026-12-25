/**
 * <Score tenths>: "4.0 / 5" with its bar beside it (the mockups' score5):
 * the bar's tone is scoreTone's lo / mid / hi, never shown without the
 * number (data-tone carries it for tests and styles).
 */
import { cn } from '@portcullis/ui';
import { scoreText, scoreTone } from '../../../lib/hub-settings/signin/model';

const TONE = { lo: 'bg-danger', mid: 'bg-warn', hi: 'bg-success' } as const;

export function Score({ tenths }: { tenths: number }) {
  const t = Math.max(0, Math.min(50, tenths | 0));
  const tone = scoreTone(t);
  return (
    <span className="inline-flex items-center gap-2 whitespace-nowrap tabular-nums">
      <span>{scoreText({ tenths: t })}</span>
      <span aria-hidden="true" data-tone={tone} className="inline-block h-1.5 w-12 overflow-hidden rounded-full bg-surface-2">
        <span className={cn('block h-full rounded-full', TONE[tone])} style={{ width: `${t * 2}%` }} />
      </span>
    </span>
  );
}
