import * as React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { QueryClientProvider } from "@tanstack/react-query";
import { axe } from "vitest-axe";
import { mockApi, json, newQueryClient } from "../../test/session-fixture";
import { PickInput } from "./pick-input";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const user = (username: string, extra: Record<string, unknown> = {}) => ({
  username,
  email: username + "@example.org",
  email_verified: true,
  display_name: username === "alice" ? "Alice Liddell" : "",
  created: "",
  groups: [],
  memberships: [],
  attrs: {},
  ...extra,
});
const group = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  created: "",
  members: [],
  used_by: [],
  rule_allowed: true,
  rule: null,
  exceptions: [],
  expiry: {},
  ...extra,
});
const DIR = {
  available: true,
  me: "alice",
  service_user: "svc",
  admin: true,
  perms: [],
  invites_available: true,
  users: [
    user("alice"),
    user("bob"),
    user("<img src=x onerror=alert(1)>"),
    user("admin", { protected: "bootstrap" }),
  ],
  groups: [
    group("Office_Milan"),
    group("staff"),
    group("lldap_admin", { builtin: true }),
  ],
  fields: [],
  permissions: {},
  cycles: [],
};

function Controlled(
  props: Omit<React.ComponentProps<typeof PickInput>, "value" | "onChange"> & {
    initial?: string;
  },
) {
  const { initial = "", ...rest } = props;
  const [v, setV] = React.useState(initial);
  return <PickInput {...rest} value={v} onChange={setV} />;
}

function renderPick(ui: React.ReactElement) {
  const fetchMock = mockApi({ "GET /api/directory": () => json(DIR) });
  const r = render(
    <QueryClientProvider client={newQueryClient()}>{ui}</QueryClientProvider>,
  );
  return { ...r, fetchMock };
}

describe("PickInput", () => {
  it("datalist and data-pick hooks; the problem inline", async () => {
    const { container, fetchMock } = renderPick(
      <form>
        <Controlled kind="person" id="p1" label="Person" />
        <Controlled
          kind="person"
          id="p2"
          label="Member"
          population
          exclude={["bob"]}
        />
        <Controlled kind="group" id="g1" label="Group" />
      </form>,
    );
    const p1 = screen.getByLabelText("Person");
    const p2 = screen.getByLabelText("Member");
    const g1 = screen.getByLabelText("Group");
    expect(p1).toHaveAttribute("data-pick", "person");
    expect(p1).not.toHaveAttribute("data-pick-population");
    expect(p2).toHaveAttribute("data-pick", "person");
    expect(p2).toHaveAttribute("data-pick-population");
    expect(g1).toHaveAttribute("data-pick", "group");
    expect(p1.style.minHeight).toBe("var(--pc-touch)");

    // The list: a <datalist> the input names; values only from the directory.
    await waitFor(() =>
      expect(container.querySelectorAll("#p1-list option").length).toBe(4),
    );
    expect(p1).toHaveAttribute("list", "p1-list");
    const opts = (id: string) =>
      Array.from(container.querySelectorAll(`#${id}-list option`)).map((o) =>
        o.getAttribute("value"),
      );
    expect(opts("p1")).toEqual([
      "alice",
      "bob",
      "<img src=x onerror=alert(1)>",
      "admin",
    ]);
    // A hostile name is text: no element made of it.
    expect(container.querySelector("img")).toBeNull();
    // Population: the protected admin is never offered; exclude drops bob.
    expect(opts("p2")).toEqual(["alice", "<img src=x onerror=alert(1)>"]);
    expect(opts("g1")).toEqual(["Office_Milan", "staff", "lldap_admin"]);
    // One shared read for all three.
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // No problem shown before the field is used.
    expect(screen.queryAllByRole("alert")).toHaveLength(0);

    /** The field's own problem line (role="alert"), or null. */
    const problem = (id: string) => {
      const el = document.getElementById(`${id}-problem`);
      if (el) expect(el).toHaveAttribute("role", "alert");
      return el ? el.textContent : null;
    };

    // Empty, after leaving the field.
    await userEvent.click(p1);
    await userEvent.tab();
    expect(problem("p1")).toBe("Pick someone from the list.");
    expect(screen.getAllByRole("alert")).toHaveLength(1);
    expect(p1).toHaveAttribute("aria-invalid", "true");
    expect(p1).toHaveAttribute("aria-describedby", "p1-problem");

    // Unknown.
    await userEvent.type(p1, "dave");
    expect(problem("p1")).toBe("No such person.");
    // Another case.
    await userEvent.clear(p1);
    await userEvent.type(p1, "BOB");
    expect(problem("p1")).toBe("Did you mean bob?");
    // Fine.
    await userEvent.clear(p1);
    await userEvent.type(p1, "bob");
    expect(problem("p1")).toBeNull();
    expect(p1).not.toHaveAttribute("aria-invalid");

    // Refused: the protected admin in a population field.
    await userEvent.type(p2, "admin");
    expect(problem("p2")).toBe("admin can't be picked here.");

    // Groups: their own words.
    await userEvent.type(g1, "office_milan");
    expect(problem("g1")).toBe("Did you mean Office_Milan?");
    await userEvent.clear(g1);
    await userEvent.type(g1, "ghost");
    expect(problem("g1")).toBe("No group of that name in the directory.");
    await userEvent.clear(g1);
    expect(problem("g1")).toBe("Choose a group.");

    expect(
      (
        await axe(container, {
          rules: { "color-contrast": { enabled: false } },
        })
      ).violations,
    ).toEqual([]);
  });

  it("a hostile name in the problem line is text", async () => {
    renderPick(
      <Controlled
        kind="person"
        id="p3"
        label="Person"
        initial="<IMG SRC=X ONERROR=ALERT(1)>"
      />,
    );
    const el = screen.getByLabelText("Person");
    await userEvent.click(el);
    await userEvent.tab();
    const alert = await screen.findByRole("alert");
    expect(alert).toHaveTextContent(
      "Did you mean <img src=x onerror=alert(1)>?",
    );
    expect(alert.querySelector("img")).toBeNull();
  });
});
