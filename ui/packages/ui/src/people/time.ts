"use client";

/**
 * People dates, in the Hub's zone (session.time_zone, as Plan 4's
 * useHubTime), never the browser's. The one exception is the
 * impersonation lines, which are UTC (notes ambiguity 7). 9b, 9e and 9f use
 * these rather than helpers of their own.
 */
import * as React from "react";
import { useSession } from "../shell/session";
import { hubDate, formatHubHHMM } from "../lib/hub-time";

/**
 * "22 Dec" when its year in zone is nowMs's, "22 Dec 2025" otherwise; "—"
 * for none, an unreadable time or one before 2000 (Go's zero time).
 */
export function dayIn(
  iso: string | null | undefined,
  zone: string,
  nowMs: number,
): string {
  const d = hubDate(String(iso || ""), zone);
  if (d === "—") return d;
  const year = hubDate(new Date(nowMs).toISOString(), zone).split(" ")[2];
  const parts = d.split(" ");
  return parts[2] === year ? `${parts[0]} ${parts[1]}` : d;
}

/** The day formatter for the session's Hub zone (UTC when it has none). */
export function useDay(): (iso: string | null | undefined) => string {
  const zone = useSession().time_zone || "UTC";
  return React.useCallback(
    (iso: string | null | undefined) => dayIn(iso, zone, Date.now()),
    [zone],
  );
}

/** "10:02 UTC" (the impersonation lines only); "—" for none or an unreadable time. */
export function utcHHMM(iso: string | null | undefined): string {
  const s = String(iso || "");
  if (!s || isNaN(new Date(s).getTime())) return "—";
  return formatHubHHMM(s, "UTC") + " UTC";
}
