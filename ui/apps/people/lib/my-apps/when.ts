'use client';

/**
 * My apps' dates: days from 9.0's useDay ("3 Dec", "3 Dec 2025" outside
 * the current year, "—" for none), in the Hub's zone, and Plan 4's ago
 * words. No date helper of its own.
 */
import * as React from 'react';
import type { MyAIConnection } from '@portcullis/api';
import { agoWords, useDay } from '@portcullis/ui';

export type Day = (iso: string | null | undefined) => string;

export interface Ago {
  ago: (iso: string) => string;
}

/** "connected 2 Dec · last used 14 minutes ago · until 2 Jan" (only the parts it has). */
export function connWords(
  c: Pick<MyAIConnection, 'consented_at' | 'last_used_at' | 'expires_at'>,
  day: Day,
  hub: Ago
): string {
  const parts: string[] = [];
  if (c.consented_at) parts.push('connected ' + day(c.consented_at));
  if (c.last_used_at) parts.push('last used ' + hub.ago(c.last_used_at));
  if (c.expires_at) parts.push('until ' + day(c.expires_at));
  return parts.join(' · ');
}

/** The day formatter and the ago words, for the session's Hub zone. */
export function useWhen(): { day: Day; hub: Ago } {
  const day = useDay();
  const hub = React.useMemo<Ago>(() => ({ ago: (iso: string) => agoWords(iso, Date.now()) }), []);
  return { day, hub };
}
