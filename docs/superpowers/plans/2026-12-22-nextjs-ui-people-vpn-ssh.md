# Next.js UI — Plan 9g: VPN devices at `/vpn/` (reachable off the VPN) and delegated SSH at `/ssh/` — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build two pages.
- **VPN devices** at `people.<domain>/vpn/`, inside the people chrome. It has:
  - Add a device, behind a fresh sign-in, with the X25519 key made in the browser;
  - the configuration and its QR code, shown once with Copy, Download and "Done: I saved it";
  - the device list, with a Rename sheet, a Remove dialog and a Renew dialog that asks first.

  It stays **reachable off the VPN**, as the old `vpn.html` and `/vpn/assets/` were, so a person with no device can add their first one. To get there, `/vpn/` becomes its own small Next export (`ui/apps/vpn`, `basePath: '/vpn'`). Every file it loads and every API it calls is under `/vpn/`, the prefix core's gate classes `enrol`. Its one new read is `GET /vpn/api/session`, a reduced body with only the user, the VPN rights and the fresh-auth state (user ruling, 2026-12-22).
- **Delegated SSH access** at `/ssh/` in the people app, for `ssh_access` holders and admins. It has:
  - the grants on delegable host groups;
  - New / Edit grant in a sheet, with Preview;
  - a Delete dialog;
  - Who can reach for each host group;
  - the 403 note for a direct link.

Tick this sub-plan's 25 lines.

**Starts after 9.0** (its Hub PR merged). It is independent of 9a–9f. It is one Hub PR, with its contract docs PR merged first.

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError` (`status`, `kind`), `AppProviders`, `SessionProvider`, `useSession`, `AppShell` / `NavItem`, `ImpersonationBanner`, `freshAuth` / `FreshAuthError` / `cancelFreshAuth`, `handleFreshAuthCallback`, `Sheet`, `Dialog`, `Input`, `Mono`, `Badge`, `EmptyState`, `DataTable` (`renderCard`), `toast`, `Button write`, `useCanWrite`, `READ_ONLY_REASON`, `expectNoA11yViolations`, `expectNoHorizontalScroll`, the e2e guard in `helpers.ts`, and `fixtures-hub.ts` (`PEOPLE_URL`, the fake authorize page). Also `ui/serve.go` (`App`, `HandlerFS`, `Options.SignOutOrigins`, `stopsImpersonation`) and the build scripts (`copy-exports.mjs`, `hoist-theme-init.mjs`, `check-theme-init.mjs`, `csp-manifest.mjs`, `check-dist.mjs`).
- **Plan 2:** `confirm` (`onApprove` run inside the click, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `parity-ticks.json`, the e2e `routeX` pattern.
- **Plan 4:** `useHubTime` (`ago`, `dateTime`) and `session.time_zone` (in the VPN export, `time_zone` from `/vpn/api/session` through `ChromeContext`, Task 2).
- In the VPN export, Plan 1's `SessionProvider` / `useSession` are **not** used: the reduced `/vpn/api/session` isn't a `Session` (Task 1).
- **Plan 6:** `ui/apps/people/lib/ssh.ts` (`ACCOUNT_WORDS`, `words`) and `ui/apps/people/components/ssh/` (the person-side card, which this plan doesn't touch).
- **Plan 9.0:**
  - `PeopleShell`, `PEOPLE_NAV` / `peopleNav`, `useRoles` / `has`;
  - `peopleAbs`, `personHref`, `groupHref`;
  - `SignOutForm`, `UserMenu`, `ShownOnceSecret` (its `data-act="copy-secret"` Copy pattern);
  - `PickInput kind="group"`, `usePeopleFresh(fa)` (the `'impersonating'` refusal);
  - the `/ssh/` placeholder page and `ui/e2e/people-fixtures.ts` (`routePeople`, `base`).

**Architecture:**
- **Why a separate export.** In server mode core's gate leaves only the people paths under `/vpn/` open from the internet: class `enrol`, with `PORTCULLIS_VPN_PUBLIC_ENROL=true` (contract §3.3 "Core-host classes", and `core_class` in group-gate). Everything else on people.<domain> is VPN-only: `/_next/…`, `/theme-init.js`, `/freshauth-callback.js`, `/api/session`. A people-app route at `/vpn/` would load its chunks from `/_next/` and fail off the VPN. So:
  - **`ui/apps/vpn`** is a third Next app with `output: 'export'`, `basePath: '/vpn'` and `trailingSlash: true`, exported to `ui/dist/vpn`. It has one page, `/vpn/`, its own session provider over the reduced `GET /vpn/api/session` (no full `Session` and no `/api/session`), and its own `public/` copies of `theme-init.js`, `freshauth-callback.js` and the favicon. Every URL in its HTML, CSS and chunks is `/vpn/…`.
  - **Go:** `ui.VPN` (`dist/vpn`) is served only by the people listener, under NextUI, as `http.StripPrefix("/vpn", ui.Handler(ui.VPN, …))` on the subtree pattern `/vpn/`. That pattern replaces the old `GET /vpn/{$}` and `GET /vpn/assets/{file}`, which `nextUIPages` already drops. `/vpn/api/` keeps its five device routes, gains `GET /vpn/api/session`, and anything else under `/vpn/api/` is the JSON 404 (`apiNotFound`), never the page. The Hub listener has no `/vpn/`.
  - **The session off the VPN: a reduced body** (user ruling, 2026-12-22). `GET /vpn/api/session` is **not** `/api/session`. It is its own handler, `handleVPNSession`, with its own struct `vpnSessionView`. It returns only what the VPN page needs: the user, the VPN rights and the fresh-auth state. Its exact fields are in Task 1's Interfaces, and `TestVPNSession` pins that it has no others. It never carries `roles`, `email`, `is_admin`, `bootstrap_admin`, `domain`, `hub_url`, `portal_name` or `listener`. It is the **only** new path reachable off the VPN. Nothing else changes its listener or its rule.
  - **The chrome off the VPN.** The VPN export has no full `Session`. Its own `VPNSessionProvider` reads `/vpn/api/session` and fills the shared `ChromeContext` (Task 2), which is what `PeopleChrome`, `ImpersonationBanner`, `useCanWrite`, `useHubTime` and `usePeopleFresh` read. It mounts 9.0's people chrome with every nav item a native absolute link (`people_url` + href: those pages are VPN-only, and the gate's own page answers off the VPN). The body has no roles, so the nav shows only the `who: 'all'` items: no SSH access and no Setup, even for their holders, and no "Other sites". The header shows no domain or portal name. The banner's Stop and the "Stop and sign out" item are links to `people_url` + `impersonation/stop/`, not a `POST /api/me/impersonation/stop`. Plain Sign out keeps its POST form to `https://auth.<domain>/oauth2/sign_out`.
  - **Fresh sign-in** uses the devices view's own `fresh_auth` (redirect URI `https://people.<domain>/vpn/`, contract §5.1 "VPN page"), so the popup's callback lands on `/vpn/`, where `/vpn/freshauth-callback.js` runs first.
  - **Pinned three ways:** a Go test over the real `dist/vpn`, a build check over `dist/vpn` (`check-offvpn.mjs`), and a Playwright suite that aborts every request outside `/vpn/` and still adds, renews, renames and removes a device (Review Focus 1).
- **UI:**
  - pure VPN models in `ui/apps/vpn/lib/` (`keys.ts`, `config.ts`, `qr.ts`, `bodies.ts`, `queries.ts`) and components in `ui/apps/vpn/components/`;
  - the delegated SSH page in `ui/apps/people/components/ssh-delegated/` with its model in `ui/apps/people/lib/ssh-delegated.ts`.
- **The QR encoder.** The old UI vendors `qrcode-generator` 2.0.4 unmodified (`web/vendor/qrcode.js`, MIT, sha256 `79ec86f8…791c` in its header, pinned by `TestVPNPageNeverPostsPrivateKey`). This plan vendors **the same file** as `ui/apps/vpn/vendor/qrcode-generator.js`, with a two-line ES-module export appended below the unmodified body and the same header. So there is no new npm dependency, no CDN, and no network fetch. A test pins the header's version and sha256, and that the body above the export matches it. The QR is drawn from `getModuleCount()` / `isDark(r, c)` as React `<rect>`s, never from `createSvgTag()` markup.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency (the QR encoder is the old UI's vendored file). WebCrypto `X25519` (`generateKey`, `exportKey('raw' | 'pkcs8')`). Icons are lucide (`Wifi`, `Plus`, `Lock`, `Copy`, `Download`, `Pencil`, `RefreshCw`, `Trash2`, `Terminal`, `Users`, `Eye`, `CircleX`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md` ("Listener separation": "the people listener only the people export plus the shared VPN, sign-in and impersonation-stop pages it serves today"). Also read:
- **Mockups** (approved as drawn on 2026-12-22, with every API change in their notes): `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 9, 11; ambiguities 1, 8, 9) and `vpn-ssh.html` (workspace root). The generator `../gen/vpnssh.py` names the parts: `INTRO`, `add_card`, `dev_rows`, `list_card`, `config_card`, `rename_sheet`, `remove_dlg`, `renew_dlg`, `status`; `grants_tbl`, `access_tbl`, `ssh`, `grant_sheet`, and the 403 note. Their words are the copy.
- **The old UI:** `web/vpn.html`, `web/vpn.js` (all of it), `web/vendor/qrcode.js`, `web/myssh.js` 130–212 (`renderDelegate`, `grantForm`, `probeDelegate`); `internal/httpapi/webui_vpn_test.go`.
- **Go:** `internal/httpapi/vpn_people.go`, `ssh_people.go` (`peopleSSHRoutes`, `sshDelegate`, `handleDelegatedAccess`), `ssh_admin.go` (`handleSSHGrants(true)`, `handleSSHSaveGrant`, `handleSSHPreviewGrant`), `server.go` (`peopleMux`, `nextUIPages`, `newMux`), `session.go`, `vpn_people_test.go` (`TestVPNAssetsAllowlist`), `people_test.go` (`TestPeopleListenerHasNoAppRoutes`, `peopleAppRoutes`), `nextui_listener_test.go`; `ui/serve.go`, `ui/embed.go`, `ui/serve_test.go`.
- **Core (read only):** `portcullis/group-gate/group-gate.py` `CORE_HOST_CLASSES` and `core_class` (every reading of the path under `/vpn/` → `enrol`).
- **Contract:** §3.3 "Core-host classes (VPN)", §5.1 "VPN page" (the `people-vpn-enrol` router: "Everything the page needs is under this prefix"; "The people listener registers exactly these seven routes under `/vpn/`"), §9.6 (`ssh_access`), §18.12 (grants, privileged).

## Global Constraints

These apply to the whole Plan 9 series and are repeated in every sub-plan.

- Plan 1's, Plan 2's and Plan 4's Global Constraints apply unchanged:
  - the static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes (the one multipart route, `/api/directory/import/review`, keeps its exception);
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; after Go changes `go vet ./... && go test -race ./... && gofmt -l .`; after UI changes `make ui && make ui-check`);
  - Hub time (`useHubTime`, `session.time_zone`; never the browser's zone). The one exception is the impersonation lines, which are UTC ("since 10:02 UTC · until 10:32 UTC", notes ambiguity 7).
- **Where the work lands.** One Hub PR on main per sub-plan, behind `HUB_UI=next` + `HUB_DEV=1`. Merge main into the branch before opening it.
- **The contract page first.** Every API change goes in `portcullis-docs/docs/guides/integration-contracts.md` and its Hub copy `web/docs/integration-contracts.md`, in one docs PR per sub-plan, which merges before its Hub PR. The plan's first task names it.
- **API changes.** Each one ships in the sub-plan whose UI uses it first. It comes with:
  - its Go handler and tests;
  - the OpenAPI update (request and response schemas checked by `checkSchema`, and `x-portcullis-schema: todo` removed);
  - the regenerated client (`cd ui && npm run gen:api`, plus the `client.ts` aliases).

  There are no back-compat shims and no migrations until a release. A field the new UI replaces may stay for the old UI, the CLI or MCP, but nothing reads both.
- **The old UI is frozen.** `web/` isn't edited. The exception is an API change that forces a shared Go handler change; then the old UI must keep working, and its `webui_*` tests stay green. Response bodies and status codes the old UI reads don't change: new facts are added fields or headers.
- **Never weaken access control; fail closed.**
  - Every route keeps its listener and its current access rule.
  - All authorization stays on the server. A `can` flag, a role in `/api/session` or a lock icon is a hint for what to draw; the Hub still refuses.
  - An unknown role, `can` value, kind, code or enum value never enables a write or shows an action.
  - The people listener never serves a Hub page or chunk (`TestPeopleListenerHasNoAppRoutes`, `TestNextUIListenersServeOnlyTheirApp`).
  - **One exception, by design:** 9g's `/vpn/` stays reachable off the VPN, as the old VPN page and its `/vpn/assets/` were, so a person with no device can add their first one. Nothing else is widened.
- **Impersonation.**
  - Everything is read-only while impersonating, and everything stays visible. Every write is a `<Button write>` (or built on it), disabled with `READ_ONLY_REASON`. Reads still work.
  - No fresh sign-in starts while impersonating. `usePeopleFresh()` refuses before any popup, and the Hub refuses an impersonated proof with kind `impersonating` (9.0 Task 1).
  - Impersonation refusals are codes. The UI writes the reason inline from the code, never by parsing the text.
- **Secrets.** These are shown once and are never logged, cached or kept:
  - setup links;
  - passwords (reset, file-share, mail, browser-certificate);
  - VPN configs and private keys;
  - PEM bundles.

  They never appear on argv, in logs, in the audit, in error texts, in URLs, in `localStorage` / `sessionStorage`, in the TanStack cache (a mutation's result is read once, with `gcTime: 0`), or in CI output. They live only in the dialog's React state. Done, Esc, closing and `pagehide` drop them, and no DOM node holds one afterwards.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim. Never "enrol" or "enroll" in people-facing text: say "add" (`TestNoEnrollWording`, 9.0 Task 5).
- **Confirms:**
  - only Plan 2's `confirm()` / `typedConfirm()`, never `window.confirm` or `prompt`;
  - the safe choice (Cancel, Stay, Keep) has the initial focus, and the destructive button is red;
  - a typed confirm is kept only where the old UI typed one (notes choice 5): delete a person, remove all passkeys, reset an administrator's password, delete a group, delete a field, and the stale Keycloak record;
  - a fresh sign-in starts inside the click (`onApprove`, or the click itself), with no `await` before `freshAuth()`.
- **Refusals** show as an inline `role="alert"` next to what they concern (the field, row, card, sheet or dialog), never as a toast. Toasts are for successes only. The UI branches only on `ApiError.kind` / `code` / `field` / `by`, never on message text.
- **Never colour or a `title` alone.** Every badge, membership mark, row state and count carries its word or an `sr-only` label (notes choice 6). A reason the old UI kept in a tooltip is on the page.
- **Sizes and tokens:**
  - touch targets are at least 44 px (`var(--pc-touch)`);
  - warn and danger text use `--pc-warn-text` / `--pc-danger-text`;
  - `<Mono>` is for usernames, group names, ids, serials, fingerprints, keys, hostnames, CIDRs and commands.
  - The shipped font subsets include the Arrows block U+2190–21FF (notes ambiguity 6; 9.0 Task 3 checks it).
- **Forms open in sheets** (full screen below `md`). **Tables become stacked cards below `md`**, with every row action visible (no hover-only actions).
- **Hooks.** Every `data-*` hook and id of a ticked parity line stays on its equivalent element.
- **Server text is text.** Names, reasons, details, labels, history entries and errors are text nodes. A link from server data is drawn only for an `https:` URL (`http:` only on a plain-http page) or a path the app builds itself.
- **Parity.**
  - A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR.
  - Line refs are to `docs/superpowers/ui-parity.md` as of commit `ef572105`. Its people block is unchanged since `71597883`.
  - **Shared keys.** A parity key that has lines in more than one sub-plan (the table under the Parity map) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

Part-specific:
- **Everything the VPN page needs is under `/vpn/`:** its HTML, scripts, styles, fonts, icons, the theme and callback scripts, and every API call. A reference to anything else fails the build (`check-offvpn.mjs`) and the Go test. The VPN export holds exactly one page.
- **The VPN key.** The X25519 private key exists only in the config panel's React state and in the config text built from it. The request bodies are exactly `{name, public_key, code, code_verifier, nonce}` (add) and `{public_key, code, code_verifier, nonce}` (renew). "Done: I saved it", Esc, `pagehide` and unmount overwrite and drop it. The Hub never returns config text.
- **Delegated SSH is the server's call.** The page offers Edit and Delete only on non-privileged grants, and sudo is always `none` in the body. The Hub's `sshDelegate` and the delegable check still refuse everything else.

## Review Focus

1. **Off the VPN, the first device.** With every request outside `people.<domain>/vpn/` aborted (as core's gate does in server mode for a person without a device), the following all work: `/vpn/` loads styled in both themes, shows the people chrome and the banner, adds a device (popup, key, POST, config and QR), renames, renews and removes one. The recorded list of attempted requests outside `/vpn/` is empty: no `/_next/`, `/api/session`, `/theme-init.js`, font, or `/api/me/impersonation/stop`. Pinned in Tasks 1, 2 and 6.
2. **The private key leaves nothing behind.** After an add or a renew:
   - the POST body has exactly the five (or four) keys, and `public_key` is 32 bytes of base64;
   - no request body, URL or header anywhere contains the private key shown in the config;
   - after Done, Esc or `pagehide`, `#vpn-config` is hidden, no DOM node holds the key, and `localStorage`, `sessionStorage` and `indexedDB` are untouched;
   - the TanStack cache holds no `VPNDeviceConfig`.

   Pinned in Tasks 3, 4 and 6.
3. **The popup opens from the click.** Add device validates the name synchronously, then calls `usePeopleFresh(view.fresh_auth)()` with no `await` before it. Renew's dialog does the same inside `onApprove`. A `window.open` spy records a call before the click handler returns. A name of 0 or 65 characters shows "Name the device (1–64 characters)." and opens nothing. A cancelled sign-in shows nothing and makes no key. Pinned in Task 4.
4. **A browser without X25519, and a refused add.** When `generateKey({name: 'X25519'})` throws, the page says "This browser can't make WireGuard keys (X25519): <message>. Try a current Chrome, Firefox or Safari." and posts nothing. A 409 ("at most 3 devices") or a 403 shows the Hub's text inline under Add, never as a toast. No key is kept in either case. While impersonating, Add, Renew, Rename and Remove are disabled with `READ_ONLY_REASON`, and no popup opens. Pinned in Task 4.
5. **Delegated SSH, privileged and hostile.** A privileged grant shows "administrators only" with a lock and no Edit or Delete. A lifetime of 20 says "Use 0 to 12 hours." and keeps Save off. A group named `<img src=x>` and a Who-can-reach row with person `a<b` render as text. A 403 on the grants read shows "Granting SSH access needs the ssh_access permission. Ask an administrator." (from `ApiError.status === 403`, never the text) with no New grant. The nav hides SSH access for bob (9.0's roles). Pinned in Task 5.
6. **The reduced session off the VPN.** `GET /vpn/api/session` has exactly `{user, people_url, time_zone, impersonation, vpn, fresh_auth}` (with `vpn {can_add, why, max_devices}` and `fresh_auth {available, why}`) and nothing else: no roles, email, admin flag, domain, Hub URL or OIDC fields, even for alice. `vpn.can_add` agrees with what `POST /vpn/api/devices` does in every case. Nothing under `/vpn/` is served but the export, its JSON 404 and the eight routes. Pinned in Task 1.

---

### Task 1: The VPN export on the people listener, and `GET /vpn/api/session` (Go)

**Files:**
- Modify (first, as this sub-plan's docs PR), in the docs repo and the Hub copy:
  - contract §5.1 "VPN page": with the new UI the page is a Next export under `/vpn/`, and its scripts, styles and fonts are under `/vpn/_next/` and `/vpn/*.js` instead of `/vpn/assets/`; "Everything the page needs is under this prefix" stays true;
  - the route count under `/vpn/` becomes eight, adding `GET /vpn/api/session`: a reduced session with exactly the fields in this task's Interfaces, never the `/api/session` body (§5.1);
  - "My apps route" goes from thirty-four app routes to thirty-five;
  - §3.3's `enrol` row is unchanged.
- Modify: `ui/embed.go` (doc comment), `ui/serve.go` (`const VPN App = "vpn"`; `appFS` accepts it; `stopsImpersonation` is true for `VPN` HTML too, because the page carries the sign-out form), `ui/serve_test.go`.
- Modify: `internal/httpapi/server.go`:
  - `Server.uiVPN`;
  - `PeopleHandler` builds `s.uiHandler(ui.VPN)` with the same `SignOutOrigins` as people;
  - `peopleMux` registers the subtree `/vpn/` → `http.StripPrefix("/vpn", s.uiVPN)` only when `NextUI`, and `/vpn/api/` → `apiNotFound`.
- Modify: `internal/httpapi/vpn_people.go` (`registerVPNPeople` adds `GET /vpn/api/session` → `s.handleVPNSession`, with `vpnSessionView`), `api/openapi.yaml` (operation `getVpnSession`, `x-portcullis-listener: people`, response `VPNSession` with `additionalProperties: false`), `ui/packages/api/src/schema.d.ts`, `ui/packages/api/src/client.ts` (alias `VPNSession`).
- Modify: `internal/hub/vpn_devices.go`: `func (h *Hub) VPNRights(ctx, user string) VPNRights`, and the add path's pre-checks move into one `vpnAddCheck(ctx, user)` that both `addVPNDevice` and `VPNRights` call, so the hint and the refusal can't drift. `internal/hub/vpn_devices_test.go`.
- Modify: `internal/httpapi/people_test.go` (`peopleAppRoutes` gains `GET /vpn/api/session`; the count test goes from 27 to 28), `internal/httpapi/nextui_listener_test.go`.
- Create: `internal/httpapi/nextui_vpn_test.go`.

**Interfaces:**
- Produces:
  - `ui.VPN App = "vpn"`; `ui.Handler(ui.VPN, opts)` serves `dist/vpn` exactly as Plan 1's handler serves an app (CSP from `dist/vpn/csp.json`, 404 page, traversal refusals).
  - On the people listener with NextUI: `GET /vpn/` → `dist/vpn/index.html`; `GET /vpn/_next/static/…` → that file; `GET /vpn/theme-init.js`, `/vpn/freshauth-callback.js`, `/vpn/favicon.svg` → 200. Anything else under `/vpn/` but `/vpn/api/` is the VPN export's 404 page. `GET /vpn/api/<anything unregistered>` → JSON 404.
  - `GET /vpn/api/session` → 200, `Cache-Control: no-store`, and **exactly** this body (`vpnSessionView`; no other key, at any level):

    ```jsonc
    {
      "user": "bob",                              // X-Forwarded-User, as /api/session's
      "people_url": "https://people.<domain>/",   // nav links and the people Stop page
      "time_zone": "Europe/Rome",                 // the Hub's zone, for the device dates (useHubTime)
      "impersonation": null,                      // or {"admin", "target", "expires_at", "reason"}: the banner, and read-only
      "vpn": {
        "can_add": true,                          // a hint; POST /vpn/api/devices still decides
        "why": null,                              // or "vpn_off" | "not_allowed" | "directory_unavailable" | "device_limit"
        "max_devices": 3                          // devicesPerPersonLocked()
      },
      "fresh_auth": {
        "available": true,                        // false while impersonating or with no OIDC client
        "why": null                               // or "impersonating" | "unavailable"
      }
    }
    ```

    - `impersonation` and `time_zone` count as "the user" here: without them the page would allow writes while impersonated and draw dates in the browser's zone. `impersonation` is the same `sessionImpersonation` as `/api/session` (with 9.0's `reason`).
    - `vpn` comes from `h.VPNRights(ctx, user)`, which runs the add path's own checks (`vpnAddCheck`: built-in VPN on, directory reachable, `vpnUserOK`, under the device limit). While impersonated it is the **target's** rights, as every read is. The page is read-only anyway (`impersonation` is set), and `RefuseWhileImpersonated` still refuses the POST.
    - `fresh_auth` carries no URLs and no client id. The popup's `authorize_url`, `client_id` and `redirect_uri` stay in `GET /vpn/api/devices`' `fresh_auth`, as today.
    - `VPNRights{CanAdd bool; Why string; MaxDevices int}`; an unknown `why` on the client is treated as `can_add: false`.
  - Without NextUI nothing changes: `GET /vpn/{$}` and `/vpn/assets/{file}` stay the old page and `TestVPNAssetsAllowlist` is unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `TestVPNSession` (`nextui_vpn_test.go`):
    - **the exact key set:** on the people listener, bob's `GET /vpn/api/session` decodes into `map[string]any` whose keys are exactly `{user, people_url, time_zone, impersonation, vpn, fresh_auth}`; `vpn`'s are exactly `{can_add, why, max_devices}` and `fresh_auth`'s exactly `{available, why}`. It is `no-store`;
    - **no other session field:** for alice (an administrator with every permission, so `/api/session` holds the most), none of `/api/session`'s other keys (`roles`, `email`, `is_admin`, `bootstrap_admin`, `domain`, `hub_url`, `portal_name`, `listener`), and none of the strings `authorize_url`, `client_id`, `redirect_uri`, appears anywhere in the raw body. The test derives the forbidden list from `reflect` over `sessionView`'s json tags minus the six allowed, so a field added to `/api/session` later is forbidden here by default;
    - **the rights:** bob in the VPN group → `can_add: true, why: null`; dana outside it → `false, "not_allowed"`; bob at the limit → `false, "device_limit"`; the VPN off → `false, "vpn_off"`; the directory down → `false, "directory_unavailable"`. In each case `POST /vpn/api/devices` refuses (or allows) the same way;
    - while impersonated it carries the impersonation (with `reason`), the target's `vpn`, and `fresh_auth: {available: false, why: "impersonating"}`;
    - the Hub listener answers 404;
    - with no `X-Forwarded-User` it answers 401.
  - `TestVPNRights` (`internal/hub/vpn_devices_test.go`): `VPNRights` and `AddVPNDevice` agree in all five cases above.
  - **Everything else stays unreachable off the VPN** (`TestVPNOffVPNSurface`, `nextui_vpn_test.go`): the people listener's registered patterns under `/vpn/` are exactly the subtree `/vpn/` (the export), `/vpn/api/` (`apiNotFound`) and the eight `/vpn/api/…` routes, and no other pattern starts with `/vpn`. It reads them from `peopleMux`'s route list, as `TestPeopleListenerHasNoAppRoutes` does. Core's gate opens only `/vpn/` off the VPN (class `enrol`, §3.3, unchanged by this plan); this test pins that the Hub serves nothing else there. `TestVPNExportOffVPN` below pins that the page needs nothing outside it.
  - `TestNextUIVPNExport` (MapFS with `dist/hub`, `dist/people`, `dist/vpn`), on the people listener:
    - `/vpn/` → the VPN index with its CSP (the manifest's hashes, `form-action` with the sign-out origins);
    - `/vpn/_next/static/chunks/vpnonly.js` → 200;
    - `/vpn/_next/static/chunks/peopleonly.js` (present only in `dist/people`) → 404;
    - `/vpn/people/`, `/vpn/signin/`, `/vpn/../index.html`, `/vpn/%2e%2e/x`, `/vpn/_next/../index.html` → 404;
    - `/vpn/api/nope` → JSON 404, not HTML;
    - `/vpn/api/devices` → the device list, unchanged.

    On the Hub listener, `/vpn/` and `/vpn/_next/static/chunks/vpnonly.js` → 404 (the Hub export's 404, never the VPN page). `dist/people` never serves `/vpn/`, because no `vpn/` directory exists in it (`check-dist.mjs`, Task 2).
  - `TestVPNExportOffVPN` (`nextui_vpn_test.go`, against the **built** `ui/dist`; it skips with `make ui`'s message when it's missing, as Plan 1's real-dist tests do):
    - every `src`, `href` (link, script, icon, preload) and CSS `url(...)` in `dist/vpn/**/*.html` and `dist/vpn/**/*.css` starts with `/vpn/`, or is a `data:` URL, a `#` fragment, or an `<a href>` to `https://`;
    - each `/vpn/` one answers 200 through `PeopleHandler()`;
    - the export has exactly one HTML page besides `404.html`.
  - `TestPeopleListenerHasNoAppRoutes` (updated): the only new route is `GET /vpn/api/session`. `nextui_listener_test.go`: the only new NextUI page pattern is `/vpn/`, replacing `GET /vpn/{$}` and `GET /vpn/assets/{file}`.
  - `ui/serve_test.go`, `TestVPNAppServes`: `HandlerFS(fsys, VPN, opts)` refuses a missing `dist/vpn/index.html` or `csp.json`, and `stopsImpersonation(VPN, "index.html")` is true.
  - `TestOpenAPIVPNSession`: `checkSchema` for `getVpnSession`.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run 'VPNSession|VPNOffVPNSurface|NextUIVPNExport|VPNExportOffVPN|PeopleListenerHasNoAppRoutes|NextUIListeners|OpenAPIVPNSession' ./internal/hub/ -run VPNRights ./ui/ -run VPNAppServes`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - Register `/vpn/api/session` through `registerVPNPeople`, so the Hub listener never gets it.
  - `handleVPNSession` builds `vpnSessionView` field by field. It never embeds or copies `sessionView`.
  - The subtree handler sits only in `peopleMux`. `Handler()` (the Hub listener) is untouched.
  - `RefuseWhileImpersonated`, `CSRF`, `ProxySecret` and `leaderGate` wrap it as they wrap every people route.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` (after `make ui`, so `TestVPNExportOffVPN` runs). Expected: PASS. `TestVPNAssetsAllowlist` and `TestVPNPageNeverPostsPrivateKey` are unchanged and green: the old UI is frozen.
- [ ] **Step 5: Commit** `feat(people): serve the VPN export under /vpn/ and a reduced session at /vpn/api/session`.

### Task 2: The `ui/apps/vpn` export, the off-VPN build check, and the chrome without non-`/vpn/` calls

**Files:**
- Create: `ui/apps/vpn/{package.json,next.config.ts,tsconfig.json,postcss.config.mjs}`, `ui/apps/vpn/app/{layout.tsx,page.tsx,vpn-shell.tsx}`, `ui/apps/vpn/public/{favicon.svg}`, `ui/apps/vpn/test/{layout.test.tsx,vpn-shell.test.tsx,session.test.tsx}`, `ui/packages/ui/src/shell/{chrome-context.tsx,chrome-context.test.tsx}`.
- Create: `ui/scripts/check-offvpn.mjs`, `ui/scripts/check-offvpn.test.mjs`.
- Modify:
  - `ui/package.json`: `build` gains `npm run build -w apps/vpn`, then `hoist-theme-init.mjs dist/vpn --base /vpn`, `csp-manifest.mjs dist/vpn` and `check-offvpn.mjs dist/vpn`;
  - `ui/scripts/copy-exports.mjs`: `apps` gains `vpn`, and it copies `theme-init.js` / `freshauth-callback.js` into `dist/vpn` as into the others;
  - `ui/scripts/hoist-theme-init.mjs` and `check-theme-init.mjs`: a `--base` prefix for the two script paths, default `''`;
  - `ui/scripts/check-dist.mjs`: `apps` gains `vpn`, and `dist/people/vpn/` must not exist.
- Modify in `ui/packages/ui/src/`:
  - `shell/chrome-context.tsx` (new): `ChromeContext` / `useChrome(): Chrome`, where `Chrome = {user: string; peopleURL: string; timeZone: string; impersonation: SessionImpersonation | null}`. These are the only session facts the shared chrome and hooks read;
  - `shell/session.tsx`: Plan 1's `SessionProvider` (still `/api/session`, unchanged) also provides `ChromeContext` from the `Session`. `useSession()` stays for code that needs the full session; it throws outside a `SessionProvider`, so the VPN export can't call it by mistake;
  - `shell/providers.tsx`: `AppProviders({session: 'full' | 'none'})`, required. `'none'` mounts the query client and theme but no `SessionProvider`;
  - `useCanWrite`, `useHubTime` (Plan 4) and `usePeopleFresh` (9.0) read `useChrome()` instead of `useSession()` (`impersonation`, `timeZone`). Their tests run under both providers;
  - `shell/impersonation-banner.tsx`: `ImpersonationBanner({stop?: 'post' | 'link'})`, where `'link'` renders Stop as `<a id="pc-imp-stop" href={peopleStopURL(people_url)}>`, as the Hub's does;
  - `people/people-shell.tsx`: it splits into `PeopleChrome({nav, banner, signOut, header?, children})`, which reads only `useChrome()` and makes no API call of its own, and the people app's `PeopleShell`, which is `PeopleChrome` plus `peopleNav(useRoles())`, the Other sites, the domain header, the POSTing banner and `SignOutForm`. Their tests change to match.
- Modify: `ui/apps/hub/app/layout.tsx`, `ui/apps/people/app/layout.tsx` (pass `session="full"`).
- Create: `ui/apps/vpn/lib/session.tsx`: `VPNSessionProvider`, which reads `GET /vpn/api/session` (typed `VPNSession`, query key `['vpn-session']`) and provides `ChromeContext` from it, plus `useVPNSession()` for `vpn` and `fresh_auth`. Until it loads, the page shows the loading state and no action; an error shows the inline alert and no action.

**Interfaces:**
- **`next.config.ts`:** `{output: 'export', basePath: '/vpn', trailingSlash: true, poweredByHeader: false, images: {unoptimized: true}}`.
- **`layout.tsx`:**
  - `<head>` starts with `<script src="/vpn/freshauth-callback.js">` and then `<script src="/vpn/theme-init.js">`, both blocking (`TestMySignInLoadsCallbackFirst`'s rule for this page);
  - `metadata` has `title: 'VPN devices'` and `icons: '/vpn/favicon.svg'`;
  - the body is `<AppProviders session="none"><VPNSessionProvider><VPNShell>{children}</VPNShell></VPNSessionProvider></AppProviders>`.
- **`<VPNShell>`** is `PeopleChrome` with:
  - `nav`: the `PEOPLE_NAV` rows with `who: 'all'` only (the body has no roles), each `{native: true, href: chrome.peopleURL + item.href.slice(1)}`, with the VPN item current. `peopleURL` must pass `safeURL`; otherwise the nav has no links but VPN devices;
  - no `header` (no domain or portal name in the body) and no Other sites;
  - `banner={<ImpersonationBanner stop="link" />}`;
  - `signOut`: `<SignOutForm>` when not impersonating; while impersonating, a link "Stop and sign out" to the people Stop page.
- **`check-offvpn.mjs <dir>`** exits 1, naming file and match, when any of these holds:
  - an HTML `src` / `href` (but `<a href="https://…">` and `#…`) or a CSS `url()` (but `data:`) doesn't start with `/vpn/`;
  - a JS chunk under `_next/` contains a string literal matching `["'\`]/(api|_next|static)/` that isn't preceded by `/vpn`, or the literals `'/theme-init.js'` / `'/freshauth-callback.js'`;
  - there is more than one HTML page besides `404.html`.

- [ ] **Step 1: Write the failing tests.**
  - `check-offvpn.test.mjs`, `passes a /vpn/-only export; names each outside reference` (fixtures: a chunk with `"/api/session"` fails; `"/vpn/api/session"` passes; `<script src="/_next/x.js">` fails; `url(/vpn/_next/static/media/a.woff2)` passes; `url(data:…)` passes; two pages fail).
  - `vpn-shell.test.tsx`, `every nav link is native and absolute to people_url` (People → `https://people.example.org/`, Groups → `https://people.example.org/groups/`; VPN devices is current, with `aria-current="page"`).
  - `vpn-shell.test.tsx`, `impersonating: Stop and "Stop and sign out" are links to the people Stop page, no POST` (a `fetch` spy sees no `/api/me/impersonation/stop`).
  - `layout.test.tsx`, `callback script first, then theme-init, both under /vpn/`.
  - `session.test.tsx` (`ui/apps/vpn/test/`), `reads only /vpn/api/session and fills the chrome` (`/vpn/api/session` is fetched; `/api/session` is never fetched; `useChrome()` gives its `user`, `people_url`, `time_zone` and `impersonation`; `useSession()` throws inside the VPN tree).
  - `vpn-shell.test.tsx`, `only the everyone items; no Other sites, no domain` (SSH access, Setup, Portal and Hub are absent even when the fixture has `vpn.can_add`).
  - `chrome-context.test.tsx` (`packages/ui/src/shell/`), `the full session fills the chrome` (Plan 1's `SessionProvider` provides the same four facts), and `useCanWrite` / `useHubTime` / `usePeopleFresh` give the same answers under both providers.
  - `people-shell.test.tsx` (9.0's) stays green through `PeopleShell`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/vpn packages/ui/src/shell packages/ui/src/people scripts/check-offvpn.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command, then `make ui && make ui-check` (the build runs `check-offvpn.mjs dist/vpn` and `check-dist.mjs`). Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): the VPN export under /vpn/, its chrome without non-/vpn/ calls, and the off-VPN build check`.

### Task 3: The VPN model: keys, config text, QR, bodies, queries (pure)

**Files:**
- Create in `ui/apps/vpn/lib/`: `keys.ts`, `config.ts`, `qr.ts`, `bodies.ts`, `queries.ts`, with tests in `ui/apps/vpn/test/` (`keys.test.ts`, `config.test.ts`, `qr.test.ts`, `bodies.test.ts`, `vpn-safety.test.ts`).
- Create: `ui/apps/vpn/vendor/qrcode-generator.js` (the old vendored file, its header and body unmodified, plus `export default qrcode;`), `ui/apps/vpn/vendor/qrcode-generator.d.ts`.

**Interfaces:**

```ts
// keys.ts: WebCrypto X25519; WireGuard's form (raw public key, private = last 32 bytes of PKCS#8), base64.
type KeyPair = { publicKey: string; privateKey: string };
async function makeKeyPair(): Promise<KeyPair>; // zero-fills every intermediate Uint8Array
class NoX25519Error extends Error {}            // generateKey/exportKey threw; message is the browser's

// config.ts: the old configText, line for line (MTU included).
type VPNDeviceConfig = { address: string; server_public_key: string; endpoint: string; allowed_ips: string; dns: string; mtu: number };
function configText(cfg: VPNDeviceConfig, privateKey: string): string;
function confFilename(deviceName: string): string; // [A-Za-z0-9._-] kept, others "_", max 64, + ".conf"; "" → "wireguard.conf"

// qr.ts
function qrMatrix(text: string): boolean[][]; // qrcode(0, 'M'), addData, make; rows of isDark

// bodies.ts: the only request bodies the page sends.
function addBody(name: string, publicKey: string, p: FreshAuthProof): { name: string; public_key: string; code: string; code_verifier: string; nonce: string };
function renewBody(publicKey: string, p: FreshAuthProof): { public_key: string; code: string; code_verifier: string; nonce: string };
function nameProblem(name: string): '' | 'Name the device (1–64 characters).'; // after trim

// queries.ts
type VPNDevicesView = { devices: VPNDeviceView[]; fresh_auth: FreshAuthInfo | null };
function useMyVPNDevices(): UseQueryResult<VPNDevicesView>;               // ['vpn', 'me'], GET /vpn/api/devices
function useAddDevice(), useRenewDevice(id): UseMutationResult<VPNDeviceConfig, ApiError, …>; // gcTime: 0, no onSuccess cache write; invalidate ['vpn','me']
function useRenameDevice(), useRemoveDevice();                            // PUT {name} / DELETE; invalidate ['vpn','me']
```

- [ ] **Step 1: Write the failing tests.**
  - `keys.test.ts`, `X25519 raw public and the PKCS#8 tail, intermediates zeroed` (a fake `crypto.subtle` with fixed exports: the public key is the base64 of the raw 32 bytes, and the private key is that of the PKCS#8 export's last 32 bytes; the export arrays read all zeros afterwards; a throwing `generateKey` → `NoX25519Error`).
  - `config.test.ts`, `the old config text` (the contract's `VPNDeviceConfig` example → exactly `[Interface]\nPrivateKey = K\nAddress = 10.213.0.5/32\nDNS = 10.213.0.1\nMTU = 1280\n\n[Peer]\nPublicKey = …\nAllowedIPs = 10.213.0.1/32\nEndpoint = portcullis.example.com:51820\nPersistentKeepalive = 25\n`), and `filenames` (`bob laptop/../x` → `bob_laptop_.._x.conf`).
  - `qr.test.ts`, `the vendored encoder, pinned` (the file's header names `qrcode-generator 2.0.4` and sha256 `79ec86f82856005b1c887905cfccfcfbec3821ca61c7fd5a952faa5f778f791c`; the sha256 of the bytes above the appended export equals the old `web/vendor/qrcode.js` body's; `qrMatrix('[Interface]')` is a square of the expected module count with the three finder patterns dark).
  - `bodies.test.ts`, `only the name, the public key and the proof` (`TestVPNPageNeverPostsPrivateKey`'s body rule: `Object.keys(addBody(…))` is exactly the five, `renewBody` the four; `nameProblem('')`, 65 characters → the message; `' a '` → `''`).
  - `vpn-safety.test.ts`, `no storage, no markup, no logging` (it reads `ui/apps/vpn/**` but `vendor/`, and asserts there is no `localStorage`, `sessionStorage`, `indexedDB`, `document.cookie`, `console.log`, `dangerouslySetInnerHTML`, `innerHTML` or `createSvgTag`, and no `privateKey` in any `bodies.ts` / `queries.ts` call).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/vpn/test`. Expected: FAIL.
- [ ] **Step 3: Implement.** Copy `web/vendor/qrcode.js` byte for byte (Write, not a shell copy into the repo), then append the export lines.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): VPN keys, config text, vendored QR encoder and the only request bodies`.

### Task 4: The VPN devices page

**Files:**
- Create in `ui/apps/vpn/components/`: `vpn-page.tsx`, `add-card.tsx`, `config-panel.tsx`, `device-list.tsx`, `rename-sheet.tsx`, `device-dialogs.ts` (Remove and Renew through `confirm()`), each with a test.
- Modify: `ui/apps/vpn/app/page.tsx` (it renders `<VPNPage />`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<VPNPage>`:** the header "VPN devices" with "Your devices on the Portcullis VPN", then:
  - `<p id="vpn-intro">` with the intro text verbatim ("Connect your own devices to the Portcullis VPN. A new device needs a fresh sign-in; its private key is made in this browser and never leaves it.");
  - `<AddCard>`, `<ConfigPanel>` when a config is shown, and `<DeviceList>`;
  - `<p id="vpn-status" role="status">` for progress text ("Signing in…" from the fresh-auth `onStatus`, "Adding…").
  - A failed read shows "Couldn't load your devices: <text>." with *Try again*, `role="alert"`.
- **`<AddCard>`** (`<section id="vpn-add">`):
  - When `fresh_auth` is null, or the session's `fresh_auth.available` is false with `why: "unavailable"`: only "Adding a device isn't available right now.".
  - When the session's `vpn.can_add` is false, a line from `vpn.why` replaces the form: `vpn_off` "The VPN is off.", `not_allowed` "You are not allowed to use the VPN." (the Hub's words), `directory_unavailable` "The directory is unavailable: try again later.", `device_limit` "You have the most devices allowed (<max_devices>). Remove one to add another.". An unknown `why` shows "Adding a device isn't available right now." and no form. It is a hint: a POST refusal still shows the Hub's text inline.
  - Otherwise: "Add a device", the label "New device name" for `<Input id="vpn-name" data-vpn-name maxLength={64} autoComplete="off" placeholder="for example bob-phone">`, *Add device* (`<Button write>` with the lock icon, `data-vpn-act="add"`), and "You sign in again in a small window to confirm it's you. Name: 1–64 characters.".
  - **The click, in this order:**
    1. `nameProblem` (inline `role="alert"` under the field; it stops there);
    2. `usePeopleFresh(view.fresh_auth)({onStatus})`, called synchronously (Review Focus 3);
    3. after the proof, `makeKeyPair()`;
    4. `useAddDevice` with `addBody`;
    5. on 201, `showConfig(name, cfg, keys.privateKey)`, then `keys.privateKey = ''`, the input cleared and the list refetched.

    A `FreshAuthError` shows its message inline, except `cancelled`, which shows nothing. `NoX25519Error` shows the mockup's line, and a refusal shows its text inline (Review Focus 4). On any failure the key pair is dropped.
- **`<ConfigPanel name cfg privateKey onDone>`** (`<section id="vpn-config" role="region" aria-label="One-time configuration">`):
  - the lock icon and "**<name>**: import this configuration into WireGuard now. It is shown only once.";
  - `<div data-vpn-qr>` holding the `<svg role="img" aria-label="QR code of the configuration">` drawn from `qrMatrix(text)` (white quiet zone, black modules, in both themes);
  - `<pre data-vpn-conf>` with the text (`<Mono>`).
  - Then *Copy* (`data-act="copy-secret"`, the toast "Copied."), *Download .conf* (a `Blob` with `URL.createObjectURL`, `<a download={confFilename(name)}>` clicked once and the URL revoked at once), and *Done: I saved it* (`data-vpn-act="close"`).
  - Then "Scan the code with the WireGuard app on a phone, or import the file on a computer. Done forgets the private key; Renew makes a new one if you lose it.".
  - Done, Esc, `pagehide` and unmount call `onDone`, which sets the page's `secret` state to `null`. The panel is then not rendered, so `#vpn-config` is absent.
- **`<DeviceList>`** (`<section id="vpn-list">`, "Your devices") is a `DataTable` with Device, Provider, Address (`<Mono>`), Last seen (`ago(last_seen)` or "never", then the word `online` or `offline`) and Expires (`dateTime(expires)` date part, or "never"). Below `md` it shows stacked cards.
  - Each row carries `data-vpn-id={id} data-vpn-name={name}`.
  - **`managed` rows:** *Rename* (`data-vpn-act="rename"`), *Renew* with the lock (`data-vpn-act="renew"`) and *Remove…* (`data-vpn-act="remove"`), all `<Button write>`.
  - **Other rows:** "managed in <provider_label>" as text.
  - Empty: "No VPN devices yet.".
- **`<RenameSheet device>`** (was `prompt()`): "Rename <name>" / "Only the label changes; the device keeps working.", with the field "Device name" (`maxLength` 64, "1–64 characters", `nameProblem`), Cancel and *Rename* (`PUT {name}`). A refusal stays in the sheet. Success shows the toast "Renamed." and closes it.
- **Remove** (`confirm`, was `confirm()`): "Remove <name>?" / "It can't connect any more. To use it again, add it as a new device.", with Cancel focused and the red *Remove*. It sends `DELETE`. A refusal shows inline on the row.
- **Renew** (`confirm`; it used to start a fresh sign-in straight away, notes ambiguity 8): "Renew <name>?" / "This makes a new key in this browser and shows a new configuration once. The old configuration stops working; import the new one on the phone." plus the fresh line "A fresh sign-in follows.", with Cancel focused and *Renew* with the lock. `onApprove` calls `usePeopleFresh(view.fresh_auth)` first, then makes the key, posts `renewBody`, and shows the config, as Add does.
- **Impersonating:** every write above is disabled with `READ_ONLY_REASON`, and the list still reads.

- [ ] **Step 1: Write the failing tests.**
  - `add-card.test.tsx`, `the popup opens inside the click; a bad name opens nothing` (Review Focus 3: the `window.open` spy is called before `fireEvent.click` returns; `''` and 65 characters → the message and no spy call; a `cancelled` error → nothing shown, `makeKeyPair` not called).
  - `add-card.test.tsx`, `add: the five-key body, the config shown, the key dropped` (Review Focus 2, `TestVPNPageNeverPostsPrivateKey`'s UI half: a `fetch` spy's body is exactly the five keys, and the shown `PrivateKey = …` value appears in no request).
  - `add-card.test.tsx`, `no X25519, 409 and 403 stay inline; adding off` (Review Focus 4: the X25519 line, "at most 3 devices" as `role="alert"`, no toast; `fresh_auth: null` → "Adding a device isn't available right now.").
  - `config-panel.test.tsx`, `once: QR, text, Copy, Download; Done, Esc and pagehide drop it` (`#vpn-config`, `data-vpn-qr`, `data-vpn-conf`, `data-vpn-act="close"`; after each of the three, `document.body.textContent` lacks the key; `URL.revokeObjectURL` is called with the download's URL).
  - `device-list.test.tsx`, `rows with their words; managed rows have the actions; others say where` (`#vpn-list`, `data-vpn-id`, `data-vpn-name`, `data-vpn-act` with `rename`, `renew`, `remove`; `Laptop <b>` is literal; "managed in NetBird"; times in Hub time with `TZ=Pacific/Auckland` and the Hub in `Europe/Rome`).
  - `rename-sheet.test.tsx`, `rename in a sheet, not a prompt` (`PUT /vpn/api/devices/d2` with `{name: 'bob-old-laptop'}`; an empty name → the message, and no request).
  - `device-dialogs.test.tsx`, `remove asks with Cancel focused` (the old confirm `'Remove ' + dev.name + …`: Cancel sends nothing; Remove sends `DELETE /vpn/api/devices/d2`).
  - `device-dialogs.test.tsx`, `renew asks first, then the popup from the Renew click, then the four-key body` (`fresh('renew')`).
  - `vpn-page.test.tsx`, `ids and the intro; impersonating disables every write` (`#vpn-intro`, `#vpn-add`, `#vpn-list`, `#vpn-status`; with `impersonation` set, Add device, Rename, Renew and Remove are disabled with `READ_ONLY_REASON` and no popup opens).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/vpn/components`. Expected: FAIL.
- [ ] **Step 3: Implement.** The mutation results are read in the mutation's `onSuccess` callback of the click and never stored in a query.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the VPN lines. See the Parity map. `data-vpn-id`, `data-vpn-name` and `PortcullisFreshAuth.start` follow the shared-key rule.
- [ ] **Step 6: Commit** `feat(ui): VPN devices page: add with a fresh sign-in, config and QR once, rename, renew, remove`.

### Task 5: Delegated SSH access at `/ssh/`

**Files:**
- Create: `ui/apps/people/lib/ssh-delegated.ts` and `ui/apps/people/test/ssh-delegated.test.ts`.
- Create in `ui/apps/people/components/ssh-delegated/`: `delegated-page.tsx`, `grant-sheet.tsx`, `access-table.tsx`, each with a test.
- Modify: `ui/apps/people/app/ssh/page.tsx` (it replaces 9.0's placeholder with `<DelegatedSSHPage />`), `ui/parity-ticks.json`.

**Interfaces:**

```ts
// ssh-delegated.ts (people listener, /api/ssh/delegated/*)
type DelegatedGrant = { id: string; group: string; host_group: string; accounts: string[]; sudo: string;
  ttl_hours: number; effective_ttl_hours: number; privileged: boolean };
type DelegableHostGroup = { id: string; label?: string };
type AccessRow = { person: string; account: string; host?: string; sudo?: boolean; via: string[]; status: string };
type GrantForm = { group: string; host_group: string; own: boolean; shared: string; ttl: string };
function formOf(g: DelegatedGrant | null, hgs: DelegableHostGroup[]): GrantForm; // new: own account on, the first host group, ttl "0"
function grantBody(f: GrantForm): { group: string; host_group: string; accounts: string[]; sudo: 'none'; ttl_hours: number };
  // accounts: ['{username}'] when own, then words(shared) (Plan 6's split on spaces and commas)
function ttlProblem(ttl: string): '' | 'Use 0 to 12 hours.';     // an integer 0–12
function accountsText(accounts: string[]): string;               // '{username}' → "own account"; joined ", "
function useDelegatedGrants(): UseQueryResult<{ grants: DelegatedGrant[]; host_groups: DelegableHostGroup[] }>; // ['ssh','delegated']
function useDelegatedAccess(id: string | null): UseQueryResult<{ rows: AccessRow[] }>;  // enabled when id; ['ssh','delegated','access',id]
function usePreviewGrant(): UseMutationResult<{ rows: AccessRow[] }, ApiError, GrantForm>; // POST …/grants/preview
function useSaveGrant(id?: string), useDeleteGrant();           // POST | PUT …/grants[/{id}], DELETE; invalidate ['ssh','delegated']
```

- **`<DelegatedSSHPage>`** has the header "SSH access" with "Grant groups access to the host groups administrators made delegable. sudo, root and forwarding stay with administrators." and *New grant* (`<Button write>`, only when `host_groups` isn't empty).
  - **The card** is `<section data-ssh-delegate-form>`, "Grants on delegable host groups":
    - one *Who can reach <id>* button per host group, which loads `<AccessTable title="Who can reach <id>">` below;
    - the grants `DataTable` (Group as a link to `groupHref`, Host group `<Mono>`, Accounts `accountsText`, Certificate lifetime "<effective> h" with "default (<n> h)" when `ttl_hours` is 0). Each row carries `data-ssh-grant={id}`. A privileged row has the lock and "administrators only" instead of buttons; the others have *Edit* and *Delete…*. Below `md` the rows stack;
    - then a `role="status"` line.
  - **Empty states:** no host groups → "No host group is delegable yet." (no New grant); no grants → "No grants on delegable host groups.".
  - **403** on the grants read (`ApiError.status === 403`) → the warn note "Granting SSH access needs the ssh_access permission. Ask an administrator.", and nothing else. Any other error → "<text>" with *Try again*, `role="alert"`.
- **`<GrantSheet grant hgs>`** (was an inline form; full screen below `md`) is titled "New grant" / "Edit grant", with the sub "<group> → <host group>". Its fields:
  - Group: `PickInput kind="group"`, "a group you manage";
  - Host group: a select of "<id> — <label>";
  - the checkbox "Each member's own account";
  - "Shared accounts (comma separated)" (`<Mono>`);
  - "Certificate lifetime in hours" (number 0–12), with the hint "1–12; 0 = the default (4 h)" and `ttlProblem` inline;
  - the line "sudo: none (only administrators grant sudo).".

  *Preview* posts `grantBody` and shows `<AccessTable title="Who could reach what with this grant">` inside `<div data-ssh-preview>`. A preview for an older form (the fields changed while it was in flight) is dropped. Cancel and *Save* (off while `ttlProblem`) send POST or PUT. A refusal stays in the sheet as `role="alert"`, and success closes it with the toast "Grant saved.".
- **Delete** (`confirm`, was `confirm('Delete this grant?')`): "Delete the grant <group> → <host group>?" / "Members of <group> can't get new certificates for <host group>. Certificates already issued keep working until they expire (up to <effective> h).", with Cancel focused and the red *Delete*.
- **`<AccessTable rows title>`** has the columns Person (a link to `personHref`), Account (`<Mono>`), Host ("—"), sudo ("yes"), Via and Status (the word `ok`, or the row's own status word in amber). It reads "Nobody." when empty.

- [ ] **Step 1: Write the failing tests.**
  - `ssh-delegated.test.ts`, `body: own account first, words split, sudo none` (`{own: true, shared: 'deploy, ci', ttl: '8'}` → `{accounts: ['{username}', 'deploy', 'ci'], sudo: 'none', ttl_hours: 8}`); `lifetime bounds` (`'20'`, `'-1'`, `'1.5'` → "Use 0 to 12 hours."; `'0'` → `''`).
  - `delegated-page.test.tsx`, `grants with their hooks; privileged is administrators only` (`data-ssh-delegate-form`, `data-ssh-grant="g1"`; `g3` has "administrators only" and no Edit or Delete; `<img src=x>` as a group name is text; Review Focus 5).
  - `delegated-page.test.tsx`, `403 says why; empty states` (the note; no New grant; "No host group is delegable yet.").
  - `delegated-page.test.tsx`, `delete asks with Cancel focused` (the old `'Delete this grant?'` line: Cancel sends nothing; Delete sends `DELETE /api/ssh/delegated/grants/g1`).
  - `grant-sheet.test.tsx`, `preview in data-ssh-preview; a stale preview is dropped; Save sends the body` (`data-ssh-preview`; PUT `/api/ssh/delegated/grants/g1`).
  - `access-table.test.tsx`, `rows as text with words` (`a<b` literal; "no sign-in method" in amber with its word).
  - Impersonation disables New grant, Edit, Delete and Save with `READ_ONLY_REASON`; Preview and Who can reach still work. Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/ssh-delegated.test.ts apps/people/components/ssh-delegated`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the delegated SSH lines.
- [ ] **Step 6: Commit** `feat(ui): delegated SSH access: grants, sheet with Preview, Delete, Who can reach`.

### Task 6: Playwright: off-VPN reachability, the VPN page, delegated SSH; the parity check

**Files:**
- Create: `ui/e2e/people-vpn.spec.ts`, `ui/e2e/people-ssh.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (adds the exported `routeVPN` and `routeSSH` helpers only).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data:
  - `_vpn_api_devices.json` (bob-phone online, bob-laptop, bob-tablet in NetBird; `fresh_auth` with `redirect_uri` `<PEOPLE_URL>/vpn/`);
  - `_vpn_api_devices_empty.json` (no devices, `fresh_auth: null`);
  - `_vpn_api_session.json` (bob, exactly the six keys of Task 1, `vpn.can_add: true`), `_vpn_api_session_impersonating.json`, `_vpn_api_session_limit.json` (`can_add: false, why: "device_limit"`);
  - `_api_ssh_delegated_grants.json` (g1–g3, host groups lab and media);
  - `_api_ssh_delegated_access_lab.json`.

**Interfaces:**
- `routeVPN(page, scenario: 'base' | 'empty' | 'full' | 'impersonating' | 'offvpn')`. The `'offvpn'` scenario installs, on the page only (not the fresh-auth popup), a route that **aborts every request to `PEOPLE_URL` whose path doesn't start with `/vpn/`** and records it in `blocked: string[]`. It also aborts every non-loopback request, as Plan 1's `impersonation.spec.ts` does.
- `routeSSH(page, scenario: 'dana' | 'bob-403' | 'empty' | 'impersonating')`.

- [ ] **Step 1: Write the failing specs.** For each project and theme:
  - `people-vpn.spec.ts`, `off the VPN: the first device, end to end` (Review Focus 1, `offvpn` + `empty`, then the devices fixture after the add):
    - `/vpn/` loads styled, with the chrome and the intro;
    - Add device with "bob-work-laptop" opens the fake authorize popup, whose callback lands on `/vpn/?code=…`;
    - the POST body has exactly the five keys;
    - the config and the QR show; Copy, Download and Done work;
    - then Rename, Renew (dialog, popup, four keys) and Remove (dialog);
    - at the end `blocked` is `[]`;
    - in an engine whose `crypto.subtle.generateKey({name: 'X25519'})` rejects (checked with `page.evaluate` first), it asserts the X25519 message instead and that nothing was posted.
  - `people-vpn.spec.ts`, `the key leaves nothing behind` (Review Focus 2: the shown `PrivateKey` value is in no request's URL, headers or body; after Done, `#vpn-config` is absent, `page.content()` lacks the key, and the storage of every kind is empty).
  - `people-vpn.spec.ts`, `impersonating: read-only, Stop is a link` (the banner, Add and Renew disabled with the reason, `blocked` is `[]`, and Stop's `href` is the people Stop page).
  - `people-vpn.spec.ts`, `phone`: at 390 the rows are cards with every action visible, the Rename sheet is full screen, and there is no horizontal scroll.
  - `people-ssh.spec.ts`, `dana grants, previews and reaches` (Who can reach lab; Edit grant, Preview and Save; Delete asks); `bob-403` (the note; the nav has no SSH access); `impersonating` (writes disabled; Preview works).
  - Every test asserts axe, no horizontal scroll, and no console or CSP errors. The VPN page's CSP comes from `dist/vpn/csp.json`.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-vpn.spec.ts people-ssh.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this map's lines ticked. The shared keys are ticked here only if 9b, 9e and 9f have merged; otherwise they wait, with this plan's tests named in the PR.
- [ ] **Step 6: Commit** `test(ui): VPN page off the VPN and delegated SSH, in three engines, two viewports and both themes`.

---

## Parity map (9g: 25 lines)

Keys are `people.<domain> (Plan 9) | <item>`. Paths are under `ui/apps/vpn/` unless they say otherwise. "e2e" means `ui/e2e/people-vpn.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestVPNPageNeverPostsPrivateKey` | 3, 4, 6 | `test/bodies.test.ts::only the name, the public key and the proof`, `test/vpn-safety.test.ts::no storage, no markup, no logging`, `components/add-card.test.tsx::add: the five-key body, the config shown, the key dropped`, e2e `the key leaves nothing behind` |
| ids `#vpn-intro`, `#vpn-add`, `#vpn-list`, `#vpn-status` | 4 | `components/vpn-page.test.tsx::ids and the intro; impersonating disables every write` |
| id `#vpn-config`; hooks `data-vpn-conf`, `data-vpn-qr`; value `data-vpn-act="close"` | 4 | `components/config-panel.test.tsx::once: QR, text, Copy, Download; Done, Esc and pagehide drop it` |
| id `#vpn-name`; hook `data-vpn-name` (vpn.js:99; shared key, with 9b's 1788); value `data-vpn-act="add"`; fresh-auth `fresh('add')` | 4 | `components/add-card.test.tsx::the popup opens inside the click; a bad name opens nothing` |
| fresh-auth `PortcullisFreshAuth.start` (vpn.js:139; shared key) | 4 | `components/add-card.test.tsx::the popup opens inside the click; a bad name opens nothing` |
| hooks `data-vpn-act`, `data-vpn-id` (vpn.js:113; shared key, with 9b's 1787); values `data-vpn-act="rename"`, `data-vpn-act="renew"`, `data-vpn-act="remove"` | 4 | `components/device-list.test.tsx::rows with their words; managed rows have the actions; others say where` |
| fresh-auth `fresh('renew')` | 4 | `components/device-dialogs.test.tsx::renew asks first, then the popup from the Renew click, then the four-key body` |
| confirm `'Remove ' + dev.name + '? It can\'t connect any more.'` | 4 | `components/device-dialogs.test.tsx::remove asks with Cancel focused` |
| hooks `data-ssh-delegate-form`, `data-ssh-grant` | 5 | `ui/apps/people/components/ssh-delegated/delegated-page.test.tsx::grants with their hooks; privileged is administrators only` |
| confirm `'Delete this grant?'` | 5 | `delegated-page.test.tsx::delete asks with Cancel focused` |
| hook `data-ssh-preview` | 5 | `ui/apps/people/components/ssh-delegated/grant-sheet.test.tsx::preview in data-ssh-preview; a stale preview is dropped; Save sends the body` |

**Lines (ui-parity.md @ `ef572105`):** 1453, 1830–1833, 1837–1856.

Shared keys (9.0's table): `PortcullisFreshAuth.start` (1853 here; 1700 9f, 1792 and 1821 9b, 1793 9e), `data-vpn-id` (1849 here; 1787 9b) and `data-vpn-name` (1846 here; 1788 9b). This plan pins its own sites. The tick is made by the last of those sub-plans to merge, listing every site's test.

## Done when

- Tasks 1–6 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked (the shared keys per the rule).
- `TestOpenAPISchemaTodoCount` logs no more `todo` operations than before. `GET /vpn/api/session` is added fully typed, as `VPNSession` with `additionalProperties: false`.
- `TestVPNSession` pins the reduced body's exact keys and that no other session field is in it, and `TestVPNOffVPNSurface` pins that nothing else is served under `/vpn/`.
- `make ui` runs `check-offvpn.mjs dist/vpn`, and `TestVPNExportOffVPN` runs against the built export in CI.
- With `HUB_DEV=1 HUB_UI=next`, `people.<domain>/vpn/` adds a first device with every request outside `/vpn/` blocked, and `/ssh/` works for dana, in three engines, two viewports and both themes.

## Not in this plan

- The person page's VPN card and the Sign-in page's VPN card (`data-msi-vpn`, `vpn-remove`, the `/api/people/{user}/vpn-devices` routes): 9b and 9e.
- The person-side SSH card: Plan 6 builds it, and 9b mounts it.
- The Hub's Access → VPN devices (Plan 6) and Settings → Network → VPN (Plan 7b).
- Any change to core's gate or Traefik routers: `/vpn/` is already `enrol` and routed by `people-vpn-enrol`, and this plan keeps everything under that prefix.
- Removing the old `/vpn/assets/` route and `vpnAssets`: they stay for the old UI until cutover (no back-compat changes before a release).
