import * as React from "react";
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { renderHook, cleanup } from "@testing-library/react";
import type { Session } from "@portcullis/api";
import { SessionContext } from "../shell/session-context";
import { makeSession, IMPERSONATING } from "../../test/session-fixture";
import {
  cancelFreshAuth,
  FreshAuthError,
  type FreshAuthInfo,
} from "../freshauth/opener";
import { usePeopleFresh, IMPERSONATING_FRESH_TEXT } from "./fresh";

const FA: FreshAuthInfo = {
  authorize_url:
    "https://auth.example.org/realms/p/protocol/openid-connect/auth",
  client_id: "portcullis-fresh-people",
  redirect_uri: "https://people.example.org/signin",
};
const UUID = "0b7c8a1e-2f3d-4c5b-9a6e-7d8f9a0b1c2d";

type FakePopup = {
  closed: boolean;
  close: ReturnType<typeof vi.fn>;
  location: { href: string };
};
let popup: FakePopup;
let open: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  popup = {
    closed: false,
    close: vi.fn(() => {
      popup.closed = true;
    }),
    location: { href: "" },
  };
  open = vi
    .spyOn(window, "open")
    .mockImplementation(() => popup as unknown as Window);
});

afterEach(() => {
  cleanup();
  cancelFreshAuth();
  vi.restoreAllMocks();
  sessionStorage.clear();
  localStorage.clear();
});

function hook(session: Session, fa?: FreshAuthInfo | null) {
  const wrapper = ({ children }: { children: React.ReactNode }) =>
    React.createElement(SessionContext.Provider, { value: session }, children);
  return renderHook(() => usePeopleFresh(fa), { wrapper });
}

/** The promise, its rejection already handled (the tests still await it). */
function quiet<T>(p: Promise<T>): Promise<T> {
  p.catch(() => {});
  return p;
}

const PEOPLE = makeSession({
  listener: "people",
  domain: "example.org",
  user: "bob",
  fresh_auth: FA,
});
// While impersonating, the server sends fresh_auth null; a page's own fa must not slip past either.
const IMP = makeSession({
  ...PEOPLE,
  impersonation: IMPERSONATING,
  fresh_auth: null,
});

describe("usePeopleFresh", () => {
  it("impersonating: rejected before any popup", async () => {
    expect(IMPERSONATING_FRESH_TEXT).toBe(
      "A fresh sign-in can't be made while you're signed in as someone else.",
    );
    for (const [session, fa] of [
      [IMP, undefined],
      [IMP, FA],
      [{ ...IMP, fresh_auth: FA }, undefined],
    ] as const) {
      const start = hook(session, fa).result.current;
      for (const opts of [
        undefined,
        { kcAction: "CONFIGURE_TOTP" },
        { refusal: "" },
      ]) {
        const p = quiet(start(opts));
        expect(open).not.toHaveBeenCalled();
        const err = await p.then(
          () => null,
          (e: unknown) => e,
        );
        expect(err).toBeInstanceOf(FreshAuthError);
        expect(err).toMatchObject({
          reason: "impersonating",
          message: IMPERSONATING_FRESH_TEXT,
        });
      }
      cleanup();
    }
    expect(open).not.toHaveBeenCalled();
  });

  it("refusal and the action allowlist pass through", async () => {
    // TestFreshAuthRefusal: the view's refusal (fa.refusal) or the caller's opens nothing and says why.
    const viewRule = {
      ...FA,
      refusal:
        "This needs a stronger sign-in: you don't have a method it accepts yet.",
    };
    let start = hook({
      ...PEOPLE,
      fresh_auth: viewRule as Session["fresh_auth"],
    }).result.current;
    await expect(quiet(start())).rejects.toMatchObject({
      reason: "refused",
      message:
        "This needs a stronger sign-in: you don't have a method it accepts yet.",
    });
    expect(open).not.toHaveBeenCalled();
    cleanup();
    start = hook(PEOPLE).result.current;
    await expect(
      quiet(start({ refusal: "app says no" })),
    ).rejects.toMatchObject({ reason: "refused", message: "app says no" });
    expect(open).not.toHaveBeenCalled();
    // A page's own fa beats the session's.
    cleanup();
    start = hook(PEOPLE, { ...FA, refusal: "page says no" }).result.current;
    await expect(quiet(start())).rejects.toMatchObject({
      reason: "refused",
      message: "page says no",
    });
    expect(open).not.toHaveBeenCalled();
    cleanup();

    // TestFreshAuthKcActionAllowlist: only the allowlisted actions open.
    start = hook(PEOPLE).result.current;
    for (const bad of [
      "UPDATE_PASSWORD",
      "delete_credential",
      `CONFIGURE_TOTP:replace:${UUID}`,
      "CONFIGURE_TOTP ",
      "",
    ]) {
      await expect(quiet(start({ kcAction: bad }))).rejects.toMatchObject({
        reason: "refused",
        message: "That action isn't available here.",
      });
    }
    expect(open).not.toHaveBeenCalled();
    for (const good of [
      "CONFIGURE_TOTP",
      `CONFIGURE_TOTP:${UUID}`,
      `delete_credential:${UUID}`,
    ]) {
      void quiet(start({ kcAction: good }));
    }
    expect(open).toHaveBeenCalledTimes(3);
    // A plain proof flow with no refusal opens too.
    void quiet(start());
    expect(open).toHaveBeenCalledTimes(4);
  });

  it("unmount cancels the flow it started, and only that one", async () => {
    const a = hook(PEOPLE);
    const p = quiet(a.result.current());
    expect(open).toHaveBeenCalledTimes(1);
    a.unmount();
    await expect(p).rejects.toMatchObject({ reason: "cancelled" });
    expect(popup.close).toHaveBeenCalled();

    // A flow another component started survives this one's unmount.
    const b = hook(PEOPLE);
    const c = hook(PEOPLE);
    const pb = quiet(b.result.current());
    const pc = quiet(c.result.current()); // cancels b's flow
    await expect(pb).rejects.toMatchObject({ reason: "cancelled" });
    let settled = false;
    pc.then(
      () => (settled = true),
      () => (settled = true),
    );
    b.unmount();
    await new Promise((r) => setTimeout(r, 0));
    expect(settled).toBe(false);
  });
});
