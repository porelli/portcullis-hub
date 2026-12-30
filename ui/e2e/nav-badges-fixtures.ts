/**
 * The nav badges' e2e state (nav-badges.spec.ts): the test server's of
 * 2026-12-30, served over the fixture Hub's recorded files. The core
 * backup is local only, last run 27 Dec 16:29 (3 days: stale), offsite not
 * configured, no timer; no scheduled instance backups; the doctor has
 * notes only (0 problems, 0 warnings); Stalwart is wired and held (its
 * template changed with the morning's update batch). navCounts' doctor is
 * the 2 problems an old client kept from a read made while the hold was
 * live (mail_provider_refused and its stop): the Doctor page must replace
 * it with its own report's 0.
 */
import type { Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type {
  NavCounts,
  SettingsAttention,
  SettingsTabAttention,
} from "@portcullis/api";
import { REPO_ROOT } from "./fixtures-hub";
import { answer, on } from "./hub-settings-fixtures";
import { MAIL_STATUS } from "./hub-settings-mail-fixtures";

const rec = (n: string) =>
  JSON.parse(
    readFileSync(
      resolve(REPO_ROOT, "internal/httpapi/testdata/uismoke/next/hub", n),
      "utf8",
    ),
  );

export const LAST = "2026-12-27T16:29:38Z";
const tab = (): SettingsTabAttention => ({
  count: 0,
  tone: "",
  reasons: [],
  items: [],
});
export function navCounts(): NavCounts {
  const tabs = {} as SettingsAttention["tabs"];
  for (const k of [
    "signin",
    "network",
    "storage",
    "mail",
    "ai",
    "servers",
    "ssh",
    "sources",
  ] as const)
    tabs[k] = tab();
  tabs.mail = {
    count: 1,
    tone: "warn",
    reasons: ["the mail server's template change waits for confirmation"],
    items: [
      {
        key: "mail_held",
        tone: "warn",
        title:
          "The mail server's template changed since it was wired: mail runs held (no new passwords) until you confirm the change.",
        action:
          "Review the updated template and confirm it on the mail server's Mail tab.",
        href: "/apps/instance/?id=stalwart&tab=mail",
        link: "Review and confirm on its Mail tab",
        at: "2026-12-30T05:30:00Z",
      },
    ],
  };
  return {
    backups: {
      core_stale: true,
      core_overdue: false,
      skipped_schedules: 0,
      items: [
        {
          key: "core_backup",
          tone: "warn",
          title: "The last core backup is more than 26 hours old.",
          action:
            "Run ./portcullis backup on the server, and check its timer: ./portcullis backup schedule --systemd.",
          href: "/backups/?section=core",
          link: "Open the core backup",
          at: LAST,
        },
      ],
    },
    // The count read while the hold was live (mail_provider_refused and
    // its stop): kept by the old client after the hold was confirmed.
    doctor: { problems: 2, warnings: 0 },
    settings: { tabs, count: 1, tone: "warn" },
  };
}

/** The test server's reads of 2026-12-30 (navCounts' doctor: the old client's stale read). */
export async function routeServer(page: Page, nav: NavCounts = navCounts()) {
  await page.clock.setFixedTime(new Date("2026-12-30T19:50:00Z"));
  await page.route(on("/api/nav-counts"), (r) => answer(r, nav));
  await page.route(on("/api/backups/core"), (r) =>
    answer(r, {
      source: "textfile",
      local: {
        last_success: LAST,
        duration_s: 3561,
        size: 2082312192,
        stale: true,
      },
      offsite: null,
      destination: false,
      config_reported: true,
      next_run: null,
      config_at: LAST,
      error: "",
      stale: true,
      overdue: false,
    }),
  );
  await page.route(on("/api/backups/schedules"), (r) =>
    answer(r, [
      {
        server: "primary",
        name: "This server",
        state: "ready",
        schedule: { mode: "off", hour: 0, weekday: 0 },
        next_run: null,
        instances: 14,
        skipped: false,
      },
    ]),
  );
  const doc = rec("_api_doctor.json");
  doc.findings = doc.findings
    .filter((f: { severity: string }) => f.severity === "info")
    .map((f: object) => ({ ...f, muted: null }));
  doc.counts = { problem: 0, warning: 0, info: doc.findings.length };
  doc.muted = 0;
  await page.route(on("/api/doctor"), (r) =>
    r.request().method() === "GET" ? answer(r, doc) : r.fallback(),
  );
  const st = structuredClone(MAIL_STATUS) as typeof MAIL_STATUS;
  st.provider = {
    ...st.provider!,
    held: true,
    void: null,
    label: "Stalwart",
    instance: "stalwart",
    template: "stalwart",
    version: "1.1.0",
  };
  await page.route(on("/api/mail/status"), (r) =>
    r.request().method() === "GET" ? answer(r, st) : r.fallback(),
  );
}
