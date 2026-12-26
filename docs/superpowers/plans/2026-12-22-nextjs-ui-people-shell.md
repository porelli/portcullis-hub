# Next.js UI — Plan 9.0: people.<domain> shell (nav by role, user menu, banner, Stop page, shared kit) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the people.<domain> app's own shell:
- the sidebar by role, with People, Groups, Org chart, My apps, Sign-in and VPN devices for everyone, SSH access for `ssh_access` holders and admins, and Setup for admins;
- the "Other sites" footer: the Portal, plus the Hub for admins;
- the header "People · <domain>", with the user menu (Your page, Your sign-in methods, Sign out) and the theme switch;
- the phone drawer, which ends with who is signed in and Sign out;
- every state of the impersonation banner and of the bare `/impersonation/stop/` page;
- the old in-page People / Groups / Org / Setup tabs as routes.

On the Go side, `GET /api/session` gains the caller's roles, so the nav stops probing `/api/ssh/delegated/*` for a 403. It also gains the impersonation's `reason`. A fresh-sign-in proof from an impersonated session is refused for every action, with kind `impersonating`. Also build the kit 9a–9g share: the shown-once secret box, the person and group picker, the people links, and the people fresh-sign-in wrapper that refuses while impersonating. Tick this sub-plan's 77 lines, six of which move to the plans that own them.

**Starts after Plans 1–8 are merged** (Hub PR #89, #98, Plans 3–8). It consumes Plan 8's `FOCUSED_PATHS` and Plan 7.0's error headers. It is the first of eight sub-plans, each its own Hub PR. **9.0 comes first.** After it:
- **9b comes before 9c and 9e.** 9c's group History card uses 9b's structured history and `applied` reason codes. 9e's Sign-in page uses 9b's sign-in method rows, certificate list, CSR sheet, VPN card and history list. The notes put the directory (9a–9d) before self-service (9e–9g), so the shared method-row component is built in 9b.
- **9a, 9d, 9f and 9g are independent** of each other and of 9b.

| Sub-plan | File | Starts after |
|---|---|---|
| **9.0** | `2026-12-22-nextjs-ui-people-shell.md` (this) | Plans 1–8 |
| 9a | `2026-12-22-nextjs-ui-people-list.md` | 9.0 |
| 9b | `2026-12-22-nextjs-ui-people-person.md` | 9.0 |
| 9c | `2026-12-22-nextjs-ui-people-groups.md` | 9b |
| 9d | `2026-12-22-nextjs-ui-people-org.md` | 9.0 |
| 9e | `2026-12-22-nextjs-ui-people-signin.md` | 9b |
| 9f | `2026-12-22-nextjs-ui-people-apps.md` | 9.0 |
| 9g | `2026-12-22-nextjs-ui-people-vpn-ssh.md` | 9.0 |

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useSession` / `SESSION_QUERY_KEY`, `useCanWrite`, `READ_ONLY_REASON`, `AppShell` / `NavItem`, `ImpersonationBanner` / `ImpersonationStop` (rebuilt here), `freshAuth` / `useFreshAuth` / `FreshAuthError` / `cancelFreshAuth`, `handleFreshAuthCallback`, `useLegacyRedirect` and `@portcullis/routes`' `legacy.json`, `toast`, `Sheet`, `Dialog`, `DropdownMenu`, `Input`, `Mono`, `EmptyState`, `expectNoA11yViolations`, `expectNoHorizontalScroll`, the e2e `helpers.ts` guard and `fixtures-hub.ts` (`PEOPLE_URL`).
- **Plan 2:** `confirm` / `typedConfirm` (`onApprove` run inside the click, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `parity-ticks.json`, the e2e `routeX(page, scenario)` pattern.
- **Plan 3:** 3a's `ui/parity-moves.json`; 3b's `<LeaveGuardProvider>` / `useLeaveGuard`; 3c's `ApiError.field` / `code`.
- **Plan 4:** `useHubTime` and `session.time_zone`.
- **Plan 6:** `X-Portcullis-Error-Kind`, `hub.KindOf`, `KindImpersonating` (set by `RefuseWhileImpersonated`), `ui/apps/people/lib/ssh.ts`, `<SSHCard>` / `<MySSHCard>` (`ui/apps/people/components/ssh/`).
- **Plan 7.0:** `setErrorHeaders`, `X-Portcullis-Error-By`, `ApiError.by`.
- **Plan 8:** `<ConfirmPage>` (`ui/packages/ui/src/confirm/`, at `ui/apps/people/app/confirm/page.tsx`) and `AppShell`'s `FOCUSED_PATHS`.

**Architecture:**
- **Go:**
  - `sessionView` gains `roles` and `impersonation.reason`. While impersonating, `fresh_auth` is `null`.
  - `Hub.checkFreshAuthOn` and the impersonation start refuse a proof whose ID token is impersonated (`freshauth.Result.Impersonated`) with `hub.ErrImpersonating`, kind `impersonating`. Today only the SSH certificate path refuses it.
- **UI:**
  - The shell lives in `ui/packages/ui/src/people/`, so 9g's separate `/vpn/` export can mount the same chrome. It is exported from `@portcullis/ui` as `PeopleShell`, `PEOPLE_NAV`, `peopleNav`, `useRoles`, `SignOutForm`, `UserMenu`, `ShownOnceSecret`, `PickInput`, `pickProblem`, `usePeopleFresh` and the link helpers.
  - The people app's routes are `ui/apps/people/app/<route>/page.tsx`. 9.0 adds `org/`, `setup/`, `people/` and `ssh/`, each with an `<EmptyState title="Built in Plan 9x">`. Each of 9a–9g replaces exactly its own page.
  - `/vpn/` is **not** a people-app route: 9g builds it as its own export, so that it stays reachable off the VPN. 9.0 only links to it.
  - 9g reuses this shell in that export. To make that possible:
    - keep every API call out of the nav, header, menu and drawer components;
    - pass the banner and the sign-out control in as children or props.

    9g then splits `PeopleShell` into an API-free `PeopleChrome`, adds a shared `ChromeContext` (the four session facts the chrome reads, so the VPN export can run on its reduced `/vpn/api/session` without a full `Session`), and adds `stop?: 'post' | 'link'` to the banner. Those changes are 9g's tasks, not this plan's.
- **No people nav counts.** The mockups draw no counts in the people sidebar, so this series adds no people-listener `nav-counts` read. Plan 4's `GET /api/nav-counts` stays Hub-only.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Icons are lucide (`Users`, `UsersRound`, `Network`, `AppWindow`, `KeyRound`, `Wifi`, `Terminal`, `Settings`, `Globe`, `Shield`, `ExternalLink`, `User`, `ChevronDown`, `LogOut`, `Eye`, `Power`, `Lock`, `Copy`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md` ("Listener separation", "Screen sizes", "Runtime data"). Also read:
- **Mockups** (approved as drawn on 2026-12-22, with every API change in their notes): `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 1, 2, 11; ambiguities 1, 5, 6, 7, 9; API asks 9) and `shell.html` (workspace root). The generator `../gen/pbase.py` names the parts: `PNAV` (the items, routes and who sees them), `pnav`, `phdr`, `umenu`, `IMP_BANNER`, `pdesk`, `pphone`, `oncebox`. `../gen/shell.py` holds the banner (`B_ENDING`, `B_STOPPING`, `B_FAIL`, `B_UNKNOWN`) and the Stop-page states (`stop_page`). Their words are the copy.
- **The old UI:** `web/impersonation.js`, `web/impersonation-stop.html`, `web/directory.js` 439–510 (`PortcullisNav`), 600–720 (the dialog, the secret box and the tabs) and 3440–3600 (`mount`, `PortcullisPicker`); `web/people.html`, `web/mysignin.html`; `internal/httpapi/webui_impersonation_test.go`, `webui_people_links_test.go`, `webui_picker_test.go`, `webui_totp_test.go` 218–470.
- **Go:** `internal/httpapi/session.go`, `middleware.go` (`RefuseWhileImpersonated`), `people.go` (`perms`, `handleMe`), `internal/hub/freshauth.go` (`checkFreshAuthOn`), `internal/hub/impersonation.go` (`ImpersonationOf`, the start's `Verify`), `internal/freshauth/freshauth.go` (`Result.Impersonated`).
- **Contract:** §5 "The impersonation banner" and "Sign out", §5.1 (people listener, `GET /api/session`), §8 (fresh sign-in), §9.7 "Signing in as someone else".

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
  - No fresh sign-in starts while impersonating. `usePeopleFresh()` refuses before any popup, and the Hub refuses an impersonated proof with kind `impersonating` (Task 1).
  - Impersonation refusals are codes. The UI writes the reason inline from the code, never by parsing the text.
- **Secrets.** These are shown once and are never logged, cached or kept:
  - setup links;
  - passwords (reset, file-share, mail, browser-certificate);
  - VPN configs and private keys;
  - PEM bundles.

  They never appear on argv, in logs, in the audit, in error texts, in URLs, in `localStorage` / `sessionStorage`, in the TanStack cache (a mutation's result is read once, with `gcTime: 0`), or in CI output. They live only in the dialog's React state. Done, Esc, closing and `pagehide` drop them, and no DOM node holds one afterwards.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim. Never "enrol" or "enroll" in people-facing text: say "add" (`TestNoEnrollWording`, Task 5).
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
  - The shipped font subsets include the Arrows block U+2190–21FF (notes ambiguity 6; Task 3 checks it).
- **Forms open in sheets** (full screen below `md`). **Tables become stacked cards below `md`**, with every row action visible (no hover-only actions).
- **Hooks.** Every `data-*` hook and id of a ticked parity line stays on its equivalent element.
- **Server text is text.** Names, reasons, details, labels, history entries and errors are text nodes. A link from server data is drawn only for an `https:` URL (`http:` only on a plain-http page) or a path the app builds itself.
- **Parity.**
  - A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR.
  - Line refs are to `docs/superpowers/ui-parity.md` as of commit `ef572105`. Its people block is unchanged since `71597883`.
  - **Shared keys.** A parity key that has lines in more than one sub-plan (the table under the Parity map) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **A role the session doesn't carry.** `roles` is missing, `null`, has an unknown permission (`"ssh_root"`), or `perms` isn't an array. The nav shows only the everyone items (no SSH access, no Setup, no Hub link) and nothing throws. A caller who types `/setup/` without admin sees "Setup is for administrators." with no request made. A caller who types `/ssh/` without `ssh_access` sees Plan 9g's 403 text, because the server still answers 403. Pinned in Tasks 2 and 3.
2. **Signing out while impersonating.** The menu's and the drawer's Sign out read "Stop and sign out". The menu item also shows "ends signing in as bob first". It POSTs `/api/me/impersonation/stop`, then posts the answer's `sign_out`. When the stop answers 404 (already ended), it posts the plain sign-out form. When the stop fails, it shows the reason inline and posts nothing. Pinned in Tasks 3 and 6.
3. **The banner past its end time.** At or past `expires_at` it reads "ending…". It asks again every 20 s (Plan 1's `RECHECK`) and never reloads in a loop (`TestBannerEndingNoReloadLoop`). It goes once the session answers no impersonation. Pinned in Task 4.
4. **An impersonated fresh sign-in.** With the banner up, every lock-icon action is disabled with `READ_ONLY_REASON`. `usePeopleFresh()` rejects with `FreshAuthError('impersonating')` without calling `window.open`. On the server, a forged request whose proof's ID token carries `pc_imp` is refused with 403 kind `impersonating` on every fresh-auth route: VPN add, mail password, browser certificate, YubiKey certificate, password, file-share credential and sign in as. Pinned in Tasks 1 and 5.
5. **Hostile names in the chrome.** A user `a<b`, a target `<img src=x>`, a reason `“</span><script>`, and a portal name with markup all render as text in the header, the menu, the drawer, the banner and the Stop page. A `people_url` or `hub_url` that isn't `https:` gives no Other-sites link. Pinned in Tasks 2, 3 and 4.

---

### Task 1: Roles and the reason in `/api/session`; impersonated proofs refused (Go)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §5.1 (`GET /api/session`'s `roles` and `impersonation.reason`, and `fresh_auth: null` while impersonating) and §8 (an impersonated proof is refused with kind `impersonating`), in the docs repo and the Hub copy.
- Modify: `internal/httpapi/session.go` (`sessionView.Roles`, `sessionRoles`, `sessionImpersonation.Reason`), `internal/hub/hub.go` (`ErrImpersonating` next to Plan 6's `KindImpersonating`, mapped in `KindOf`), `internal/hub/freshauth.go` (`checkFreshAuthOn`), `internal/hub/impersonation.go` (the start's proof check), `api/openapi.yaml` (`Session.roles`, `SessionImpersonation.reason`), `ui/packages/api/src/{schema.d.ts,client.ts}` (`SessionRoles`).
- Test: `internal/httpapi/session_test.go`, `internal/hub/freshauth_test.go`, `internal/httpapi/freshauth_impersonated_test.go` (new).

**Interfaces:**
- Produces:

```go
// sessionRoles: what the people nav draws (a hint; every route still checks).
type sessionRoles struct {
	Admin bool     `json:"admin"`
	Perms []string `json:"perms"` // perms(c): sorted; an admin holds all five (edit_details, invite, remove, sign_in_help, ssh_access)
}
// sessionView gains:   Roles *sessionRoles `json:"roles"`
//   people: from s.caller (the same Caller as GET /api/directory/me); Directory nil → {false, []}.
//   hub:    {true, <the five>} (core's group-gate admits admins only).
// sessionImpersonation gains: Reason string `json:"reason"` (ImpersonationView.Reason, as text).
// While Impersonation != nil, FreshAuth is nil.

// hub: ErrImpersonating marks a refusal because the caller is signed in as someone else.
var ErrImpersonating = errors.New("signed in as someone else")
// KindOf(err) == KindImpersonating ("impersonating") when errors.Is(err, ErrImpersonating).
// checkFreshAuthOn: r.Impersonated → &StatusError{Status: 403, Err: fmt.Errorf("%w: a fresh sign-in can't be made while signed in as someone else", ErrImpersonating)}.
// The impersonation start's own Verify (impersonation.go) refuses the same way.
```

- **The client.** `Session` gains `roles?: SessionRoles | null` (`{admin: boolean; perms: string[]}`) and `SessionImpersonation.reason: string`. `client.ts` exports `SessionRoles`.

- [ ] **Step 1: Write the failing tests.**
  - `TestSessionRoles` (`session_test.go`), on the people listener:
    - bob → `roles: {admin: false, perms: []}`;
    - dana, holding `helpers` with edit_details, invite, remove, sign_in_help and ssh_access → `{false, ["edit_details","invite","remove","sign_in_help","ssh_access"]}`;
    - alice (admin) → `{true, <the five>}`;
    - on the Hub listener → `{true, <the five>}`;
    - with no Directory → `{false, []}`.
  - `TestSessionImpersonationReason`: while alice is signed in as bob with reason `checking <i>his</i> calendar sync`, `impersonation.reason` is that text byte for byte, and `fresh_auth` is `null`. Without an impersonation, `fresh_auth` is set as before.
  - `TestFreshAuthRefusesImpersonatedProof` (`freshauth_test.go`): a fake verifier answering `Impersonated: true` makes `checkFreshAuthOn` return 403, `KindOf` = `impersonating`, and leaves the proof unconsumed.
  - `TestFreshAuthImpersonatedEveryRoute` (`freshauth_impersonated_test.go`) is table-driven over every people route that takes a proof. For each, a request without the impersonation header but with a proof whose fake ID token has `pc_imp` gets 403 with `X-Portcullis-Error-Kind: impersonating`, and the Hub fake records no change. The routes:
    - `POST /vpn/api/devices` and `POST /vpn/api/devices/{id}/renew`;
    - `POST /api/me/mail/passwords`;
    - the browser-certificate, YubiKey-certificate and password writes under `/api/me/signin/`;
    - `POST /api/me/apps/{instance}/credentials/{key}`;
    - the impersonation start.
  - `TestOpenAPISession`: `checkSchema` for `Session` with `roles` and `reason`.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run 'SessionRoles|SessionImpersonationReason|FreshAuthImpersonatedEveryRoute|OpenAPISession' ./internal/hub/ -run FreshAuthRefusesImpersonatedProof`. Expected: FAIL.
- [ ] **Step 3: Implement.** Reuse `perms(c)` and the existing `s.caller`; don't add a second directory read. The SSH certificate path's own refusal stays as it is (its text is pinned). Run `cd ui && npm run gen:api` and export `SessionRoles`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm run typecheck`. Expected: PASS. The old UI's `webui_*` tests are unchanged and green, and `TestPeopleListenerHasNoAppRoutes` is unchanged (no route added).
- [ ] **Step 5: Commit** `feat(api): roles and the impersonation reason in /api/session; impersonated fresh sign-ins refused everywhere`.

### Task 2: Roles, the people nav model and the people links (pure)

**Files:**
- Create in `ui/packages/ui/src/people/`: `roles.ts`, `nav.ts`, `links.ts`, with tests `roles.test.ts`, `nav.test.ts`, `links.test.ts`.
- Modify: `ui/packages/ui/src/index.ts`.

**Interfaces:**
- **`roles.ts`:**
  - `type Perm = 'edit_details' | 'invite' | 'remove' | 'sign_in_help' | 'ssh_access'`; `PERMS: readonly Perm[]`;
  - `rolesOf(s: Session): {admin: boolean; perms: ReadonlySet<Perm>}`. It drops unknown or non-string perms. A missing, `null` or malformed `roles` gives `{admin: false, perms: ∅}`. On the people listener `admin` comes only from `roles.admin === true` (never from `is_admin` alone);
  - `useRoles()`: `rolesOf(useSession())`, memoised;
  - `has(r, p: Perm): boolean` (true for admins).
- **`nav.ts`:**
  - `PEOPLE_NAV`: the `PNAV` rows in order, each `{key, href, label, icon, who: 'all' | 'ssh' | 'admin'}`:

    | key | label | href | who |
    |---|---|---|---|
    | people | People | `/` | all |
    | groups | Groups | `/groups/` | all |
    | org | Org chart | `/org/` | all |
    | myapps | My apps | `/my-apps/` | all |
    | signin | Sign-in | `/signin/` | all |
    | vpn | VPN devices | `/vpn/` | all |
    | ssh | SSH access | `/ssh/` | ssh |
    | setup | Setup | `/setup/` | admin |

  - `peopleNav(r): NavItem[]`. `ssh` is shown when `has(r, 'ssh_access')`, and `admin` when `r.admin`. `vpn` is a native link (`native: true`): it is another export (9g).
  - `otherSites(s: Session, r): {key: 'portal' | 'hub'; label; href}[]`: Portal → `https://<domain>/`, when `domain` matches `^[a-z0-9.-]+$`; Hub → `hub_url`, for admins only. Each href passes `safeURL` (https, or http on an http page), and an unsafe one drops the item.
- **`links.ts`:**
  - `personHref(name)` → `/people/?name=<enc>`; `groupHref(name)` → `/groups/?name=<enc>`;
  - `peopleAbs(s, path)` → `people_url` + path, used from other exports, never from `location.host` (`TestPeoplePageDomain`);
  - `hubHref(s, path)` → `hub_url` + path (old fragments map through `@portcullis/routes`' hub paths), or `''` when `hub_url` isn't safe;
  - `hubLinkProps(newTab: boolean)` → `{target: '_blank', rel: 'noopener noreferrer'}` when `newTab`, else `{}` (`TestHubGroupLink`);
  - `peopleRefHref(s, ref: InUseRef): string | undefined` is the people-side twin of 7.0's `refHref`, for the `by` refs of an `in_use` refusal. `group` → `groupHref`, `person` → `personHref`, `instance` → `hubHref(s, '/apps/instance/?id=<enc>')`, anything else → `undefined` (rendered as `<Mono>` text). 9b, 9c and 9d use it.

- [ ] **Step 1: Write the failing tests.**
  - `roles.test.ts`, `roles from the session, unknown dropped, missing is nobody` (Review Focus 1: `null`, `{perms: 'x'}`, `["ssh_root", "invite"]` → only `invite`).
  - `nav.test.ts`, `items by role, in order` (bob: the six; dana with ssh_access: + SSH access; alice: + SSH access and Setup; the order as in the table).
  - `nav.test.ts`, `other sites: Portal for all, Hub for admins, unsafe URLs dropped` (`TestSharedNav`: every URL from the session's domain, never the browser's host; `hub_url: "javascript:alert(1)"` → no Hub item).
  - `links.test.ts`, `people and group links escape, Hub links from hub_url` (`TestHubPeopleBase`, `TestHubGroupLink`: `b/ö b` → `/people/?name=b%2F%C3%B6%20b`; `newTab` gives `noopener noreferrer`; `peopleRefHref` links `group:family` and gives `undefined` for `grant:g1`).
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/people`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): people roles, nav model and links`.

### Task 3: The people shell: sidebar by role, Other sites, header, user menu, drawer, Sign out, tabs as routes

**Files:**
- Create in `ui/packages/ui/src/people/`: `people-shell.tsx`, `user-menu.tsx`, `sign-out.tsx`, `other-sites.tsx`, each with a test.
- Modify: `ui/packages/ui/src/shell/app-shell.tsx` and its test (the optional props below; the Hub shell doesn't pass them and is unchanged), `ui/packages/ui/src/index.ts`.
- Modify: `ui/apps/people/app/people-shell.tsx` (it becomes `export { PeopleShell } from '@portcullis/ui'`'s mount with `<AppProviders>`), `ui/apps/people/app/layout.tsx`.
- Create: `ui/apps/people/app/{org,setup,people,ssh}/page.tsx` (placeholders), `ui/apps/people/app/people/route.tsx`; `ui/apps/people/test/routes.test.tsx`.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`AppShell`** gains optional props, all unset on the Hub:
  - `title?: ReactNode`, which replaces the portal name in the header;
  - `userMenu?: ReactNode`, which replaces the plain user text;
  - `navFooter?: ReactNode`, under the nav in the sidebar and the drawer;
  - `drawerFooter?: ReactNode`, at the drawer's end;
  - `NavItem.native?: boolean`, which renders a plain `<a href>` instead of `next/link`.

  `BARE_PATHS = ['/impersonation/stop/']` renders the children alone (no header, nav or drawer). Plan 8's `FOCUSED_PATHS` is unchanged.
- **`<PeopleShell>`** wraps `<AppShell>` with:
  - `nav={peopleNav(useRoles())}`;
  - `title` "People · <domain>", with the mark;
  - `navFooter={<OtherSites>}` ("Other sites", `aria-label="Portcullis sites"`, each link with `ExternalLink` and `rel="noopener noreferrer"`);
  - `userMenu={<UserMenu>}`;
  - `drawerFooter`: "Signed in as **<user>**" and `<SignOutForm variant="button">`.

  `<ImpersonationBanner>` sits above everything. The main element is `<main id="people">`. The shell is mounted at `<div id="site-nav">` (the old bar's root id, kept on the nav container).
- **`<UserMenu>`** is a `DropdownMenu` on `<button id="who" aria-haspopup="menu" title="Signed in as <user>">` with `<span id="who-name">`. Its items:
  - the heading "Signed in as **<user>**";
  - "Your page" → `personHref(user)`;
  - "Your sign-in methods" → `/signin/`;
  - a separator;
  - `<SignOutForm variant="menuitem">`.
- **`<SignOutForm variant>`** renders `<form method="post" action="https://auth.<domain>/oauth2/sign_out" enctype="text/plain" data-pn-signout>` with `id="pn-sign-out"` on its control.
  - The label is "Sign out", or "Stop and sign out" while `session.impersonation` is set. The menu variant also shows the muted "ends signing in as <target> first".
  - On submit it adds the strict-origin referrer meta (`data-imp-referrer`) before the post.
  - While impersonating it first runs Plan 1's `useStopImpersonation().stop()`. Stop's answer posts its own form: a 200 posts `sign_out`, a 404 posts this form, and a failure shows the reason inline (`role="alert"`) and posts nothing (Review Focus 2).
  - `domain` must match `^[a-z0-9.-]+$`; otherwise the form isn't drawn.
- **Routes** (the old tabs; `@portcullis/routes`' `legacy.json` already maps `#people`, `#groups`, `#org` and `#setup`):
  - `/org/` is a placeholder for 9d;
  - `/people/` serves two sub-plans, so its page renders one of two entries of `ui/apps/people/app/people/route.tsx`, `PEOPLE_ROUTE: {person: ComponentType<{name: string; action: string | null}>; invite: ComponentType<{query: URLSearchParams}>}`. With a `name` parameter it renders `person` (9b replaces this entry: the person page, and `?action=password|invite`). Without one it renders `invite` (9a replaces this entry: the People list with the invite sheet open from `?action=new&…`, which `legacy.json` already targets). Both start as placeholders, and neither sub-plan touches the other's entry;
  - `/setup/` renders "Setup is for administrators." (`role="note"`) without `r.admin`, else the placeholder for 9d;
  - `/ssh/` renders the placeholder for 9g.
  - Each page has `<h1>` and the `data-panel` value of the old tab (`data-panel="people"`, `"groups"`, `"org"`, `"setup"`) on its root. 9a–9d keep it.

- [ ] **Step 1: Write the failing tests.**
  - `people-shell.test.tsx`, `nav by role, Other sites, header` (the three viewers: bob, dana, alice). Each item has its href, the current one has `aria-current="page"`, and the header reads "People · example.org".
  - `people-shell.test.tsx`, `the old tabs are routes` (`#pd-tab-people`'s successor is the People nav link, and so on for Groups, Org chart and Setup. `data-pdtab` / `#pd-tab-*` / `#pd-panel-*` map to the nav items and the page roots' `data-panel`; the test asserts each route's root carries its `data-panel` value).
  - `people-shell.test.tsx`, `hostile names are text` (Review Focus 5).
  - `user-menu.test.tsx`, `Your page, Your sign-in methods, Sign out` (`#who`, `#who-name`; the `TestNavSignOut` markup: action `https://auth.example.org/oauth2/sign_out`, `enctype="text/plain"`, `data-pn-signout`, `#pn-sign-out`, no `<input>`).
  - `sign-out.test.tsx`, `posts the form with the strict-origin referrer` (`TestBarSignOut`, not impersonating: the referrer meta, then one POST).
  - `sign-out.test.tsx`, `impersonating: Stop first, then its sign_out; 404 posts the form; failure posts nothing` (`TestBarSignOut`'s three cases).
  - `routes.test.tsx`, `setup is for admins; ssh shows its placeholder` (Review Focus 1: no request on `/setup/` for bob).
  - `routes.test.tsx`, `/people/ picks person with a name, invite without` (`?name=bob&action=password` → `person` gets `{name: 'bob', action: 'password'}`; `?action=new&username=bob` → `invite` gets the query).
  - `app-shell.test.tsx`, `bare paths have no chrome; Hub props unchanged`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/people packages/ui/src/shell/app-shell.test.tsx apps/people/test/routes.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** Check that the Inter and JetBrains Mono subsets the tokens package ships cover U+2190–21FF. If they don't, add the arrows range to the `@fontsource` import (`unicode-range`) in `packages/tokens`, with a test in `packages/tokens` that reads the CSS.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the shell, sign-out, tab and route lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): people shell with nav by role, Other sites, user menu, drawer and Sign out`.

### Task 4: The banner and the Stop page, every state

**Files:**
- Modify: `ui/packages/ui/src/shell/impersonation-banner.tsx` and its test.
- Modify: `ui/apps/people/app/impersonation/stop/page.tsx`, `ui/apps/people/test/impersonation-stop-page.test.tsx`.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **The banner** (`#pc-imp-banner`, `role="alert"`, `data-imp-text`) keeps Plan 1's behaviour and adds the mockup's states:
  - The line `<span data-imp-msg>` reads "You are signed in as **<target>** (by <admin>) · reason “<reason>” · <n> min left" (`bannerText`, which now has the reason), with "ending…" at or past the end. Then comes the Stop control (`id="pc-imp-stop"` / `#imp-stop`, `data-imp-act="stop"`, a 44 px button).
  - **Stopping:** "Stopping…", with the button disabled.
  - **Failed:** "Couldn't stop: <reason>. Try again.", with the button enabled.
  - **Unknown:** the session read failed (the shell's `SessionProvider` error state). The banner renders "Couldn't check whether you're signed in as someone else — " and a link "Stop" to `/impersonation/stop/` above the shell's error.
  - On a phone the line wraps and Stop stays 44 px.
- **The Stop page** (`<main id="imp-stop">`, `<div data-imp-stop-body data-domain="<domain>">`, no shell) has the heading "Stop signing in as someone else" and one card per state:

  | State | When | Card |
  |---|---|---|
  | checking | the session read is in flight | "Checking…" |
  | stop | `impersonation` is set | "You are signed in as **<target>** (by <admin>), reason “<reason>”. Stopping signs this browser out; then sign in again as yourself." and the red button "Stop signing in as <target>" (`data-imp-act="stop-page"`) |
  | stopping | Stop pressed | the button disabled with a spinner, and `data-imp-stop-status` "Stopping…" |
  | ended | the stop answered 404 | `data-imp-stop-status` "This session has already ended." and "Back to the portal" |
  | nothing | `impersonation` is null | `data-imp-nothing` "Nothing to stop: this browser isn't signed in as someone else." and "Back to the portal" |
  | failed | the session read failed | warn "Couldn't check whether this browser is signed in as someone else: <reason>." and *Try again* (`data-imp-act="retry"`), which refetches the session |

  "Back to the portal" links `https://<domain>/` only when `domain` matches `^[a-z0-9.-]+$`.
- `data-imp-signout` and `data-imp-referrer` stay on the form and the meta that Plan 1's `submitSignOut` creates.

- [ ] **Step 1: Write the failing tests.**
  - `impersonation-banner.test.tsx`, `the fixed line with the reason, min left, ending` (`TestBannerText`: 12 min left, rounded up, at least 1; "ending…" past the end).
  - `impersonation-banner.test.tsx`, `escapes every value` (`TestBannerEscapes`, Review Focus 5).
  - `impersonation-banner.test.tsx`, `Stop: stopping, failed, 404 already ended, sign_out posted` (`TestBannerStop`).
  - `impersonation-banner.test.tsx`, `no banner when null` (`TestNoBannerWhenNull`).
  - `impersonation-banner.test.tsx`, `ending asks every 20 s and never loops` (`TestBannerEndingNoReloadLoop`, Review Focus 3, with fake timers: three ticks, three session reads, zero reloads).
  - `impersonation-banner.test.tsx`, `unknown: a link to the Stop page` (`TestBannerUnknown`).
  - `impersonation-stop-page.test.tsx`, `every state` (`TestStopPage`: the six states, `data-imp-stop-body`, `data-domain`, `data-imp-nothing`, `data-imp-stop-status`; a `domain` of `evil.example/x` gives no portal link).
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/shell/impersonation-banner.test.tsx apps/people/test/impersonation-stop-page.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.** The Hub banner gets the reason too and is otherwise unchanged: its Stop still links to the people Stop page.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the banner and Stop-page lines.
- [ ] **Step 6: Commit** `feat(ui): impersonation banner and Stop page in every state`.

### Task 5: The shared kit: shown-once secret, picker, people fresh sign-in, copy rule

**Files:**
- Create in `ui/packages/ui/src/people/`: `shown-once.tsx`, `shown-once-flash.ts`, `time.ts`, `directory.ts`, `pick-input.tsx`, `pick.ts`, `fresh.ts`, each with a test.
- Create: `ui/apps/people/test/copy-rules.test.ts`.
- Modify: `ui/packages/ui/src/freshauth/opener.ts` (the `'impersonating'` failure) and its test, `ui/packages/ui/src/index.ts`, `ui/parity-ticks.json`.

**Interfaces:**
- **`<ShownOnceSecret title value meta? onDone extra? mono?>`** is the mockup's `oncebox`:
  - `<section role="region" aria-label="One-time secret">` with the lock icon and the title;
  - a read-only `<Input id="pd-secret-value">`, *Copy* (`data-act="copy-secret"`, `navigator.clipboard.writeText`, with the toast "Copied.") and *Done* (`data-act="hide-secret"`);
  - then the meta line and `extra`.

  It holds the value only in props. *Done*, Esc, unmount and `pagehide` call `onDone`, which must drop it. It never writes the value anywhere else.
- **Dialogs.** Every people sheet and dialog closes through Plan 1's `Dialog` / `Sheet` close control, which carries `data-act="dialog-close"`, and its title has `id="pd-dialog-title"`.
- **`pick.ts`** (the old `PortcullisPicker`):

```ts
type PickKind = 'person' | 'group';
type PickSource = { people: {name: string; display?: string; protected?: boolean}[]; groups: {name: string; builtin?: boolean}[] };
/** Up to 8 case-insensitive prefix-then-substring matches, excluding `exclude` (every line of a textarea counts). */
function pickMatches(kind: PickKind, q: string, src: PickSource, exclude: string[]): string[];
/** The old settings row check: '' | 'empty' | 'unknown' | 'case' (another case of an existing name) | 'refused' (a protected person in a population field). */
function pickProblem(kind: PickKind, value: string, src: PickSource, opts?: { population?: boolean }): '' | 'empty' | 'unknown' | 'case' | 'refused';
```

- **`shown-once-flash.ts`** carries a secret across one client navigation: 9a's Create shows the new person's setup link at the top of 9b's person page.
  - `putShownOnce(user: string, box: {title: string; value: string; meta: string; notes?: string[]})` and `takeShownOnce(user): box | undefined` work on a module-memory `Map`. `take` deletes the entry.
  - Every entry is dropped on `pagehide` and after 60 s. Nothing goes to storage, the URL or the TanStack cache.
  - The test is `shown-once-flash.test.ts`, `taken once, dropped on pagehide and after 60 s`.
- **`time.ts`:** `useDay()` returns `(iso: string | null | undefined) => string`: "22 Dec" in the current year, "22 Dec 2025" otherwise, and "—" for none or an unreadable value, in `session.time_zone` (Plan 4's zone). `utcHHMM(iso)` returns "10:02 UTC", for the impersonation lines only. 9b, 9e and 9f use these instead of helpers of their own (9f's `hubDay` becomes `useDay`). The test is `time.test.ts`, `day in the Hub zone, UTC lines` (`TZ=Pacific/Auckland`, Hub `Europe/Rome`).
- **`directory.ts`:** `useDirectory()` is the one read of `GET /api/directory` (key `DIRECTORY_KEY = ['directory']`, no polling, refetched on focus). 9a–9d use it rather than a read of their own, and every directory write invalidates it through `invalidateDirectory(qc)`. `pickSource(dir): PickSource` derives the picker's source.
- **`<PickInput kind population? exclude? value onChange id? label>`** is an `<Input list>` with a `<datalist>`, `data-pick="person"` or `"group"`, and `data-pick-population` when `population`. Its source is `pickSource(useDirectory().data)`. The problem words sit under it as `role="alert"`: "Pick someone from the list.", "No such person.", "Did you mean <name>?", "<name> can't be picked here.".
- **`fresh.ts`:** `usePeopleFresh(fa?: FreshAuthInfo | null)` returns `(opts?) => Promise<FreshAuthResult>`. Call it from the click itself:
  - while `useSession().impersonation` is set, it rejects with `FreshAuthError('impersonating', "A fresh sign-in can't be made while you're signed in as someone else.")` without calling `window.open`;
  - otherwise it is Plan 1's `freshAuth(fa ?? session.fresh_auth, opts)`, so `fa.refusal` / `opts.refusal` opens nothing and says why (`TestFreshAuthRefusal`), and the `KC_ACTION` allowlist holds (`TestFreshAuthKcActionAllowlist`);
  - unmount calls `cancelFreshAuth()` for the flow it started.
  - `FreshAuthFailure` gains `'impersonating'`.
- **`copy-rules.test.ts`** reads every `.ts` / `.tsx` under `ui/apps/people/` and `ui/packages/ui/src/people/`. It fails on `/\benrol/i` in a string literal or JSX text (`TestNoEnrollWording`).

- [ ] **Step 1: Write the failing tests.**
  - `shown-once.test.tsx`, `copy and done; nothing kept` (the value in `#pd-secret-value`; after Done, Esc or `pagehide`, no node holds it and `sessionStorage` / `localStorage` stay empty).
  - `pick.test.ts`, `matching, exclusions and refused choices` (`TestPickerJS`, case for case: prefix first, then substring; a textarea's other lines are excluded; the bootstrap admin is refused in a population field).
  - `pick.test.ts`, `pick problems: empty, unknown, case, refused` (through `pickProblem('group', …)` and `pickProblem('person', …, {population: true})`).
  - `directory.test.ts`, `one shared read, invalidated by writes` (two hooks mounted → one `GET /api/directory`; `invalidateDirectory` → one more).
  - `pick-input.test.tsx`, `datalist and data-pick hooks; the problem inline` (`data-pick="person"`, `data-pick="group"`, `data-pick-population`).
  - `fresh.test.ts`, `impersonating: rejected before any popup` (Review Focus 4: a `window.open` spy is never called).
  - `fresh.test.ts`, `refusal and the action allowlist pass through` (`TestFreshAuthRefusal`, `TestFreshAuthKcActionAllowlist`: `CONFIGURE_TOTP`, `CONFIGURE_TOTP:<id>` and `delete_credential:<id>` open; `UPDATE_PASSWORD` is refused).
  - `ui/packages/ui/src/freshauth/callback.test.ts` gains `stateless callbacks: refused from another source or origin, and on a proof flow` and `kc_action_status is forwarded` (`TestFreshAuthStatelessRefusals`, `TestCallbackForwardsKcActionStatus`; extend Plan 1's tests if they don't already pin these cases).
  - `copy-rules.test.ts`, `no enrol wording`.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/people packages/ui/src/freshauth apps/people/test/copy-rules.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the kit lines.
- [ ] **Step 6: Commit** `feat(ui): people kit: shown-once secret, picker, fresh sign-in that refuses while impersonating, copy rule`.

### Task 6: Moves, the people fixtures, the Playwright suite and the parity check

**Files:**
- Modify: `ui/parity-moves.json`, `ui/scripts/parity.mjs` (the TODO rule), `ui/scripts/parity.test.mjs`, `docs/superpowers/ui-parity.md` (regenerated), `ui/parity-ticks.json`.
- Create: `ui/e2e/people-shell.spec.ts`, `ui/e2e/people-fixtures.ts`. The latter is shared by 9a–9g: `routePeople(page, scenario)` and a `base` scenario each sub-plan extends in its own exported `route<Part>` helper.
- Create under `internal/httpapi/testdata/uismoke/next/people/`: `_api_session_dana.json`, `_api_session_alice.json`, `_api_session_imp.json` (alice as bob, with the reason "checking his calendar sync"). Modify `_api_session.json` (bob, with `roles`).

**Interfaces:**
- **The moves** (3a's `ui/parity-moves.json`) send each item to its owner:

  | Item | To | Why |
  |---|---|---|
  | `test TestDoctorFindingsFor` | `Doctor + Usage + Live (Plan 5)` | "the Doctor line on the instance page" |
  | `test TestIndexFileSharingTab` | `Apps, Marketplace, instance pages (Plan 3)` | "the instance page's File sharing tab" |
  | `test TestRowGroupErrorJS` | `Apps, Marketplace, instance pages (Plan 3)` | "the instance Settings tab's row group check (settings.js)" |
  | `test TestSettingsSwitch` | `Settings (Plan 7)` | "Settings → Sign-in → signing in as someone else" |
  | `test TestSettingsLimitsForm` | `Settings (Plan 7)` | "Settings → Sign-in limits" |
  | `test TestSignInEditorMarksCodeOnly` | `Settings (Plan 7)` | "Settings → Sign-in rule editor" |

  Each one is ticked in the same commit with the owning plan's merged test. The test names below are **TODO markers** (coordinator ruling, 2026-12-22): this plan doesn't guess them. Before Task 6's tick step, the executing controller reads the merged Plans 3, 5 and 7 on main, finds the test that pins each item, and replaces the marker with its `file::name`. If an owner's test isn't merged yet, the item stays moved and unticked, and the controller reports it; it never ticks with a guessed or missing test.
  - `TestDoctorFindingsFor` → `TODO(controller): Plan 5's test of the Doctor line on the instance page`;
  - `TestIndexFileSharingTab` → `TODO(controller): Plan 3 (3d)'s test of the instance File sharing tab`;
  - `TestRowGroupErrorJS` → `TODO(controller): Plan 3 (3c)'s test of the instance Settings tab's row group check`;
  - `TestSettingsSwitch` → `TODO(controller): Plan 7 (7a)'s test that switching impersonation off names the running ones`;
  - `TestSettingsLimitsForm` → `TODO(controller): Plan 7 (7a)'s test of the Sign-in limits form`;
  - `TestSignInEditorMarksCodeOnly` → `TODO(controller): Plan 7 (7a)'s test that the rule editor marks unusable, groups and code_only`.

  `parity.mjs --check` rejects a tick whose test string starts with `TODO`, so no marker can be committed as a tick.

  Confirm each test name in the merged code before ticking.
- `routePeople(page, scenario: 'bob' | 'dana' | 'alice' | 'imp' | 'session-500')`.

- [ ] **Step 1: Write the failing tests.**
  - `parity.test.mjs`, `the six owned-elsewhere tests move out of Plan 9`.
  - `parity.test.mjs`, `a tick citing a TODO marker fails --check` (with `ui/scripts/parity.mjs` gaining that rule: a tick whose test string starts with `TODO` is an error naming the line).
  - `people-shell.spec.ts`, for each project and theme:
    - `nav by role`: bob, dana and alice see the drawn items, and "Other sites" has the Hub for alice only.
    - `user menu and drawer`: at 1440 the menu opens from `#who` with the three items; at 390 the hamburger opens the drawer, which ends with "Signed in as bob" and Sign out. Choosing an item closes it.
    - `impersonating`: the banner is on every page and reads its line with the reason; Sign out reads "Stop and sign out"; Stop posts and then signs out (Plan 1's `impersonation.spec.ts` pattern, with nothing leaving the machine).
    - `Stop page`: `/impersonation/stop/` has no sidebar; `session-500` gives the failed state, and *Try again* reads again.
    - `old tabs land`: `#people`, `#groups/family`, `#people/bob`, `#users/bob?password`, `#invite?username=bob` and `#org` land on their routes (the four route lines).
    - Every test asserts axe, no horizontal scroll at 390, and no console or CSP errors.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-shell.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the moves (`node ui/scripts/parity.mjs`), the fixtures and the route helper.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's 71 lines ticked and the six moved lines ticked in their new areas.
- [ ] **Step 6: Commit** `test(ui): people shell Playwright suite; owned-elsewhere tests move to their plans`.

---

## Parity map (9.0: 77 lines, 6 of them moved out)

Keys are `people.<domain> (Plan 9) | <item>`. Paths are under `ui/packages/ui/src/people/` unless they say otherwise. "e2e" means `ui/e2e/people-shell.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| tests `TestDoctorFindingsFor`, `TestIndexFileSharingTab`, `TestRowGroupErrorJS`, `TestSettingsSwitch`, `TestSettingsLimitsForm`, `TestSignInEditorMarksCodeOnly` | 6 | moved (`ui/parity-moves.json`; `parity.test.mjs::the six owned-elsewhere tests move out of Plan 9`), ticked with their owners' tests (TODO markers the controller fills from the merged Plans 3/5/7) |
| test `TestBannerText` | 4 | `impersonation-banner.test.tsx::the fixed line with the reason, min left, ending` |
| test `TestBannerEscapes` | 4 | `impersonation-banner.test.tsx::escapes every value` |
| test `TestBannerStop`; hooks `data-imp-act`, `data-imp-signout`, `data-imp-referrer` | 4 | `impersonation-banner.test.tsx::Stop: stopping, failed, 404 already ended, sign_out posted` |
| test `TestNoBannerWhenNull` | 4 | `impersonation-banner.test.tsx::no banner when null` |
| test `TestBannerEndingNoReloadLoop` | 4 | `impersonation-banner.test.tsx::ending asks every 20 s and never loops` |
| test `TestBannerUnknown` | 4 | `impersonation-banner.test.tsx::unknown: a link to the Stop page` |
| test `TestStopPage`; ids `#imp-stop` (impersonation-stop.html:23 and impersonation.js:22, one key); hooks `data-imp-stop-body` (one key), `data-domain` (one key), `data-imp-nothing`, `data-imp-stop-status` | 4 | `impersonation-stop-page.test.tsx::every state` |
| id `#pc-imp-banner`; hooks `data-imp-text`, `data-imp-msg` | 4 | `impersonation-banner.test.tsx::the fixed line with the reason, min left, ending` |
| test `TestNavSignOut` | 3 | `user-menu.test.tsx::Your page, Your sign-in methods, Sign out` |
| test `TestBarSignOut`; hook `data-pn-signout` | 3 | `sign-out.test.tsx::impersonating: Stop first, then its sign_out; 404 posts the form; failure posts nothing` |
| test `TestSharedNav`; id `#site-nav` (mysignin.html:36 and people.html:40, one key) | 2, 3 | `nav.test.ts::other sites: Portal for all, Hub for admins, unsafe URLs dropped` |
| tests `TestHubPeopleBase`, `TestHubGroupLink` | 2 | `links.test.ts::people and group links escape, Hub links from hub_url` |
| tests `TestHubPeopleRedirects`, `TestPeoplePageDomain` | 2, 6 | `links.test.ts::people and group links escape, Hub links from hub_url`, e2e `old tabs land` |
| test `TestNoEnrollWording` | 5 | `copy-rules.test.ts::no enrol wording` |
| tests `TestPickerJS`; hooks `data-pick`, `data-pick-population`; values `data-pick="person"`, `data-pick="group"` | 5 | `pick.test.ts::matching, exclusions and refused choices`, `pick-input.test.tsx::datalist and data-pick hooks; the problem inline` |
| tests `TestFreshAuthKcActionAllowlist`, `TestFreshAuthRefusal` | 5 | `fresh.test.ts::refusal and the action allowlist pass through` |
| tests `TestFreshAuthStatelessRefusals`, `TestCallbackForwardsKcActionStatus` | 5 | `callback.test.ts::stateless callbacks: refused from another source or origin, and on a proof flow`, `::kc_action_status is forwarded` |
| id `#pd-secret-value`; values `data-act="copy-secret"`, `data-act="hide-secret"` | 5 | `shown-once.test.tsx::copy and done; nothing kept` |
| value `data-act="dialog-close"`; id `#pd-dialog-title` | 5 | `shown-once.test.tsx::copy and done; nothing kept` (the dialog's close and title) |
| hooks `data-pdtab`, `data-panel`; values `data-pdtab="people"`, `"groups"`, `"org"`, `"setup"`, `data-panel="people"`, `"groups"`, `"org"`, `"setup"`; ids `#pd-tab-people`, `#pd-tab-groups`, `#pd-tab-org`, `#pd-tab-setup`, `#pd-tab-`, `#pd-panel-people`, `#pd-panel-groups`, `#pd-panel-org`, `#pd-panel-setup`, `#pd-panel-` | 3 | `people-shell.test.tsx::the old tabs are routes` |
| id `#people` | 3 | `people-shell.test.tsx::nav by role, Other sites, header` (`main#people`) |
| routes `/^#people\/(.+)$/`, `/^#groups(?:\/(.+))?$/`, `/^#users\/([^?]+)(?:\?(password\|invite))?$/`, `/^#invite(?:\?(.*))?$/` | 6 | e2e `old tabs land` |

**Lines (ui-parity.md @ `ef572105`):** 1402–1412, 1416, 1428–1429, 1435–1441, 1447–1449, 1451–1452, 1454–1456, 1464–1465, 1469, 1495, 1537–1539, 1626–1637, 1639–1663, 1715, 1834–1836.

### Line owners across the series

Every line of the people block (1398–1856), plus the three moved in from Plan 7, has exactly one sub-plan:

| Sub-plan | Lines |
|---|---|
| 9.0 | as above (77) |
| 9a | 1400, 1457–1462, 1503–1516, 1602–1618, 1625, 1638, 1718–1719 |
| 9b | 920 (`TestPasswordActionCopy`, moved in), 1413–1415, 1417, 1424, 1426, 1442–1444, 1450, 1463, 1466–1468, 1470–1494, 1496–1502, 1517–1518, 1619, 1622, 1720–1727, 1729, 1733, 1740–1742, 1744–1755, 1779–1792, 1813–1823, 1826–1829 |
| 9c | 895 (`TestDirectoryMailSections`, moved in), 1398–1399, 1433–1434, 1519–1536, 1540–1587, 1620–1621, 1623–1624 |
| 9d | 1427, 1588–1601 |
| 9e | 893 (`TestMySignInMailSection`, moved in), 1422–1423, 1425, 1430–1432, 1445–1446, 1716–1717, 1728, 1730–1732, 1734–1739, 1743, 1756–1778, 1793–1812, 1824–1825 |
| 9f | 1401, 1418–1421, 1664–1714 |
| 9g | 1453, 1830–1833, 1837–1856 |

### Shared keys (one key, lines in more than one sub-plan)

| Key | Lines → sub-plans |
|---|---|
| fresh-auth `PortcullisFreshAuth.start` | 1700 → 9f; 1792, 1821 → 9b; 1793 → 9e; 1853 → 9g |
| fresh-auth `PortcullisFreshAuth.cancel` | 1712 → 9f; 1791, 1820, 1826 → 9b |
| confirm `q` | 1620 → 9c (remove from a group); 1794 → 9e (remove an authenticator app); 1829 → 9b (Plan 6's SSH card Revoke all, mounted on the person page) |
| hook `data-vpn-id` | 1787 → 9b (the person's VPN card); 1849 → 9g |
| hook `data-vpn-name` | 1788 → 9b; 1846 → 9g |

The other duplicated keys stay within one sub-plan:
- `#imp-stop`, `data-imp-stop-body`, `data-domain` and `#site-nav` are 9.0's;
- `data-act` and `data-user` are 9a's;
- `data-pw-hint` and `openImpersonate(st)` are 9b's;
- "The password won't be shown again — close?" is 9e's.

## Done when

- Tasks 1–6 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked.
- `TestOpenAPISchemaTodoCount` logs no more `todo` operations than before (this plan adds no route).
- With `HUB_DEV=1 HUB_UI=next`, people.<domain> shows the shell for bob, dana and alice, the banner and the Stop page, on the fixture Hub in three engines, two viewports and both themes.

## Not in this plan

- Every page's content: 9a–9g.
- `/vpn/` as its own export, reachable off the VPN: 9g.
- The Hub shell's own Sign out (Plan 1's `data-pn-signout` / `#pn-sign-out` lines). `<SignOutForm>` is exported, so the Hub can mount it.
- A people-side nav count.
