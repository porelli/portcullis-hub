import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import {
  screen,
  cleanup,
  waitFor,
  within,
  fireEvent,
} from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { axe } from "vitest-axe";
import type { AsyncOp, InstanceView, ServersPage } from "@portcullis/api";
import {
  FreshAuthError,
  READ_ONLY_REASON,
  cancelFreshAuth,
  freshAuth,
} from "@portcullis/ui";
import { ServerCard } from "./server-card";
import { useInstances } from "../../../lib/apps/queries";
import { useServers } from "../../../lib/instance/queries";
import { AXE_RULES, stubWide } from "../../../test/test-render";
import {
  renderPage,
  servePage,
  type PageServe,
} from "../../../test/instance-render";
import {
  FAMILY,
  familyInstance,
  familyEnableOk,
  pageInstances,
  pageServers,
  primaryOnly,
  server,
} from "../../../test/fixtures/instance";
import {
  IMPERSONATING,
  json,
  makeSession,
} from "../../../../../packages/ui/test/session-fixture";

vi.mock("next/navigation", () => ({
  useSearchParams: () => new URLSearchParams(""),
  usePathname: () => "/apps/instance",
  useRouter: () => ({ push: () => {}, replace: () => {} }),
}));

vi.mock("@portcullis/ui", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@portcullis/ui")>()),
  freshAuth: vi.fn(),
  cancelFreshAuth: vi.fn(),
}));

const freshAuthMock = vi.mocked(freshAuth);
const cancelMock = vi.mocked(cancelFreshAuth);

const FRESH_AUTH = {
  authorize_url:
    "https://sso.example.test/realms/portcullis/protocol/openid-connect/auth",
  client_id: "hub-fresh-auth",
  redirect_uri: "https://hub.example.test/",
};
const PROOF = {
  code: "the-code",
  code_verifier: "the-verifier",
  nonce: "the-nonce",
};
const DAY = 24 * 3600 * 1000;
const BASE = `/api/instances/${FAMILY}`;

/** The primary and nas-garage, with the servers page's fresh-auth client. */
const servers: ServersPage = { ...pageServers, fresh_auth: FRESH_AUTH };
/** The primary, nas-garage and attic (a ready worker), for the move target list. */
const threeServers: ServersPage = {
  ...servers,
  servers: [
    ...servers.servers,
    server("attic", "attic", { data_free: 2.5e12 }),
  ],
};

const accepted = (op: string, opId: string): AsyncOp => ({
  op_id: opId,
  op,
  instance: FAMILY,
  poll: `${BASE}/op?op_id=${opId}`,
});

beforeEach(() => {
  stubWide(true);
  freshAuthMock.mockReset();
  cancelMock.mockReset();
  freshAuthMock.mockResolvedValue({ kind: "proof", proof: PROOF });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const q = <T extends HTMLElement = HTMLElement>(sel: string) =>
  document.querySelector<T>(sel);

function withFamily(o: Partial<InstanceView>): InstanceView[] {
  return pageInstances.map((i) =>
    i.id === FAMILY ? { ...familyInstance, ...o } : i,
  );
}

interface Serve {
  inst?: Partial<InstanceView>;
  servers?: ServersPage;
  routes?: PageServe["routes"];
  session?: ReturnType<typeof makeSession>;
}
function serve(o: Serve = {}) {
  return servePage({
    session: o.session,
    instances: withFamily(o.inst ?? {}),
    servers: o.servers ?? servers,
    routes: {
      [`GET ${BASE}/op`]: () =>
        json({
          ...familyEnableOk,
          op: "move",
          op_id: "op-move",
          running: true,
        }),
      ...o.routes,
    },
  });
}

/** The card as the Overview shows it: the instance from the list, the servers page. */
function Page() {
  const { data } = useInstances();
  const { data: srv } = useServers();
  const inst = (data || []).find((i) => i.id === FAMILY);
  return inst ? <ServerCard inst={inst} servers={srv} /> : null;
}

const box = () => q("[data-srv-inst-box]");
async function shown() {
  return waitFor(() => {
    const b = q("[data-srv-inst]");
    if (!b) throw new Error("no card");
    return b;
  });
}
const act = (a: string) => q<HTMLButtonElement>(`[data-srv-iact="${a}"]`);
async function typeId() {
  await userEvent.type(screen.getByLabelText(/to confirm/), FAMILY);
}
const dialog = () => screen.getByRole("dialog");

describe("<ServerCard>", () => {
  it("nothing with the primary alone", async () => {
    const sent = serve({ servers: primaryOnly });
    renderPage(<Page />);
    await waitFor(() =>
      expect(sent.some((s) => s.path === "/api/servers")).toBe(true),
    );
    await waitFor(() =>
      expect(sent.some((s) => s.path === "/api/instances")).toBe(true),
    );
    // Let both reads land.
    await new Promise((r) => setTimeout(r, 50));
    expect(box()).toBeNull();
  });

  it("move asks a plain confirm and opens the sheet", async () => {
    const sent = serve({
      servers: threeServers,
      routes: {
        [`POST ${BASE}/move`]: () => json(accepted("move", "op-move"), 202),
      },
    });
    const { container } = renderPage(<Page />);
    const card = await shown();
    expect(box()).toContainElement(card);
    expect(
      within(box()!).getByRole("heading", { name: "Server" }),
    ).toBeTruthy();
    const sel = q<HTMLSelectElement>("[data-srv-move-to]")!;
    // The other servers only (it runs on the primary): the mockup's "<name> (<kind>, <free> free)".
    expect([...sel.options].map((o) => [o.value, o.textContent])).toEqual([
      ["nas-garage", "nas-garage (worker, 410.0 GB free)"],
      ["attic", "attic (worker, 2.5 TB free)"],
    ]);
    expect(card).toHaveTextContent(
      "A move stops the app, backs it up, restores it on the other server and starts it there: it is down meanwhile. Folders must be unbound first.",
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    await userEvent.selectOptions(sel, "attic");
    await userEvent.click(act("move")!);
    expect(act("move")).toHaveTextContent("Move…");
    expect(
      within(dialog()).getByRole("heading", {
        name: `Move ${FAMILY} to attic?`,
      }),
    ).toBeTruthy();
    expect(dialog()).toHaveTextContent(
      `It stops, is backed up, restored on attic and started there: it's down meanwhile (It is down while it moves.). Its old copy is kept, stopped, for 7 days.`,
    );
    // Plain confirm: no typed field.
    expect(q("#cf-typed")).toBeNull();
    // Cancel is focused.
    await waitFor(() =>
      expect(
        within(dialog()).getByRole("button", { name: "Cancel" }),
      ).toHaveFocus(),
    );
    const approve = q<HTMLButtonElement>("#cf-approve")!;
    expect(approve).toHaveTextContent("Move");
    expect(approve).toBeEnabled();
    // Not red.
    expect(approve.className).not.toContain("danger");
    // Cancel posts nothing.
    await userEvent.click(
      within(dialog()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.filter((s) => s.method === "POST")).toEqual([]);
    // Move posts {server:''} for the primary.
    await userEvent.click(act("move")!);
    await userEvent.click(q("#cf-approve")!);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === "POST")).toEqual([
        {
          method: "POST",
          path: `${BASE}/move`,
          query: "",
          body: { server: "attic" },
        },
      ]),
    );
    // The sheet opens on the move's op.
    await waitFor(() =>
      expect(
        sent.some(
          (s) => s.path === `${BASE}/op` && s.query.includes("op_id=op-move"),
        ),
      ).toBe(true),
    );
    expect(freshAuthMock).not.toHaveBeenCalled();
    // The list is read again after the write.
    await waitFor(() =>
      expect(
        sent.filter((s) => s.path === "/api/instances").length,
      ).toBeGreaterThan(1),
    );
  });

  it("a refused move stays in the dialog", async () => {
    serve({
      routes: {
        [`POST ${BASE}/move`]: () =>
          json({ error: "unbind its folders first" }, 409),
      },
    });
    renderPage(<Page />);
    await shown();
    await userEvent.click(act("move")!);
    await userEvent.click(q("#cf-approve")!);
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "unbind its folders first",
    );
  });

  it("no move while it moves or is orphaned", async () => {
    serve({ inst: { state: "moving" } });
    renderPage(<Page />);
    await shown();
    expect(q("[data-srv-move-to]")).toBeNull();
    expect(act("move")).toBeNull();
  });

  it("undo within 7 days only; after: The 7 days to undo it are over", async () => {
    const at = new Date(Date.now() - 2 * DAY).toISOString();
    serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
    });
    renderPage(<Page />);
    const card = await shown();
    const undo = q("[data-srv-undo]")!;
    expect(card).toContainElement(undo);
    expect(undo).toHaveTextContent(
      /^Moved from the primary on .+\. Its old copy is kept, stopped, until 7 days after the move:/,
    );
    expect(undo).toHaveTextContent("(changes since the move are lost)");
    expect(act("undo")).toHaveTextContent("Undo move…");
    expect(act("leftover")).toHaveTextContent("Remove the old copy…");
    expect(act("leftover")!.className).toContain("danger");
    expect(undo).not.toHaveTextContent("The 7 days to undo it are over.");
    await userEvent.click(act("undo")!);
    expect(dialog()).toHaveTextContent(
      `Undo the move of ${FAMILY}? Changes since the move are lost. Type the instance id to confirm (a fresh sign-in follows):`,
    );
    cleanup();

    const old = new Date(Date.now() - 8 * DAY).toISOString();
    serve({
      inst: { server: "nas-garage", moved_from: { server: "attic", at: old } },
    });
    renderPage(<Page />);
    await shown();
    const over = q("[data-srv-undo]")!;
    expect(over).toHaveTextContent(
      /^Moved from attic on .+\. The 7 days to undo it are over\./,
    );
    expect(act("undo")).toBeNull();
    expect(act("leftover")).toBeTruthy();
  });

  it("undo and leftover start freshAuth inside the approve click", async () => {
    const at = new Date(Date.now() - DAY).toISOString();
    for (const a of ["undo", "leftover"] as const) {
      let started = false;
      freshAuthMock.mockReset();
      freshAuthMock.mockImplementation(() => {
        started = true;
        return new Promise(() => {});
      });
      const sent = serve({
        inst: { server: "nas-garage", moved_from: { server: "primary", at } },
      });
      renderPage(<Page />);
      await shown();
      await userEvent.click(act(a)!);
      await typeId();
      fireEvent.click(q("#cf-approve")!);
      expect(started).toBe(true);
      expect(freshAuthMock).toHaveBeenCalledWith(FRESH_AUTH);
      expect(dialog()).toBeTruthy();
      expect(sent.filter((s) => s.method !== "GET")).toEqual([]);
      cleanup();
    }

    // With the proof: {confirm, …proof}, then the sheet (undo) or the new view (leftover).
    freshAuthMock.mockReset();
    freshAuthMock.mockResolvedValue({ kind: "proof", proof: PROOF });
    const sent = serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
      routes: {
        [`POST ${BASE}/move/undo`]: () =>
          json(accepted("move_undo", "op-undo"), 202),
        [`DELETE ${BASE}/move-leftover`]: () => json(familyInstance),
      },
    });
    renderPage(<Page />);
    await shown();
    await userEvent.click(act("undo")!);
    await typeId();
    await userEvent.click(q("#cf-approve")!);
    await waitFor(() =>
      expect(
        sent.some(
          (s) => s.path === `${BASE}/op` && s.query.includes("op_id=op-undo"),
        ),
      ).toBe(true),
    );
    await userEvent.keyboard("{Escape}");
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    await userEvent.click(act("leftover")!);
    expect(dialog()).toHaveTextContent(
      `Remove the old copy of ${FAMILY} (its volumes on the old server)? Undo move isn't possible afterwards. Type the instance id to confirm (a fresh sign-in follows):`,
    );
    await typeId();
    await userEvent.click(q("#cf-approve")!);
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(sent.filter((s) => s.method !== "GET")).toEqual([
      {
        method: "POST",
        path: `${BASE}/move/undo`,
        query: "",
        body: { confirm: FAMILY, ...PROOF },
      },
      {
        method: "DELETE",
        path: `${BASE}/move-leftover`,
        query: "",
        body: { confirm: FAMILY, ...PROOF },
      },
    ]);
    expect(cancelMock).not.toHaveBeenCalled();
  });

  it("no fresh-auth client: the old words, and nothing is sent", async () => {
    const at = new Date(Date.now() - DAY).toISOString();
    const sent = serve({
      servers: pageServers,
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
    });
    renderPage(<Page />);
    await shown();
    await userEvent.click(act("leftover")!);
    await typeId();
    await userEvent.click(q("#cf-approve")!);
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "Fresh sign-in isn't available: try again in a moment.",
    );
    expect(freshAuthMock).not.toHaveBeenCalled();
    expect(sent.filter((s) => s.method !== "GET")).toEqual([]);
  });

  it("forget sends ?forget=1 with confirm and no fresh sign-in", async () => {
    const sent = serve({
      inst: { server: "nas-garage", state: "orphaned" },
      routes: {
        [`DELETE ${BASE}`]: () => json(accepted("delete", "op-forget"), 202),
      },
    });
    renderPage(<Page />);
    const card = await shown();
    const orphaned = q("[data-srv-orphaned]")!;
    expect(card).toContainElement(orphaned);
    expect(orphaned).toHaveTextContent(
      "Its server nas-garage was revoked: it runs nowhere Portcullis can reach. Restore it from a backup (it lands on this server; move it afterwards) or Forget it.",
    );
    // Orphaned: no move, no lift.
    expect(act("move")).toBeNull();
    expect(act("lift")).toBeNull();
    const forget = act("forget")!;
    expect(forget).toHaveTextContent("Forget…");
    expect(forget.className).toContain("danger");
    await userEvent.click(forget);
    expect(dialog()).toHaveTextContent(
      `Forget ${FAMILY}? Its state, Keycloak clients and groups are removed; nothing on the revoked server is touched and no backup is taken. Type the instance id to confirm:`,
    );
    await typeId();
    await userEvent.click(q("#cf-approve")!);
    await waitFor(() =>
      expect(sent.filter((s) => s.method !== "GET")).toEqual([
        {
          method: "DELETE",
          path: BASE,
          query: "?forget=1",
          body: { confirm: FAMILY },
        },
      ]),
    );
    await waitFor(() =>
      expect(
        sent.some(
          (s) => s.path === `${BASE}/op` && s.query.includes("op_id=op-forget"),
        ),
      ).toBe(true),
    );
    expect(freshAuthMock).not.toHaveBeenCalled();
  });

  it("lift posts the proof", async () => {
    let started = false;
    freshAuthMock.mockImplementation(() => {
      started = true;
      return Promise.resolve({ kind: "proof", proof: PROOF });
    });
    const sent = serve({
      inst: { server: "nas-garage" },
      routes: {
        [`POST ${BASE}/quarantine/lift`]: () =>
          json({ instance: FAMILY, status: "lifted" }),
      },
    });
    renderPage(<Page />);
    const card = await shown();
    const lift = act("lift")!;
    expect(lift).toHaveTextContent("Lift quarantine…");
    expect(card).toHaveTextContent(
      "Only when the doctor shows the instance quarantined on its server and you fixed the cause.",
    );
    await userEvent.click(lift);
    expect(dialog()).toHaveTextContent(
      `Lift the quarantine of ${FAMILY} on nas-garage? Its bundle is checked and sent again; the agent refuses it again if the cause remains (a fresh sign-in follows).`,
    );
    expect(q("#cf-typed")).toBeNull();
    const go = within(dialog()).getByRole("button", { name: "Lift" });
    fireEvent.click(go);
    expect(started).toBe(true);
    expect(freshAuthMock).toHaveBeenCalledWith(FRESH_AUTH);
    await waitFor(() =>
      expect(sent.filter((s) => s.method !== "GET")).toEqual([
        {
          method: "POST",
          path: `${BASE}/quarantine/lift`,
          query: "",
          body: PROOF,
        },
      ]),
    );
    expect(await screen.findByText("Quarantine lifted.")).toBeTruthy();
  });

  it("cancelled sign-in says nothing changed", async () => {
    freshAuthMock.mockRejectedValue(new FreshAuthError("cancelled", ""));
    const sent = serve({ inst: { server: "nas-garage" } });
    renderPage(<Page />);
    await shown();
    await userEvent.click(act("lift")!);
    await userEvent.click(
      within(dialog()).getByRole("button", { name: "Lift" }),
    );
    expect(await within(dialog()).findByRole("alert")).toHaveTextContent(
      "The sign-in was cancelled: nothing changed.",
    );
    expect(sent.filter((s) => s.method !== "GET")).toEqual([]);

    // Cancelling the dialog ends a sign-in still in progress.
    freshAuthMock.mockImplementation(() => new Promise(() => {}));
    fireEvent.click(within(dialog()).getByRole("button", { name: "Lift" }));
    await userEvent.click(
      within(dialog()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cancelMock).toHaveBeenCalledTimes(1);

    // The same on a typed confirm (undo).
    cleanup();
    const at = new Date(Date.now() - DAY).toISOString();
    serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
    });
    renderPage(<Page />);
    await shown();
    await userEvent.click(act("undo")!);
    await userEvent.click(
      within(dialog()).getByRole("button", { name: "Cancel" }),
    );
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(cancelMock).toHaveBeenCalledTimes(2);
  });

  it("the old confirm words", async () => {
    const at = new Date(Date.now() - DAY).toISOString();
    serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
    });
    renderPage(<Page />);
    await shown();
    const words = async (a: string) => {
      await userEvent.click(act(a)!);
      const d = dialog();
      const text = d.textContent;
      // The approve button: the footer's last (after Cancel).
      const footer = within(d).getByRole("button", {
        name: "Cancel",
      }).parentElement!;
      const approve = within(footer).getAllByRole("button").at(-1)!;
      const out = {
        text,
        approve: approve.textContent,
        red: approve.className.includes("danger"),
      };
      await userEvent.click(within(d).getByRole("button", { name: "Cancel" }));
      await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
      return out;
    };
    const move = await words("move");
    expect(move.text).toContain(
      `It stops, is backed up, restored on the primary and started there`,
    );
    expect(move.approve).toBe("Move");
    const undo = await words("undo");
    expect(undo.text).toContain(
      `Undo the move of ${FAMILY}? Changes since the move are lost. Type the instance id to confirm (a fresh sign-in follows):`,
    );
    expect(undo.approve).toBe("Undo move");
    const leftover = await words("leftover");
    expect(leftover.text).toContain(
      `Remove the old copy of ${FAMILY} (its volumes on the old server)? Undo move isn't possible afterwards. Type the instance id to confirm (a fresh sign-in follows):`,
    );
    expect(leftover.approve).toBe("Remove");
    expect(leftover.red).toBe(true);
    const lift = await words("lift");
    expect(lift.text).toContain(
      `Lift the quarantine of ${FAMILY} on nas-garage? Its bundle is checked and sent again; the agent refuses it again if the cause remains (a fresh sign-in follows).`,
    );
    expect(lift.approve).toBe("Lift");
    cleanup();

    serve({ inst: { server: "nas-garage", state: "orphaned" } });
    renderPage(<Page />);
    await shown();
    const forget = await words("forget");
    expect(forget.text).toContain(
      `Forget ${FAMILY}? Its state, Keycloak clients and groups are removed; nothing on the revoked server is touched and no backup is taken. Type the instance id to confirm:`,
    );
    expect(forget.approve).toBe("Forget");
    expect(forget.red).toBe(true);
  });

  it("the section, case for case", async () => {
    // TestInstanceServerSection: Runs on, NAS nas, undo, leftover, move, the Primary option and lift while moved.
    const at = new Date(Date.now() - 2 * DAY).toISOString();
    const withNAS: ServersPage = {
      ...servers,
      servers: [
        server("primary", "primary"),
        server("nas-garage", "NAS", { data_free: 4.1e11 }),
      ],
    };
    serve({
      servers: withNAS,
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
    });
    renderPage(<Page />);
    const card = await shown();
    expect(card).toHaveTextContent("Runs on");
    expect(card).toHaveTextContent("NAS nas-garage");
    expect(act("undo")).toBeTruthy();
    expect(act("leftover")).toBeTruthy();
    expect(act("move")).toBeTruthy();
    const sel = q<HTMLSelectElement>("[data-srv-move-to]")!;
    expect([...sel.options].map((o) => o.value)).toContain("");
    const primaryOption = [...sel.options].find((o) => o.value === "");
    expect(primaryOption).toBeTruthy();
    expect(primaryOption!.textContent).toContain("primary");
    expect(act("lift")).toBeTruthy();
    cleanup();

    // After 7 days or on the primary, no undo.
    const old = new Date(Date.now() - 8 * DAY).toISOString();
    serve({
      inst: {
        server: "primary",
        moved_from: { server: "nas-garage", at: old },
      },
    });
    renderPage(<Page />);
    await shown();
    expect(act("undo")).toBeNull();
  });

  it("shown only when useful", async () => {
    // TestInstanceServerSectionOnlyWhenUseful: the primary alone → no card and no "Runs on".
    serve({ servers: primaryOnly });
    renderPage(<Page />);
    await waitFor(() => expect(box()).toBeNull());
    cleanup();

    // A worker, moved_from, orphaned, moving or unreachable → shown.
    const at = new Date(Date.now() - DAY).toISOString();
    for (const inst of [
      { server: "nas-garage" },
      { moved_from: { server: "nas-garage", at } },
      { server: "nas-garage", state: "orphaned" as const },
      { state: "moving" as const },
      { state: "unreachable" as const },
    ]) {
      serve({ servers: primaryOnly, inst });
      renderPage(<Page />);
      await shown();
      expect(box()).toBeTruthy();
      cleanup();
    }

    // Two servers → shown.
    serve({ servers });
    renderPage(<Page />);
    await shown();
    expect(box()).toBeTruthy();
  });

  it("undo opens the sign-in window in the approve click", async () => {
    // The instance half of TestServersConfirmOpensPopupFromClick: /api/instances/notes/move/undo gets {confirm:'notes', …proof}.
    let started = false;
    freshAuthMock.mockReset();
    freshAuthMock.mockImplementation(() => {
      started = true;
      return Promise.resolve({ kind: "proof", proof: PROOF });
    });
    const at = new Date(Date.now() - DAY).toISOString();
    const sent = serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
      routes: {
        [`POST ${BASE}/move/undo`]: () =>
          json(accepted("move_undo", "op-undo"), 202),
      },
    });
    renderPage(<Page />);
    await shown();
    await userEvent.click(act("undo")!);
    await typeId();
    fireEvent.click(q("#cf-approve")!);
    expect(started).toBe(true);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === "POST")).toEqual([
        {
          method: "POST",
          path: `${BASE}/move/undo`,
          query: "",
          body: { confirm: FAMILY, ...PROOF },
        },
      ]),
    );
  });

  it("orphan: forget only, typed, no fresh sign-in", async () => {
    // TestOrphanedForget: the sentence, no lift and no move on an orphan, the ?forget=1 body {confirm}.
    const sent = serve({
      inst: { server: "nas-garage", state: "orphaned" },
      routes: {
        [`DELETE ${BASE}`]: () => json(accepted("delete", "op-forget"), 202),
      },
    });
    renderPage(<Page />);
    const card = await shown();
    expect(card).toHaveTextContent(
      "Its server nas-garage was revoked: it runs nowhere Portcullis can reach. Restore it from a backup (it lands on this server; move it afterwards) or Forget it.",
    );
    expect(act("lift")).toBeNull();
    expect(act("move")).toBeNull();
    await userEvent.click(act("forget")!);
    expect(dialog()).toHaveTextContent(
      `Forget ${FAMILY}? Its state, Keycloak clients and groups are removed; nothing on the revoked server is touched and no backup is taken. Type the instance id to confirm:`,
    );
    expect(q("#cf-typed")).toBeTruthy();
    await typeId();
    await userEvent.click(q("#cf-approve")!);
    await waitFor(() =>
      expect(sent.filter((s) => s.method === "DELETE")).toEqual([
        {
          method: "DELETE",
          path: BASE,
          query: "?forget=1",
          body: { confirm: FAMILY },
        },
      ]),
    );
    expect(freshAuthMock).not.toHaveBeenCalled();
  });

  it("read-only while impersonating", async () => {
    const at = new Date(Date.now() - DAY).toISOString();
    serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
      session: makeSession({ impersonation: IMPERSONATING }),
    });
    renderPage(<Page />);
    await shown();
    await waitFor(() => expect(act("move")).toBeDisabled());
    for (const a of ["move", "undo", "leftover", "lift"])
      expect(act(a)).toBeDisabled();
    expect(box()).toHaveTextContent(READ_ONLY_REASON);
  });

  it("vitest-axe passes", async () => {
    const at = new Date(Date.now() - DAY).toISOString();
    serve({
      inst: { server: "nas-garage", moved_from: { server: "primary", at } },
    });
    const { container } = renderPage(<Page />);
    await shown();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    cleanup();
    serve({ inst: { server: "nas-garage", state: "orphaned" } });
    const v = renderPage(<Page />);
    await shown();
    expect((await axe(v.container, AXE_RULES)).violations).toEqual([]);
  });
});
