import type { ImagePull } from '@portcullis/api';

export type ImageLine = {
  ref: string;
  text: string;
  tone: 'muted' | 'warn' | 'danger' | 'default';
  percent?: number;
};

/**
 * megabytes: formats bytes as MB, matching Go's megabytes function.
 * One decimal under 10 MB, otherwise rounded to nearest MB.
 */
function megabytes(done: number, total: number): string {
  if (total < 10_000_000) {
    return `${(done / 1e6).toFixed(1)} of ${(total / 1e6).toFixed(1)} MB`;
  }
  const doneRounded = Math.floor((done + 500_000) / 1_000_000);
  const totalRounded = Math.floor((total + 500_000) / 1_000_000);
  return `${doneRounded} of ${totalRounded} MB`;
}

/**
 * imageLine: formats an ImagePull into display parts.
 * Returns ref, text, tone, and optional percent for the progress bar.
 */
export function imageLine(i: ImagePull): ImageLine {
  const result: ImageLine = {
    ref: i.ref,
    text: '',
    tone: 'default',
  };

  switch (i.state) {
    case 'pulling':
      if (i.sized && i.total > 0) {
        result.text = megabytes(i.done, i.total);
        result.tone = 'default';
        result.percent = (i.done / i.total) * 100;
      } else {
        result.text = 'starting';
        result.tone = 'muted';
      }
      break;
    case 'done':
      result.text = 'done';
      result.tone = 'default';
      break;
    case 'waiting':
      result.text = 'waiting';
      result.tone = 'muted';
      break;
    case 'backoff':
      result.text = 'waiting for the worker';
      result.tone = 'warn';
      break;
    case 'failed':
      result.text = 'failed';
      result.tone = 'danger';
      break;
    case 'cancelled':
      result.text = 'cancelled';
      result.tone = 'muted';
      break;
    case 'left':
      result.text = 'left to compose';
      result.tone = 'muted';
      break;
    default:
      // Unknown state: show raw value, muted
      result.text = i.state;
      result.tone = 'muted';
  }

  return result;
}
