import { describe, it, expect } from "vitest";
import {
  personHref,
  groupHref,
  peopleAbs,
  hubHref,
  hubLinkProps,
  peopleRefHref,
} from "./links";
import type { Session, InUseRef } from "@portcullis/api";

describe("personHref", () => {
  it("escapes name in query parameter", () => {
    expect(personHref("bob")).toBe("/people/?name=bob");
    expect(personHref("b/ö b")).toBe("/people/?name=b%2F%C3%B6%20b");
    expect(personHref("a&b=c")).toBe("/people/?name=a%26b%3Dc");
  });
});

describe("groupHref", () => {
  it("escapes name in query parameter", () => {
    expect(groupHref("family")).toBe("/groups/?name=family");
    expect(groupHref("g/ö g")).toBe("/groups/?name=g%2F%C3%B6%20g");
    expect(groupHref("a&b=c")).toBe("/groups/?name=a%26b%3Dc");
  });
});

describe("peopleAbs", () => {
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
    people_url: "https://people.example.org/",
    metrics_url: "",
  };

  it("joins people_url with path", () => {
    expect(peopleAbs(baseSession, "/people/?name=bob")).toBe(
      "https://people.example.org/people/?name=bob",
    );
    expect(peopleAbs(baseSession, "/groups/")).toBe(
      "https://people.example.org/groups/",
    );
  });

  it("handles trailing slash in people_url", () => {
    const session = {
      ...baseSession,
      people_url: "https://people.example.org",
    };
    expect(peopleAbs(session, "/people/?name=bob")).toBe(
      "https://people.example.org/people/?name=bob",
    );
  });
});

describe("hubHref", () => {
  const baseSession: Session = {
    listener: "hub",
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
    hub_url: "https://hub.example.org/",
    people_url: "",
    metrics_url: "",
  };

  it("joins hub_url with path", () => {
    expect(hubHref(baseSession, "/apps/instance/?id=x")).toBe(
      "https://hub.example.org/apps/instance/?id=x",
    );
    expect(hubHref(baseSession, "/settings/")).toBe(
      "https://hub.example.org/settings/",
    );
  });

  it("handles trailing slash in hub_url", () => {
    const session = { ...baseSession, hub_url: "https://hub.example.org" };
    expect(hubHref(session, "/apps/instance/?id=x")).toBe(
      "https://hub.example.org/apps/instance/?id=x",
    );
  });

  it("returns empty string for unsafe hub_url", () => {
    const session = { ...baseSession, hub_url: "javascript:alert(1)" };
    expect(hubHref(session, "/apps/")).toBe("");
  });

  it("returns empty string for empty hub_url", () => {
    const session = { ...baseSession, hub_url: "" };
    expect(hubHref(session, "/apps/")).toBe("");
  });
});

describe("hubLinkProps", () => {
  it("returns target and rel for newTab=true", () => {
    expect(hubLinkProps(true)).toEqual({
      target: "_blank",
      rel: "noopener noreferrer",
    });
  });

  it("returns empty object for newTab=false", () => {
    expect(hubLinkProps(false)).toEqual({});
  });
});

describe("peopleRefHref", () => {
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
    hub_url: "https://hub.example.org/",
    people_url: "https://people.example.org/",
    metrics_url: "",
  };

  it("links group refs to groupHref", () => {
    const ref: InUseRef = { kind: "group", id: "family" };
    expect(peopleRefHref(baseSession, ref)).toBe("/groups/?name=family");
  });

  it("links person refs to personHref", () => {
    const ref: InUseRef = { kind: "person", id: "bob" };
    expect(peopleRefHref(baseSession, ref)).toBe("/people/?name=bob");
  });

  it("links instance refs to hubHref", () => {
    const ref: InUseRef = { kind: "instance", id: "app1" };
    expect(peopleRefHref(baseSession, ref)).toBe(
      "https://hub.example.org/apps/instance/?id=app1",
    );
  });

  it("returns undefined for unknown kinds", () => {
    const ref: InUseRef = { kind: "grant", id: "g1" };
    expect(peopleRefHref(baseSession, ref)).toBeUndefined();
  });

  it("escapes special characters in IDs", () => {
    const ref: InUseRef = { kind: "group", id: "g/ö g" };
    expect(peopleRefHref(baseSession, ref)).toBe(
      "/groups/?name=g%2F%C3%B6%20g",
    );
  });
});
