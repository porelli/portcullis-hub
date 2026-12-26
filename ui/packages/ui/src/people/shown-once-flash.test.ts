import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import {
  putShownOnce,
  takeShownOnce,
  SHOWN_ONCE_FLASH_MS,
} from "./shown-once-flash";

const BOX = {
  title: "Setup link for carol",
  value: "https://auth.example.org/setup?token=s3cr3t",
  meta: "Works once.",
};

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  sessionStorage.clear();
  localStorage.clear();
  history.replaceState(null, "", "/");
});

describe("shown-once flash", () => {
  it("taken once, dropped on pagehide and after 60 s", () => {
    expect(SHOWN_ONCE_FLASH_MS).toBe(60_000);

    // Taken once: the second take finds nothing.
    putShownOnce("carol", BOX);
    expect(takeShownOnce("carol")).toEqual(BOX);
    expect(takeShownOnce("carol")).toBeUndefined();
    // Only its own person.
    putShownOnce("carol", BOX);
    expect(takeShownOnce("dave")).toBeUndefined();
    // Nothing went to storage, the URL or the history state.
    expect(sessionStorage.length).toBe(0);
    expect(localStorage.length).toBe(0);
    expect(location.href).not.toContain("s3cr3t");
    expect(JSON.stringify(history.state ?? null)).not.toContain("s3cr3t");

    // pagehide drops every entry.
    putShownOnce("dave", { ...BOX, notes: ["Send it to dave yourself."] });
    window.dispatchEvent(new Event("pagehide"));
    expect(takeShownOnce("carol")).toBeUndefined();
    expect(takeShownOnce("dave")).toBeUndefined();

    // 60 s drops it; just before, it is still there.
    putShownOnce("carol", BOX);
    vi.advanceTimersByTime(59_999);
    putShownOnce("erin", BOX);
    vi.advanceTimersByTime(1);
    expect(takeShownOnce("carol")).toBeUndefined();
    expect(takeShownOnce("erin")).toEqual(BOX);

    // A second put for the same person replaces the first and restarts its 60 s.
    putShownOnce("carol", BOX);
    vi.advanceTimersByTime(30_000);
    putShownOnce("carol", { ...BOX, value: "second" });
    vi.advanceTimersByTime(30_000);
    expect(takeShownOnce("carol")?.value).toBe("second");
  });
});
