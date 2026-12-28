/**
 * Each export's size ceiling (check-dist.mjs): the total of every file
 * under dist/<app>/.
 *
 * The ceilings are the sizes measured at the cutover (Plan 11 Task 6,
 * 2026-12-27: hub 2,491,734 B, people 1,615,274 B, vpn 1,020,981 B) × 1.25,
 * rounded up to 100 KB (102,400 B). The Plan 1 baseline was about 2.1 MB
 * in total. Raise a ceiling on purpose, with the new measurement here.
 */

import { readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export const MAX_BYTES = Object.freeze({ hub: 31 * 102400, people: 20 * 102400, vpn: 13 * 102400 });

/** The problem with an export of `bytes` bytes ('' = fine); an app without a ceiling fails. */
export function sizeError(app, bytes) {
  const max = Object.hasOwn(MAX_BYTES, app) ? MAX_BYTES[app] : undefined;
  if (!Number.isInteger(max) || max <= 0) return `${app}: no size ceiling in MAX_BYTES (dist-size.mjs)`;
  if (bytes > max) return `${app}: the export is ${bytes} bytes, over its ceiling of ${max} (dist-size.mjs MAX_BYTES)`;
  return '';
}

/** The total size of every file under dir. */
export function dirBytes(dir) {
  let total = 0;
  for (const entry of readdirSync(dir)) {
    const fullPath = join(dir, entry);
    const stat = statSync(fullPath);
    total += stat.isDirectory() ? dirBytes(fullPath) : stat.size;
  }
  return total;
}
