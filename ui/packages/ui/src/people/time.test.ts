import * as React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";
import { SessionContext } from "../shell/session-context";
import { makeSession } from "../../test/session-fixture";
import { useDay, utcHHMM, dayIn } from "./time";

const oldTZ = process.env.TZ;

beforeEach(() => {
  // The browser is in Auckland; the Hub in Rome: only the Hub's zone counts.
  process.env.TZ = "Pacific/Auckland";
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-26T09:00:00Z"));
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  process.env.TZ = oldTZ;
});

function day(zone = "Europe/Rome") {
  const session = makeSession({ time_zone: zone });
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(SessionContext.Provider, { value: session }, children);
  return renderHook(() => useDay(), { wrapper }).result.current;
}

describe("people time", () => {
  it("day in the Hub zone, UTC lines", () => {
    expect(new Date("2026-12-22T12:00:00Z").getDate()).toBe(23); // Auckland's day, never used
    const d = day();
    // 13:00 in Rome, 01:00 the next day in Auckland.
    expect(d("2026-12-22T12:00:00Z")).toBe("22 Dec");
    // Rome's new year is 2026 already: this year, so no year.
    expect(d("2025-12-31T23:30:00Z")).toBe("1 Jan");
    expect(d("2025-06-01T10:00:00Z")).toBe("1 Jun 2025");
    // None or unreadable: —.
    expect(d(null)).toBe("—");
    expect(d(undefined)).toBe("—");
    expect(d("")).toBe("—");
    expect(d("not a time")).toBe("—");
    expect(d("0001-01-01T00:00:00Z")).toBe("—");
    // No zone: UTC.
    expect(day("")("2026-12-22T23:30:00Z")).toBe("22 Dec");
    // The year compared is now's in the Hub's zone.
    expect(
      dayIn(
        "2026-06-01T10:00:00Z",
        "Europe/Rome",
        Date.parse("2026-12-31T23:30:00Z"),
      ),
    ).toBe("1 Jun 2026");

    // The impersonation lines: UTC, whatever the zones.
    expect(utcHHMM("2026-12-22T10:02:59Z")).toBe("10:02 UTC");
    expect(utcHHMM("2026-12-22T23:30:00+01:00")).toBe("22:30 UTC");
    expect(utcHHMM("")).toBe("—");
    expect(utcHHMM("nope")).toBe("—");
    expect(utcHHMM(null)).toBe("—");
  });
});
