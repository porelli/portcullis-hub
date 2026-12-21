'use client';

/**
 * useQueryParam(name): one query-string value of the current URL, or null
 * when it is missing or empty. Routes carry ids as query parameters
 * (`/apps/instance/?id=nextcloud&tab=backups`: spec "IDs are runtime data").
 *
 * It reads next/navigation's useSearchParams, so under `output: 'export'`
 * the component using it must sit inside a <Suspense> boundary: the export
 * pre-renders the fallback and the browser renders the real content.
 */
import { useSearchParams } from 'next/navigation';

export function useQueryParam(name: string): string | null {
  const value = useSearchParams().get(name);
  return value ? value : null;
}
