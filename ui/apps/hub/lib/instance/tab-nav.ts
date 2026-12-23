'use client';

/**
 * useTabNav: navigate to a tab on the current instance page (for buttons
 * with data-page-tab-go="<tab>", e.g. "who is in it" → groups).
 */
import { useRouter } from 'next/navigation';
import { instanceHref } from '../updates/format';

export function useTabNav(id: string): (tab: string) => void {
  const router = useRouter();
  return (tab: string) => {
    router.push(instanceHref(id, tab));
  };
}
