/** An https URL (http only on a plain-http page, the test harness), else ''. */
export function safeURL(u: unknown): string {
  const s = typeof u === 'string' ? u : '';
  if (/^https:\/\//i.test(s)) return s;
  if (/^http:\/\//i.test(s) && location.protocol === 'http:') return s;
  return '';
}
