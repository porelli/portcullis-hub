/**
 * The instance page (Plan 3b) in every project ({chromium, webkit,
 * firefox} × {phone 390×844, desktop 1440×900}) and both themes, against
 * the fixture Hub with the scenarios of instance-fixtures.ts: the Overview
 * (the header, the cards; at 390 px Containers first and the tab strip
 * scrolling sideways), the old #apps/<id>/<tab> and #apps/<id>/delete
 * links, the leave guard by a sidebar link and by the browser's Back
 * (Review Focus 2), the logs' long and markup-looking lines (Review Focus
 * 4), the server move's typed confirm, a refused hostname change (Review
 * Focus 3), an instance deleted elsewhere while its page is open (Review
 * Focus 1) and impersonation (Review Focus 5). The helpers' guard fails
 * any test on a console error or CSP violation.
 */
import type { Locator, Page } from "@playwright/test";
import { allowFailedLoad, readRecorded } from "./apps-fixtures";
import { HUB_URL, LONG_PORTAL_NAME } from "./fixtures-hub";
import {
  expect,
  expectNoA11yViolations,
  expectNoHorizontalScroll,
  settle,
  test,
} from "./helpers";
import {
  FAMILY,
  FAMILY_NAME,
  HOSTS_REFUSAL,
  HTML_LINE,
  LONG_LINE,
  MISSING_ID,
  MOVE_OP_ID,
  RECORDED_INSTANCE,
  routeInstance,
} from "./instance-fixtures";

const READ_ONLY = "Read-only while impersonating";
const OFFICE_HOST = "family-office.example.org";
const DRAFT_HOST = "office.example.net";
const DRAFT_LABEL = "Family archive";

/** How many times the page read nextcloud-family's logs. */
const logReads = (page: Page) =>
  page.evaluate(
    (id) =>
      performance
        .getEntriesByType("resource")
        .filter((e) => e.name.includes(`/api/templates/logs/${id}`)).length,
    FAMILY,
  );
const PAGE = `apps/instance/?id=${FAMILY}`;

const isPhone = (page: Page) => (page.viewportSize()?.width ?? 0) < 768;

/** The shell is up (the session read) and the instance page's header shows. */
async function openPage(page: Page, path = PAGE) {
  await page.goto(new URL(path, HUB_URL).href);
  await expect(
    page.locator("header").getByText(LONG_PORTAL_NAME),
  ).toBeVisible();
  await expect(page.locator("[data-page-head] h1")).toBeVisible();
}

/** The page's URL now: path and query. */
const here = (page: Page) => {
  const u = new URL(page.url());
  return u.pathname + u.search;
};

/** The progress sheet (the dialog with the sheet's footer). */
const sheetOf = (page: Page) =>
  page
    .getByRole("dialog")
    .filter({ has: page.locator("[data-opp-close], [data-opp-stop-cancel]") });

/** A write control: disabled, with the read-only reason next to it. */
async function expectReadOnly(control: Locator) {
  await expect(control).toBeDisabled();
  await expect(
    control.locator("xpath=ancestor::*[@data-write-blocked][1]"),
  ).toContainText(READ_ONLY);
}

/** The sidebar's Apps link (the drawer's at phone size: opened first). */
async function appsNavLink(page: Page): Promise<Locator> {
  if (isPhone(page)) {
    await page.getByRole("button", { name: "Open navigation" }).click();
    return page.locator("#pc-nav-drawer #apps-tab");
  }
  return page.locator("#pc-sidebar #apps-tab");
}

/** The relative luminance (0 black … 1 white) of an element's background, read through a canvas (any CSS colour syntax). */
const backgroundLuminance = (el: Locator) =>
  el.evaluate((e) => {
    const c = document.createElement("canvas");
    c.width = c.height = 1;
    const ctx = c.getContext("2d")!;
    ctx.fillStyle = getComputedStyle(e).backgroundColor;
    ctx.fillRect(0, 0, 1, 1);
    const [r, g, b] = Array.from(ctx.getImageData(0, 0, 1, 1).data).map((v) => {
      const s = v / 255;
      return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!;
  });

test("the recorded answers are the shared fixtures", () => {
  for (const [name, want] of Object.entries(RECORDED_INSTANCE))
    expect(readRecorded(name), name).toEqual(want);
});

for (const theme of ["dark", "light"] as const) {
  test.describe(`${theme} theme`, () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(
        (t) => window.localStorage.setItem("pc-theme", t),
        theme,
      );
    });

    test("overview", async ({ page }) => {
      await routeInstance(page, "running");
      await openPage(page);
      await expect(page.locator("html")).toHaveAttribute("data-theme", theme);

      // The header: crumbs, the name h1, the mono id, the main address, the status and the actions.
      const head = page.locator("[data-page-head]");
      await expect(
        head.getByRole("navigation", { name: "Breadcrumb" }),
      ).toContainText("Apps / Nextcloud");
      await expect(head.locator("h1")).toHaveText(FAMILY_NAME);
      await expect(head.getByText(FAMILY, { exact: true })).toBeVisible();
      await expect(
        head.locator('[data-inst-host="family.example.org"]'),
      ).toHaveAttribute("href", "https://family.example.org");
      await expect(head.locator(`[data-inst-toggle=${FAMILY}]`)).toHaveText(
        "Disable",
      );
      // The notices: the doctor's one unmuted finding.
      await expect(page.locator(`#doctor-line-${FAMILY}`)).toContainText(
        "the office container keeps restarting",
      );

      // The cards, each with its data.
      const card = (k: string) => page.locator(`[data-overview-card=${k}]`);
      await expect(card("instance").locator("#pg-label")).toHaveValue("Family");
      await expect(
        card("instance").locator("[data-compose-project]"),
      ).toContainText(`pc-${FAMILY}`);
      await expect(card("addresses").locator("#host-nextcloud")).toBeVisible();
      await expect(card("addresses").locator("#host-office")).toBeVisible();
      await expect(card("containers").locator("[data-ctr]")).toHaveCount(5);
      await expect(card("containers")).toContainText("restarting (3 times)");
      await expect(
        page.locator("#inst-lastop [data-lastop-line]"),
      ).toContainText("enable");
      await expect(page.locator("#inst-lastop")).toContainText(
        "Newest backup: nextcloud-family/2026-12-22T0300.tar.zst",
      );
      await expect(card("server").locator("[data-srv-move-to]")).toBeVisible();
      await expect(card("signin-notes")).toContainText(
        "People sign in with Portcullis",
      );
      await expect(
        card("danger-zone").locator("[data-page-tab-go=delete]"),
      ).toBeEnabled();
      await expect(page.locator("[data-ptab=overview]")).toHaveAttribute(
        "aria-current",
        "page",
      );

      if (isPhone(page)) {
        // One column, Containers first; the tab strip scrolls sideways, the page never.
        await expect(
          page.locator("[data-overview] > [data-overview-card]").first(),
        ).toHaveAttribute("data-overview-card", "containers");
        const strip = page.locator("[data-tab-scroll]");
        expect(await strip.evaluate((e) => e.scrollWidth > e.clientWidth)).toBe(
          true,
        );
        await strip.evaluate((e) => e.scrollBy({ left: 200 }));
        await expect
          .poll(() => strip.evaluate((e) => e.scrollLeft))
          .toBeGreaterThan(0);
      } else {
        await expect(page.locator("[data-overview-col]")).toHaveCount(2);
        await expect(
          page
            .locator("[data-overview-col]")
            .first()
            .locator("[data-overview-card]")
            .first(),
        ).toHaveAttribute("data-overview-card", "instance");
      }
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test("old hashes #apps/nextcloud-family/logs and #apps/nextcloud-family/delete", async ({
      page,
    }) => {
      await routeInstance(page, "running");
      // The Hub's root first, its link prefetches done, then each old link's hash.
      await page.goto(HUB_URL);
      await expect(
        page.locator("header").getByText(LONG_PORTAL_NAME),
      ).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#apps/${FAMILY}/logs`);
      await page.waitForURL(
        (u) =>
          u.pathname === "/apps/instance/" &&
          u.searchParams.get("tab") === "logs",
      );
      expect(new URL(page.url()).searchParams.get("id")).toBe(FAMILY);
      await expect(page.locator("[data-ipane=logs]")).toBeVisible();
      await expect(page.locator("[data-ptab=logs]")).toHaveAttribute(
        "aria-current",
        "page",
      );
      await expect(page.locator("[data-log-lines]")).toContainText(
        "checkpoint complete",
      );
      await expectNoHorizontalScroll(page);

      await settle(page);
      await page.goto(HUB_URL);
      await expect(
        page.locator("header").getByText(LONG_PORTAL_NAME),
      ).toBeVisible();
      await settle(page);
      await page.goto(`${HUB_URL}#apps/${FAMILY}/delete`);
      await page.waitForURL(
        (u) =>
          u.pathname === "/apps/instance/" &&
          u.searchParams.get("tab") === "delete",
      );
      // delete isn't a tab: Overview, with the delete dialog over it.
      await expect(page.locator("[data-ipane=overview]")).toBeVisible();
      await expect(
        page.getByRole("dialog", { name: `Delete ${FAMILY_NAME}?` }),
      ).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test("leave guard: a sidebar link and the browser Back ask first", async ({
      page,
    }) => {
      await routeInstance(page, "running");
      // The Logs tab first, then Overview by the tab strip (a client-side
      // move, so the browser's Back is a popstate in the same document).
      await openPage(page, `${PAGE}&tab=logs`);
      const logsUrl = here(page);
      await page.locator("[data-ptab=overview]").click();
      await page.waitForURL(
        (u) =>
          !u.searchParams.has("tab") ||
          u.searchParams.get("tab") === "overview",
      );
      const url = here(page);
      const leave = page.getByRole("dialog", { name: `Leave ${FAMILY_NAME}?` });
      const stay = leave.getByRole("button", { name: "Stay" });

      // A hostname draft asks too; set back, it no longer does.
      const host = page.locator("#host-office");
      await expect(host).toHaveValue(OFFICE_HOST);
      await host.fill(DRAFT_HOST);
      await (await appsNavLink(page)).click();
      await expect(leave).toBeVisible();
      await stay.click();
      await expect(leave).toBeHidden();
      if (isPhone(page)) await page.keyboard.press("Escape");
      await expect(host).toHaveValue(DRAFT_HOST);
      await host.fill(OFFICE_HOST);

      // The label (Review Focus 2, ruling R18).
      const draft = page.locator("#pg-label");
      await expect(draft).toHaveValue("Family");
      await draft.fill(DRAFT_LABEL);

      // A sidebar link: the dialog, Stay focused; Stay keeps the URL and the draft.
      await (await appsNavLink(page)).click();
      await expect(leave).toBeVisible();
      await expect(leave).toContainText("Its unsaved changes are lost.");
      await expect(stay).toBeFocused();
      await expectNoA11yViolations(page);
      await stay.click();
      await expect(leave).toBeHidden();
      if (isPhone(page)) await page.keyboard.press("Escape");
      expect(here(page)).toBe(url);
      await expect(draft).toHaveValue(DRAFT_LABEL);
      await expectNoHorizontalScroll(page);

      // The browser's Back: the dialog again; Stay keeps the URL and the draft.
      await page.goBack({ waitUntil: "commit" }).catch(() => null);
      await expect(leave).toBeVisible();
      await expect(stay).toBeFocused();
      await stay.click();
      await expect(leave).toBeHidden();
      await expect.poll(() => here(page)).toBe(url);
      await expect(draft).toHaveValue(DRAFT_LABEL);

      // Back again, and Leave goes.
      await page.goBack({ waitUntil: "commit" }).catch(() => null);
      await expect(leave).toBeVisible();
      await leave.getByRole("button", { name: "Leave" }).click();
      await expect.poll(() => here(page)).toBe(logsUrl);
      await expect(page.locator("[data-ipane=logs]")).toBeVisible();
      await expect(page.locator("#pg-label")).toHaveCount(0);
      await expectNoHorizontalScroll(page);
    });

    test("leave guard: from the Apps list, the browser Back asks first", async ({
      page,
    }) => {
      await routeInstance(page, "running");
      // The main entry route: the Apps list, then the instance's row link
      // (a client-side move, so Back is a popstate in the same document).
      await page.goto(new URL("apps/", HUB_URL).href);
      await expect(
        page.locator("header").getByText(LONG_PORTAL_NAME),
      ).toBeVisible();
      const appsUrl = here(page);
      await page
        .locator(`#apps-root [data-inst-line=${FAMILY}]`)
        .getByRole("link", { name: FAMILY_NAME, exact: true })
        .click();
      await page.waitForURL(
        (u) =>
          u.pathname === "/apps/instance/" &&
          u.searchParams.get("id") === FAMILY,
      );
      await expect(page.locator("[data-page-head] h1")).toHaveText(FAMILY_NAME);
      const url = here(page);
      // Still the same document: the row link moved client-side.
      expect(
        await page.evaluate(
          () => performance.getEntriesByType("navigation").length,
        ),
      ).toBe(1);
      expect(
        await page.evaluate(
          () =>
            new URL(
              (
                performance.getEntriesByType(
                  "navigation",
                )[0] as PerformanceNavigationTiming
              ).name,
            ).pathname,
        ),
      ).toBe("/apps/");

      const draft = page.locator("#pg-label");
      await expect(draft).toHaveValue("Family");
      await draft.fill(DRAFT_LABEL);
      const leave = page.getByRole("dialog", { name: `Leave ${FAMILY_NAME}?` });
      const stay = leave.getByRole("button", { name: "Stay" });

      // Back: the styled dialog, Stay focused; Stay keeps the URL and the draft.
      await page.goBack({ waitUntil: "commit" }).catch(() => null);
      await expect(leave).toBeVisible();
      await expect(leave).toContainText("Its unsaved changes are lost.");
      await expect(stay).toBeFocused();
      await expectNoA11yViolations(page);
      await stay.click();
      await expect(leave).toBeHidden();
      await expect.poll(() => here(page)).toBe(url);
      await expect(draft).toHaveValue(DRAFT_LABEL);
      await expectNoHorizontalScroll(page);

      // Back again, and Leave goes to the Apps list.
      await page.goBack({ waitUntil: "commit" }).catch(() => null);
      await expect(leave).toBeVisible();
      await leave.getByRole("button", { name: "Leave" }).click();
      await expect.poll(() => here(page)).toBe(appsUrl);
      await expect(
        page.locator("#apps-root [data-inst-line]").first(),
      ).toBeVisible();
    });

    test("logs: a 5000-character line and a markup-looking one stay text", async ({
      page,
    }) => {
      const routes = await routeInstance(page, "running");
      await routes.longLogs();
      await openPage(page, `${PAGE}&tab=logs`);
      const viewer = page.locator("[data-log-lines]");
      await expect(viewer).toContainText("-long-line");
      expect(LONG_LINE).toHaveLength(5000);

      // The markup-looking line is its characters, never elements.
      await expect(viewer).toContainText(HTML_LINE);
      await expect(viewer.locator("img, b, script")).toHaveCount(0);

      // Wraps on the phone, scrolls inside the viewer on desktop; the page never scrolls sideways.
      const scrolls = await viewer.evaluate(
        (e) => e.scrollWidth > e.clientWidth + 1,
      );
      expect(scrolls).toBe(!isPhone(page));
      await expectNoHorizontalScroll(page);

      // The viewer is dark in both themes.
      expect(await backgroundLuminance(viewer)).toBeLessThan(0.05);

      // Refresh reads again.
      const before = await logReads(page);
      await page.locator("[data-log-reload]").click();
      await expect.poll(() => logReads(page)).toBeGreaterThan(before);
      await expectNoA11yViolations(page);
    });

    test("a failed last operation: the banner, and first on the Logs tab", async ({
      page,
    }) => {
      await routeInstance(page, "failed");
      await openPage(page);
      const banner = page.locator(
        `#op-banner-${FAMILY}[data-op-banner=failed]`,
      );
      await expect(banner).toContainText("Last restart failed");
      await expect(banner).toContainText(
        "office: container exited with code 1.",
      );
      await banner.locator(`[data-op-details=${FAMILY}]`).click();
      await page.waitForURL((u) => u.searchParams.get("tab") === "logs");
      await expect(page.locator("[data-log-lastop]")).toContainText(
        "office: container exited with code 1",
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test("a delete stopped part-way: the notice opens Delete", async ({
      page,
    }) => {
      await routeInstance(page, "deleting");
      await openPage(page);
      const notice = page.locator("[data-inst-notice=deleting]");
      await expect(notice).toContainText("A delete stopped part-way");
      await notice.locator("[data-page-tab-go=delete]").click();
      await expect(
        page.getByRole("dialog", { name: `Delete ${FAMILY_NAME}?` }),
      ).toBeVisible();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test("server move: the plain confirm, Cancel focused, Move posts", async ({
      page,
    }) => {
      const routes = await routeInstance(page, "running");
      await openPage(page);
      const box = page.locator("[data-srv-inst-box]");
      await expect(box.locator("[data-srv-move-to]")).toHaveValue("nas-garage");
      await box.locator("[data-srv-iact=move]").click();
      const dialog = page.getByRole("dialog", {
        name: `Move ${FAMILY} to nas-garage?`,
      });
      await expect(dialog).toBeVisible();
      await expect(dialog).toContainText(
        `It stops, is backed up, restored on nas-garage and started there`,
      );
      await expect(dialog).toContainText(
        `Its old copy is kept, stopped, for 7 days.`,
      );
      // Plain confirm: no typed field.
      await expect(page.locator("#cf-typed")).toHaveCount(0);
      // Cancel is focused.
      await expect(
        dialog.getByRole("button", { name: "Cancel" }),
      ).toBeFocused();
      const approve = page.locator("#cf-approve");
      await expect(approve).toBeEnabled();
      await expect(approve).toHaveText("Move");
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      expect(routes.sent).toEqual([]);
      await approve.click();
      await expect
        .poll(() => routes.sent)
        .toEqual([
          {
            method: "POST",
            path: `/api/instances/${FAMILY}/move`,
            body: { server: "nas-garage" },
          },
        ]);
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText("Back up the instance");
      await expect
        .poll(() =>
          page.evaluate(() =>
            performance.getEntriesByType("resource").map((e) => e.name),
          ),
        )
        .toContainEqual(
          expect.stringContaining(
            `/api/instances/${FAMILY}/op?op_id=${MOVE_OP_ID}`,
          ),
        );
      await expectNoHorizontalScroll(page);
    });

    test("a refused hostname change shows under the editor and keeps the values", async ({
      page,
      pageErrors,
    }) => {
      const routes = await routeInstance(page, "refused");
      await openPage(page);
      const host = page.locator("#host-office");
      await host.fill("family.example.org");
      await page.locator('[data-inst-save-hosts="1"]').click();
      await expect(
        page.locator("#inst-hosts-result").getByRole("alert"),
      ).toHaveText(HOSTS_REFUSAL);
      await expect(host).toHaveValue("family.example.org");
      await expect(page.locator("[data-sonner-toast]")).toHaveCount(0);
      expect(routes.sent.map((s) => `${s.method} ${s.path}`)).toEqual([
        `PUT /api/instances/${FAMILY}/hosts`,
      ]);
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      allowFailedLoad(pageErrors, 409);
    });

    test("an unknown id says so", async ({ page }) => {
      await routeInstance(page, "missing");
      await page.goto(new URL(`apps/instance/?id=${MISSING_ID}`, HUB_URL).href);
      await expect(
        page.locator("header").getByText(LONG_PORTAL_NAME),
      ).toBeVisible();
      await expect(page.locator("[data-missing-page=unknown] h1")).toHaveText(
        `There is no instance ${MISSING_ID}.`,
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
    });

    test("deleted mid-view: the missing page, never a trap", async ({
      page,
    }) => {
      await page.clock.install();
      const routes = await routeInstance(page, "deleted-mid-view");
      await openPage(page);
      // Dirty (guarded) drafts: the label and a hostname.
      await page.locator("#pg-label").fill(DRAFT_LABEL);
      await page.locator("#host-office").fill(DRAFT_HOST);
      const reads = routes.instanceReads();
      routes.deleteElsewhere();
      // The next poll (15 s) lacks it.
      await page.clock.fastForward(16_000);
      await expect.poll(() => routes.instanceReads()).toBeGreaterThan(reads);
      const missing = page.locator("[data-missing-page=unknown]");
      await expect(missing.locator("h1")).toHaveText(
        `There is no instance ${FAMILY}.`,
      );
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);
      // Back to Apps goes, with no dialog.
      await missing.getByRole("link", { name: "Back to Apps" }).click();
      await page.waitForURL((u) => u.pathname === "/apps/");
      await expect(page.getByRole("dialog")).toHaveCount(0);
      await expect(
        page.locator("#apps-root [data-inst-line]").first(),
      ).toBeVisible();
    });

    test("impersonating: every write is read-only, the reads still work", async ({
      page,
    }) => {
      const routes = await routeInstance(page, "impersonating");
      await openPage(page);
      await expect(page.locator("#pc-imp-banner")).toBeVisible();

      // Review Focus 5: Save label, Save hostnames, Fill hostnames, Move…,
      // Undo / Remove the old copy / Lift, Disable, Delete instance….
      await expectReadOnly(page.locator("[data-pg-label-save]"));
      await page.locator("#host-office").fill("office-2.example.org");
      await expectReadOnly(page.locator('[data-inst-save-hosts="1"]'));
      await expectReadOnly(page.locator('[data-inst-fill="1"]'));
      // Back to the saved value: no draft (the tab switches below aren't asked about).
      await page.locator("#host-office").fill(OFFICE_HOST);
      for (const act of ["move", "undo", "leftover", "lift"])
        await expectReadOnly(page.locator(`[data-srv-iact=${act}]`));
      await expectReadOnly(page.locator(`[data-inst-toggle=${FAMILY}]`));
      await expect(page.locator(`[data-inst-toggle=${FAMILY}]`)).toHaveText(
        "Disable",
      );
      await expectReadOnly(
        page.locator(
          "[data-overview-card=danger-zone] [data-page-tab-go=delete]",
        ),
      );

      // Back up now and Delete instance… in the ⋯ menu.
      await page
        .getByRole("button", { name: `More actions for ${FAMILY_NAME}` })
        .click();
      const menu = page.getByRole("menu");
      for (const name of ["Back up now", "Delete instance…"]) {
        const item = menu.getByRole("menuitem", {
          name: new RegExp("^" + name),
        });
        await expect(item).toHaveAttribute("aria-disabled", "true");
        await expect(item).toContainText(READ_ONLY);
      }
      await page.keyboard.press("Escape");
      await expect(menu).toBeHidden();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // Show progress still works (a restart is running).
      await page
        .locator(`#op-banner-${FAMILY} [data-op-show=${FAMILY}]`)
        .click();
      const sheet = sheetOf(page);
      await expect(sheet).toBeVisible();
      await expect(sheet).toContainText("Stop the containers");
      await page.keyboard.press("Escape");
      await expect(sheet).toBeHidden();

      // The tabs still work: Groups (Create missing groups read-only), Access (Save access… read-only), Logs (Refresh works).
      await page.locator("[data-ptab=groups]").click();
      await expect(page.locator("[data-ipane=groups]")).toBeVisible();
      await expectReadOnly(page.locator(`[data-pg-create-groups=${FAMILY}]`));
      await expectNoHorizontalScroll(page);
      await page.locator("[data-ptab=access]").click();
      await expect(page.locator("[data-ipane=access]")).toBeVisible();
      await expectReadOnly(page.locator(`[data-reach-save=${FAMILY}]`));
      await expectNoHorizontalScroll(page);
      await page.locator("[data-ptab=logs]").click();
      await expect(page.locator("[data-log-lines]")).toContainText(
        "checkpoint complete",
      );
      const reload = page.locator("[data-log-reload]");
      await expect(reload).toBeEnabled();
      const before = await logReads(page);
      await reload.click();
      await expect.poll(() => logReads(page)).toBeGreaterThan(before);
      await expect(reload).toBeEnabled();
      await expectNoHorizontalScroll(page);
      await expectNoA11yViolations(page);

      // gitea is orphaned: Forget… is read-only (a full load: no guard in the way).
      await openPage(page, "apps/instance/?id=gitea");
      await expectReadOnly(page.locator("[data-srv-iact=forget]"));
      await expectNoHorizontalScroll(page);

      // vaultwarden is stopped: Enable is read-only.
      await openPage(page, "apps/instance/?id=vaultwarden");
      await expect(page.locator("[data-inst-toggle=vaultwarden]")).toHaveText(
        "Enable",
      );
      await expectReadOnly(page.locator("[data-inst-toggle=vaultwarden]"));

      // immich's delete stopped part-way: the notice's open Delete opens the
      // delete dialog (reading it works); its approve stays read-only even
      // with the id typed (nothing it can write).
      await openPage(page, "apps/instance/?id=immich");
      await page
        .locator("[data-inst-notice=deleting] [data-page-tab-go=delete]")
        .click();
      const del = page.getByRole("dialog", { name: "Delete immich?" });
      await expect(del).toBeVisible();
      await del.locator("#cf-typed").fill("immich");
      await expectReadOnly(del.locator("#cf-approve"));
      await del.getByRole("button", { name: "Cancel" }).click();
      await expect(del).toBeHidden();
      await expectNoHorizontalScroll(page);

      // Nothing was written (every write to /api/ is recorded, answered or not).
      expect(routes.sent).toEqual([]);
    });
  });
}
