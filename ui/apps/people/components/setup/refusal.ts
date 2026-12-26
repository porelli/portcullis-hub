/** A refusal's words for an inline alert: the error's own text, never parsed. */
export function refusalText(err: unknown): string {
  if (err instanceof Error && err.message) return err.message;
  return 'Something went wrong. Try again.';
}
