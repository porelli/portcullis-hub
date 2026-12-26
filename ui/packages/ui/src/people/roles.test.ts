import { describe, it, expect } from "vitest";
import { rolesOf, useRoles, has, PERMS, type Perm } from "./roles";
import type { Session, SessionRoles } from "@portcullis/api";

describe("rolesOf", () => {
  it("extracts roles from the session, unknown perms dropped, missing is nobody", () => {
    // Complete roles
    const alice: Session = {
      listener: "people",
      user: "alice",
      email: "alice@example.org",
      domain: "example.org",
      portal_name: "example.org",
      is_admin: true,
      bootstrap_admin: false,
      roles: {
        admin: true,
        perms: [
          "edit_details",
          "invite",
          "remove",
          "sign_in_help",
          "ssh_access",
        ],
      },
      impersonation: null,
      fresh_auth: null,
      time_zone: "UTC",
      hub_url: "",
      people_url: "",
      metrics_url: "",
    };
    expect(rolesOf(alice)).toEqual({
      admin: true,
      perms: new Set([
        "edit_details",
        "invite",
        "remove",
        "sign_in_help",
        "ssh_access",
      ]),
    });

    // User with one known perm
    const dana: Session = {
      ...alice,
      user: "dana",
      is_admin: false,
      roles: { admin: false, perms: ["ssh_access"] },
    };
    expect(rolesOf(dana)).toEqual({
      admin: false,
      perms: new Set(["ssh_access"]),
    });

    // User with mixed known and unknown perms (unknown dropped)
    const bob: Session = {
      ...alice,
      user: "bob",
      is_admin: false,
      roles: { admin: false, perms: ["ssh_root", "invite"] },
    };
    expect(rolesOf(bob)).toEqual({
      admin: false,
      perms: new Set(["invite"]),
    });

    // null roles → nobody
    const noRoles: Session = {
      ...alice,
      user: "guest",
      roles: null,
    };
    expect(rolesOf(noRoles)).toEqual({
      admin: false,
      perms: new Set(),
    });

    // malformed perms (not an array) → nobody
    const badPerms: Session = {
      ...alice,
      user: "bad",
      roles: { admin: false, perms: "x" } as unknown as SessionRoles,
    };
    expect(rolesOf(badPerms)).toEqual({
      admin: false,
      perms: new Set(),
    });

    // non-string perms → dropped
    const nonStringPerms: Session = {
      ...alice,
      user: "mixed",
      roles: {
        admin: false,
        perms: ["invite", 42, "remove", null],
      } as unknown as SessionRoles,
    };
    expect(rolesOf(nonStringPerms)).toEqual({
      admin: false,
      perms: new Set(["invite", "remove"]),
    });
  });
});

describe("has", () => {
  it("returns true for admins", () => {
    const adminRoles = { admin: true, perms: new Set<Perm>() };
    expect(has(adminRoles, "ssh_access")).toBe(true);
    expect(has(adminRoles, "invite")).toBe(true);
  });

  it("returns true when perm is in the set", () => {
    const roles = {
      admin: false,
      perms: new Set<Perm>(["ssh_access", "invite"]),
    };
    expect(has(roles, "ssh_access")).toBe(true);
    expect(has(roles, "invite")).toBe(true);
  });

  it("returns false when perm is not in the set", () => {
    const roles = { admin: false, perms: new Set<Perm>(["invite"]) };
    expect(has(roles, "ssh_access")).toBe(false);
    expect(has(roles, "remove")).toBe(false);
  });
});

describe("PERMS", () => {
  it("contains all five permissions", () => {
    expect(PERMS).toHaveLength(5);
    expect(PERMS).toContain("edit_details");
    expect(PERMS).toContain("invite");
    expect(PERMS).toContain("remove");
    expect(PERMS).toContain("sign_in_help");
    expect(PERMS).toContain("ssh_access");
  });
});
