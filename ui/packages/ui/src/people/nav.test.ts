import { describe, it, expect } from "vitest";
import { PEOPLE_NAV, peopleNav, otherSites } from "./nav";
import type { Session } from "@portcullis/api";
import type { Perm } from "./roles";

describe("PEOPLE_NAV", () => {
  it("has all eight items in order", () => {
    expect(PEOPLE_NAV).toHaveLength(8);
    expect(PEOPLE_NAV.map((item) => item.key)).toEqual([
      "people",
      "groups",
      "org",
      "myapps",
      "signin",
      "vpn",
      "ssh",
      "setup",
    ]);
  });

  it("has correct hrefs and labels", () => {
    const items = PEOPLE_NAV;
    expect(items[0]).toMatchObject({
      key: "people",
      href: "/",
      label: "People",
      who: "all",
    });
    expect(items[1]).toMatchObject({
      key: "groups",
      href: "/groups/",
      label: "Groups",
      who: "all",
    });
    expect(items[2]).toMatchObject({
      key: "org",
      href: "/org/",
      label: "Org chart",
      who: "all",
    });
    expect(items[3]).toMatchObject({
      key: "myapps",
      href: "/my-apps/",
      label: "My apps",
      who: "all",
    });
    expect(items[4]).toMatchObject({
      key: "signin",
      href: "/signin/",
      label: "Sign-in",
      who: "all",
    });
    expect(items[5]).toMatchObject({
      key: "vpn",
      href: "/vpn/",
      label: "VPN devices",
      who: "all",
    });
    expect(items[6]).toMatchObject({
      key: "ssh",
      href: "/ssh/",
      label: "SSH access",
      who: "ssh",
    });
    expect(items[7]).toMatchObject({
      key: "setup",
      href: "/setup/",
      label: "Setup",
      who: "admin",
    });
  });
});

describe("peopleNav", () => {
  const baseSession: Session = {
    listener: "people",
    user: "test",
    email: "test@example.org",
    domain: "example.org",
    portal_name: "example.org",
    is_admin: false,
    bootstrap_admin: false,
    roles: null,
    impersonation: null,
    fresh_auth: null,
    time_zone: "UTC",
    hub_url: "",
    people_url: "",
    metrics_url: "",
  };

  it("shows six items for bob (no admin, no ssh_access)", () => {
    const bobRoles = { admin: false, perms: new Set<Perm>(["invite"]) };
    const items = peopleNav(bobRoles);
    expect(items).toHaveLength(6);
    expect(items.map((item) => item.href)).toEqual([
      "/",
      "/groups/",
      "/org/",
      "/my-apps/",
      "/signin/",
      "/vpn/",
    ]);
  });

  it("shows seven items for dana (ssh_access, not admin)", () => {
    const danaRoles = { admin: false, perms: new Set<Perm>(["ssh_access"]) };
    const items = peopleNav(danaRoles);
    expect(items).toHaveLength(7);
    expect(items.map((item) => item.href)).toEqual([
      "/",
      "/groups/",
      "/org/",
      "/my-apps/",
      "/signin/",
      "/vpn/",
      "/ssh/",
    ]);
  });

  it("shows all eight items for alice (admin)", () => {
    const aliceRoles = {
      admin: true,
      perms: new Set<Perm>([
        "ssh_access",
        "invite",
        "remove",
        "edit_details",
        "sign_in_help",
      ]),
    };
    const items = peopleNav(aliceRoles);
    expect(items).toHaveLength(8);
    expect(items.map((item) => item.href)).toEqual([
      "/",
      "/groups/",
      "/org/",
      "/my-apps/",
      "/signin/",
      "/vpn/",
      "/ssh/",
      "/setup/",
    ]);
  });

  it("marks vpn as native", () => {
    const roles = { admin: false, perms: new Set<Perm>([]) };
    const items = peopleNav(roles);
    const vpnItem = items.find((item) => item.href === "/vpn/");
    expect(vpnItem).toBeDefined();
    expect(vpnItem!.native).toBe(true);
  });
});

describe("otherSites", () => {
  const baseSession: Session = {
    listener: "people",
    user: "test",
    email: "test@example.org",
    domain: "example.org",
    portal_name: "example.org",
    is_admin: false,
    bootstrap_admin: false,
    roles: null,
    impersonation: null,
    fresh_auth: null,
    time_zone: "UTC",
    hub_url: "",
    people_url: "",
    metrics_url: "",
  };

  it("shows Portal for all when domain matches pattern", () => {
    const session = { ...baseSession, domain: "example.org" };
    const roles = { admin: false, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles);
    expect(sites).toHaveLength(1);
    expect(sites[0]).toEqual({
      key: "portal",
      label: "Portal",
      href: "https://example.org/",
    });
  });

  it("shows Portal and Hub for admins when hub_url is safe", () => {
    const session = {
      ...baseSession,
      domain: "example.org",
      hub_url: "https://hub.example.org/",
    };
    const roles = { admin: true, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles);
    expect(sites).toHaveLength(2);
    expect(sites[0]).toEqual({
      key: "portal",
      label: "Portal",
      href: "https://example.org/",
    });
    expect(sites[1]).toEqual({
      key: "hub",
      label: "Hub",
      href: "https://hub.example.org/",
    });
  });

  it("drops Hub link for non-admins", () => {
    const session = {
      ...baseSession,
      domain: "example.org",
      hub_url: "https://hub.example.org/",
    };
    const roles = { admin: false, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.key).toBe("portal");
  });

  it("drops unsafe URLs", () => {
    const session = {
      ...baseSession,
      domain: "example.org",
      hub_url: "javascript:alert(1)",
    };
    const roles = { admin: true, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles);
    expect(sites).toHaveLength(1);
    expect(sites[0]!.key).toBe("portal");
  });

  it("allows http on http pages", () => {
    // Save original location
    const originalProtocol = location.protocol;

    // Mock location.protocol for this test
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, protocol: "http:" },
    });

    const session = {
      ...baseSession,
      domain: "localhost",
      hub_url: "http://localhost:8080/",
    };
    const roles = { admin: true, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles);
    expect(sites).toHaveLength(2);
    expect(sites[1]!.href).toBe("http://localhost:8080/");

    // Restore location
    Object.defineProperty(window, "location", {
      writable: true,
      value: { ...window.location, protocol: originalProtocol },
    });
  });

  it("drops Portal when domain is invalid", () => {
    const session = { ...baseSession, domain: "ex ample.org" };
    const roles = { admin: false, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles);
    expect(sites).toHaveLength(0);
  });
});
