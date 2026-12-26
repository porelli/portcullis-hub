import * as React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { render, screen, cleanup, waitFor, act } from "@testing-library/react";
import { QueryClientProvider } from "@tanstack/react-query";
import { mockApi, json, newQueryClient } from "../../test/session-fixture";
import {
  useDirectory,
  invalidateDirectory,
  pickSource,
  DIRECTORY_KEY,
} from "./directory";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const DIR = {
  available: true,
  me: "alice",
  service_user: "portcullis-svc",
  admin: false,
  perms: ["invite"],
  invites_available: true,
  users: [
    {
      username: "alice",
      email: "alice@example.org",
      email_verified: true,
      display_name: "Alice",
      created: "",
      groups: [],
      memberships: [],
      attrs: {},
    },
    {
      username: "admin",
      email: "",
      email_verified: false,
      display_name: "",
      created: "",
      groups: [],
      memberships: [],
      attrs: {},
      protected: "the bootstrap administrator",
    },
  ],
  groups: [
    {
      name: "staff",
      created: "",
      members: [],
      used_by: [],
      rule_allowed: true,
      rule: null,
      exceptions: [],
      expiry: {},
    },
    {
      name: "lldap_admin",
      created: "",
      members: [],
      used_by: [],
      rule_allowed: false,
      rule: null,
      exceptions: [],
      expiry: {},
      builtin: true,
    },
    {
      name: "office",
      created: "",
      members: [],
      used_by: [],
      rule_allowed: true,
      rule: { text: "x" },
      exceptions: [],
      expiry: {},
    },
  ],
  fields: [],
  permissions: {},
  cycles: [],
};

function Reader({ id }: { id: string }) {
  const q = useDirectory();
  return <p data-testid={id}>{q.data ? q.data.users.length : "loading"}</p>;
}

describe("useDirectory", () => {
  it("one shared read, invalidated by writes", async () => {
    expect(DIRECTORY_KEY).toEqual(["directory"]);
    const fetchMock = mockApi({ "GET /api/directory": () => json(DIR) });
    const client = newQueryClient();
    render(
      <QueryClientProvider client={client}>
        <Reader id="a" />
        <Reader id="b" />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(screen.getByTestId("a")).toHaveTextContent("2"));
    expect(screen.getByTestId("b")).toHaveTextContent("2");
    expect(fetchMock).toHaveBeenCalledTimes(1);

    // No polling.
    await new Promise((r) => setTimeout(r, 50));
    expect(fetchMock).toHaveBeenCalledTimes(1);

    await act(() => invalidateDirectory(client));
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    const obs = client.getQueryCache().find({ queryKey: DIRECTORY_KEY })!;
    expect(obs.observers[0]!.options.refetchOnWindowFocus).toBe(true);
    expect(obs.observers[0]!.options.refetchInterval).toBeFalsy();
  });

  it("pickSource: people (protected marked), groups (built-in, rule)", () => {
    expect(pickSource(undefined)).toEqual({ people: [], groups: [] });
    expect(pickSource(DIR)).toEqual({
      people: [
        {
          name: "alice",
          display: "Alice",
          email: "alice@example.org",
          protected: false,
        },
        { name: "admin", display: "", email: "", protected: true },
      ],
      groups: [
        { name: "staff", builtin: false, rule: false },
        { name: "lldap_admin", builtin: true, rule: false },
        { name: "office", builtin: false, rule: true },
      ],
    });
  });
});
