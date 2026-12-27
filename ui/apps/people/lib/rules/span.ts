/**
 * A rule parse error's span (contract §9.7: column and end, 1-based UTF-8
 * byte columns) as string indices, clamped to the text.
 */

const enc = new TextEncoder();

/** The string index of 1-based byte column col (the old byteColToIndex). */
export function byteColToIndex(text: string, col: number): number {
  let bytes = 0;
  let i = 0;
  for (const ch of text) {
    if (bytes >= col - 1) return i;
    bytes += enc.encode(ch).length;
    i += ch.length;
  }
  return text.length;
}

/**
 * The [start, end) indices of the span column..end: end missing, 0 or not
 * after column marks one character; both clamped to the text, and an
 * empty span at the text's end stays empty (an EOF error).
 */
export function errorRange(text: string, column: number, end?: number): { start: number; end: number } {
  const col = Number.isFinite(column) && column > 0 ? Math.floor(column) : 1;
  const start = Math.min(byteColToIndex(text, col), text.length);
  let stop: number;
  if (end && Number.isFinite(end) && end > col) stop = byteColToIndex(text, Math.floor(end));
  else stop = start + (start < text.length ? Array.from(text.slice(start))[0]!.length : 0);
  stop = Math.max(start, Math.min(stop, text.length));
  return { start, end: stop };
}
