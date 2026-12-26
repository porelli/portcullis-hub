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
  it("items by role, in order", () => {
    // Bob: no admin, no ssh_access → 6 items
    const bobRoles = { admin: false, perms: new Set<Perm>(["invite"]) };
    const bobItems = peopleNav(bobRoles);
    expect(bobItems).toHaveLength(6);
    expect(bobItems.map((item) => item.href)).toEqual([
      "/",
      "/groups/",
      "/org/",
      "/my-apps/",
      "/signin/",
      "/vpn/",
    ]);

    // Dana: ssh_access, not admin → 7 items
    const danaRoles = { admin: false, perms: new Set<Perm>(["ssh_access"]) };
    const danaItems = peopleNav(danaRoles);
    expect(danaItems).toHaveLength(7);
    expect(danaItems.map((item) => item.href)).toEqual([
      "/",
      "/groups/",
      "/org/",
      "/my-apps/",
      "/signin/",
      "/vpn/",
      "/ssh/",
    ]);

    // Alice: admin → all 8 items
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
    const aliceItems = peopleNav(aliceRoles);
    expect(aliceItems).toHaveLength(8);
    expect(aliceItems.map((item) => item.href)).toEqual([
      "/",
      "/groups/",
      "/org/",
      "/my-apps/",
      "/signin/",
      "/vpn/",
      "/ssh/",
      "/setup/",
    ]);

    // VPN marked as native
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

  it("other sites: Portal for all, Hub for admins, unsafe URLs dropped", () => {
    // Portal for all when domain matches pattern
    const session1 = { ...baseSession, domain: "example.org" };
    const roles1 = { admin: false, perms: new Set<Perm>([]) };
    const sites1 = otherSites(session1, roles1);
    expect(sites1).toHaveLength(1);
    expect(sites1[0]).toEqual({
      key: "portal",
      label: "Portal",
      href: "https://example.org/",
    });

    // Portal and Hub for admins when hub_url is safe
    const session2 = {
      ...baseSession,
      domain: "example.org",
      hub_url: "https://hub.example.org/",
    };
    const roles2 = { admin: true, perms: new Set<Perm>([]) };
    const sites2 = otherSites(session2, roles2);
    expect(sites2).toHaveLength(2);
    expect(sites2[0]).toEqual({
      key: "portal",
      label: "Portal",
      href: "https://example.org/",
    });
    expect(sites2[1]).toEqual({
      key: "hub",
      label: "Hub",
      href: "https://hub.example.org/",
    });

    // Hub link dropped for non-admins
    const session3 = {
      ...baseSession,
      domain: "example.org",
      hub_url: "https://hub.example.org/",
    };
    const roles3 = { admin: false, perms: new Set<Perm>([]) };
    const sites3 = otherSites(session3, roles3);
    expect(sites3).toHaveLength(1);
    expect(sites3[0]!.key).toBe("portal");

    // Unsafe URLs dropped
    const session4 = {
      ...baseSession,
      domain: "example.org",
      hub_url: "javascript:alert(1)",
    };
    const roles4 = { admin: true, perms: new Set<Perm>([]) };
    const sites4 = otherSites(session4, roles4);
    expect(sites4).toHaveLength(1);
    expect(sites4[0]!.key).toBe("portal");

    // Portal dropped when domain is invalid
    const session5 = { ...baseSession, domain: "ex ample.org" };
    const roles5 = { admin: false, perms: new Set<Perm>([]) };
    const sites5 = otherSites(session5, roles5);
    expect(sites5).toHaveLength(0);

    // Every URL from the session (its domain, its hub_url), never the browser's host
    const originalLocation = window.location;
    Object.defineProperty(window, "location", {
      writable: true,
      value: {
        ...originalLocation,
        host: "evil.example:9999",
        hostname: "evil.example",
        protocol: "https:",
      },
    });
    try {
      const sites6 = otherSites(session2, roles2);
      expect(sites6.map((s) => s.href)).toEqual([
        "https://example.org/",
        "https://hub.example.org/",
      ]);
      for (const s of sites6) expect(s.href).not.toContain("evil.example");
    } finally {
      Object.defineProperty(window, "location", {
        writable: true,
        value: originalLocation,
      });
    }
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
});
