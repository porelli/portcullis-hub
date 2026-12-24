# Next.js UI — Plan 6: Access (SSH access, VPN devices, Sign-in history) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/access/` with its three sections. **SSH access** has five sub-sections: Hosts, Host groups, Grants, Access preview and Certificates. **VPN devices** lists every person's devices, and **Sign-in history** shows one person's history. Also build two components other plans mount: the Settings → SSH form (Plan 7 mounts it in `#ssh-settings-root`) and the people-side SSH card (Plan 9 mounts it on the Sign-in page and on People → person). Every one of the 49 "Access (Plan 6)" lines of `docs/superpowers/ui-parity.md` is ticked and pinned by a test. Move the client logic the approved notes list to the server:
- a machine-readable error kind, so the UI never matches "a fresh sign-in is required" in a body;
- whether a draft grant is privileged, and whether its save needs the typed name or a fresh sign-in (it can depend on a host's report, which only the Hub knows);
- the host-group fields PUT accepts (`editable`), and the grants that use a group;
- a host's `behind`, its reported `accounts` and its `notes`;
- a provider device's `manage` link.

**Starts after Hub PR #98 (Plan 2), Plan 4 and Plan 5 are merged.** It consumes:
- **Plan 2:** `confirm` / `typedConfirm` with `body: ReactNode`, `cancelLabel`, `confirmLabel`, `onApprove` (run inside the click), `hooks` and `note`; `DataTable`'s `rowProps` / `renderCard`; `useMediaQuery`; `parity-ticks.json`; the e2e `routeX(page, scenario)` pattern.
- **Plan 4:** `useHubTime` / `formatHubDateTime` / `agoWords`, `session.time_zone`, and the `warn` badge tone.
- **Plan 5:** `uiroute.Link` (`{route, params, label}`) and the rule that a link shows only when `ROUTE_PATHS.hub` has its route.

Plan 3 isn't needed. Plan 8 starts after this plan, because it consumes the error-kind header (Task 1). This plan ships as one Hub PR, with its contract docs PR merged first.

**Architecture:**
- **Go:**
  - an `X-Portcullis-Error-Kind` response header on refusals the UI branches on (the text body is unchanged);
  - additive fields on the SSH host, host-group and grant-preview views;
  - one new UI-only read, `POST /api/ssh/grants/check`;
  - a `manage` link on VPN devices.
- **UI:**
  - pure models in `ui/apps/hub/lib/access/`;
  - one fresh-sign-in helper, `lib/access/fresh.ts`, used by every SSH write;
  - components in `ui/apps/hub/components/access/` (the page, VPN, history) and `components/ssh/` (the SSH sub-sections and the settings form);
  - the people card in `ui/apps/people/components/ssh/`.
  - Every `confirm()` / `prompt()` of `ssh.js`, `access.js` and `myssh.js` becomes a dialog, and every inline form becomes a sheet.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. The person and name fields are `<Input list>` with a `<datalist>`, not a new combobox component.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Plans 1, 2, 4 and 5,** for their Interfaces: `api`, `unwrap`, `ApiError`, `freshAuth` / `useFreshAuth` / `FreshAuthError` / `cancelFreshAuth`, `confirm`, `typedConfirm`, `Sheet`, `Dialog`, `DropdownMenu`, `DataTable`, `Mono`, `Badge`, `Button write`, `useCanWrite`, `useQueryParam`, `toast`, `useMediaQuery`, `useHubTime`, `expectNoA11yViolations`, `expectNoHorizontalScroll`, `settle`.
- **Mockups** (approved as drawn on 2026-12-22, with every API change in notes §3 and the picks in §2): `.superpowers/brainstorm/plan68-access-audit/content/access-ssh-hosts.html`, `access-ssh-groups-grants.html`, `access-ssh-certs.html`, `access-vpn-history.html` and `notes.md` §1.1–1.14, §2.1–2.9, §3.1–3.6, §5.2–5.3 (workspace root). Their words are the copy.
- **The old UI:** `web/access.js`, `web/ssh.js`, `web/myssh.js` (the card only; the delegates' tab is Plan 9's), and `internal/httpapi/webui_access_test.go`, `webui_ssh_test.go`.
- **Contract:** §18.13, §18.16, §16, §8.2, §9.7 "A person's VPN devices", §5.1.

## Global Constraints

- Plan 1's, Plan 2's and Plan 4's Global Constraints apply unchanged:
  - the static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes;
  - the secret rules;
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the old-UI freeze (`web/` isn't touched);
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; after Go changes `go vet ./... && go test -race ./... && gofmt -l .`; after UI changes `make ui && make ui-check`);
  - the contract page first;
  - additive API changes only;
  - Hub time.
- **Hub listener only, administrators only,** apart from the people card (people listener, the caller's own card or a person's they may help). The Access page never calls a people-listener route.
- **No polling.** The old Access tab didn't poll. Every list is read on open and refetched after each write and on *Try again*.
- **Times** use Plan 4's Hub zone, through a new `shortHubDateTime`: "22 Dec, 11:40" in the current year, "22 Dec 2025, 11:40" otherwise. Dates without a time (host certificate until, device expiry, listed until) read "29 Dec 2026". "—" means none, "never" means no expiry. Never `toISOString()` or the browser's zone.
- **Fingerprints and long ids.** Fingerprints are shortened in tables to `SHA256:Ke77…u3Ld` (the first 4 and last 4 characters after `SHA256:`), with the full value in a `title` and in `aria-label`. Dialogs show them in full. Ids and names truncate with a `title`.
- **Fresh sign-in, two kinds** (the `ssh.js` rule, kept):
  - **Always fresh:** Add host, New enrolment code, Remove host, a privileged grant's Save, Un-revoke and Sign a host key. Each calls `freshAuth()` first thing in its click (or in `onApprove`, which Plan 2 runs inside the click), with no `await` before it. The button carries a lock icon, and the sheet or dialog carries the one-line note drawn ("Adding a host needs a fresh sign-in. The sign-in window opens when you click Add host.").
  - **On demand:** host-group Save, a non-privileged grant's Save, and the SSH settings' Save. The write goes out without a proof. An answer with kind `fresh_auth_required` shows the inline note `data-ssh-fresh` ("This change needs a fresh sign-in." plus the Hub's reason when the sheet draws one) with *Confirm with a fresh sign-in*, whose click starts `freshAuth()` and sends again.
  - A `FreshAuthError` shows its message inline as `role="alert"`. `cancelled` shows nothing.
- **Error kinds, not text.** The UI branches only on `ApiError.kind` (`fresh_auth_required`, `in_use`, `impersonating`), never on a message. Every other refusal shows its text inline as `role="alert"`, never as a toast.
- **Confirms.** Every dialog has Cancel focused, and a red approve button for removals and revocations. Dialogs are bottom sheets below `md`. There's no `window.confirm` or `prompt` (Plan 1's AST ban).
- **Server text is text.** Device names, browsers, history details, findings, trust commands, CA keys and certificates are text nodes. Copy buttons copy the exact string.
- **Hooks.** Every `data-ssh-*`, `data-vpn-*`, `data-hist-*` and `data-access-*` hook and id in the parity list stays on its equivalent element. Core e2e uses none of them.
- **Impersonation.** Every write in this plan is `<Button write>`: Add a host…, New host group…, New grant…, Sign a host key…, every menu item that writes, Save, Delete, Remove, Revoke, Un-revoke, *Confirm with a fresh sign-in*, and the people card's Revoke. Reads, Who can reach…, Preview, Show and Older still work.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **The popup opens from the click.** For each always-fresh action, a spy on `window.open` records a call before the click handler returns (a synchronous flag read right after `fireEvent.click`). Nothing awaits before `freshAuth()`: not a refetch, not a check, not a dialog promise. Pinned in Task 5, and in each action's test in Tasks 7–9.
2. **The enrolment code is never kept.** The code lives only in the dialog's React state:
   - it isn't in the URL, `localStorage`, `sessionStorage` or the TanStack cache (the mutation's result is read once and dropped with `gcTime: 0`);
   - a click outside doesn't close the dialog, while Done and Esc do and clear it;
   - `pagehide` clears it;
   - after closing, no DOM node holds it.
   Pinned in Task 5.
3. **A grant that is privileged only because of a host's report.** With a fixture where the Hub's check says `privileged: true, why: "web-2 reports sudo for deploy"` for a draft the old `looksPrivileged` calls harmless, the sheet shows the typed field and the reason, and Save stays off until the name matches. A check answer for an older draft (the fields changed while it was in flight) is ignored and never enables Save. Pinned in Task 8.
4. **Hostile strings.** The following all render as literal text: a device named `Laptop <b>`, a history browser `Firefox <i>`, a host finding `<img src=x onerror=alert(1)>`, and a trust command with `"; rm -rf /`. The download link on the people card is shown only for `https:` (`javascript:alert(1)` gives no link and no `href`). Pinned in Tasks 7, 10 and 11.
5. **A 64-character host id and a full fingerprint on a phone.** The hosts cards, the certificates selection bar and the Un-revoke dialog never scroll sideways at 390 px. The fingerprint wraps in the dialog and truncates in lists. Pinned in Task 13.
6. **Impersonation.** Every write in the list above is disabled with "Read-only while impersonating", and every read still works. Pinned in Task 13.

---

### Task 1: Error kinds as a header (Go)

**Files:**
- Modify (first, as a separate docs PR, with Tasks 2–3's contract changes): contract §5.1 "Errors" (a new paragraph) and the Hub copy.
- Modify: `internal/freshauth/freshauth.go` (`ErrRequired`), `internal/hub/hub.go` (`KindOf`, `ErrInUse`), every `statusErr(http.StatusForbidden, freshauth.Message)` site in `internal/hub/` (found with grep), `internal/hub/ssh_admin.go` (`DeleteHostGroup`'s in-use refusals), `internal/httpapi/ssh_admin.go` (`writeAnyErr`), `internal/httpapi/credentials.go` (`credentialErr`), the `writeAPIErr` helper, `internal/httpapi/middleware.go` (`RefuseWhileImpersonated`).
- Modify: `ui/packages/api/src/client.ts` (`unwrap` reads the header) and `client.test.ts`.
- Test: `internal/hub/errkind_test.go`, `internal/httpapi/errkind_test.go`.

**Interfaces:**
- Produces:

```go
// freshauth: the one refusal value (Message stays its text).
var ErrRequired = errors.New(Message)

// hub: an error's kind for the UI ("" = none). It checks errors.Is against
// the sentinels, never the text.
const (
	KindFreshAuthRequired = "fresh_auth_required" // freshauth.ErrRequired
	KindInUse             = "in_use"              // ErrInUse: a host group grants or hosts use
	KindImpersonating     = "impersonating"       // set by RefuseWhileImpersonated only
)
var ErrInUse = errors.New("in use")
func KindOf(err error) string
```

- **The header.** `X-Portcullis-Error-Kind: <kind>` is set on the error answer by `writeAnyErr`, `credentialErr` and `writeAPIErr` when `KindOf(err) != ""`. `RefuseWhileImpersonated` always sets `impersonating`. The body, status and `Content-Type` are unchanged, so the CLI, MCP tools and every existing test still see the same text.
- **Sentinels at the sites.**
  - Each fresh-sign-in refusal becomes `&StatusError{Status: 403, Err: freshauth.ErrRequired}`. Its text is still exactly `a fresh sign-in is required`.
  - `DeleteHostGroup`'s 409 "grant %s uses host group %s: delete it first" (and the hosts case) wraps `ErrInUse` with `fmt.Errorf("…: %w", ErrInUse)`. Its text is unchanged.
- **The client.** `unwrap` sets `ApiError.kind` from `X-Portcullis-Error-Kind` on a `text/plain` answer, when the header matches `^[a-z_]{1,40}$`. JSON answers keep `error_kind`.

- [ ] **Step 1: Write the failing tests.**
  - `TestKindOf`: `freshauth.ErrRequired` wrapped twice → `fresh_auth_required`; the in-use error → `in_use`; a plain `statusErr(403, "a fresh sign-in is required")` built from text → `""`. That last case proves the kind never comes from the text.
  - `TestNoTextFreshRefusals`: a source scan of `internal/hub/*.go` (non-test) finds no `statusErr(http.StatusForbidden, freshauth.Message)` left.
  - `TestErrorKindHeader`:
    - `PUT /api/ssh/settings` switching SSH on without a proof → 403, body `a fresh sign-in is required`, header `fresh_auth_required`;
    - `DELETE /api/ssh/hostgroups/lab` while grant `lab-users` uses it → 409 `in_use`, body unchanged;
    - any POST while impersonated → 403 `impersonating`;
    - a 400 → no header.
  - `client.test.ts`, `text/plain error with a kind header`: kind `fresh_auth_required`; a header `a b<c` is ignored.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'KindOf|NoTextFresh' ./internal/httpapi/ -run ErrorKindHeader` and `cd ui && npx vitest run packages/api`. Expected: FAIL.
- [ ] **Step 3: Implement.** Grep for every `freshauth.Message` refusal site and convert each one, the confirmation, impersonation and sign-in sites included. Their texts don't change, and Plan 8 relies on them.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): X-Portcullis-Error-Kind on fresh sign-in, in-use and impersonation refusals`.

### Task 2: Server-side SSH facts: host notes, editable host groups, the grant check (Go)

**Files:**
- Modify (in Task 1's docs PR): contract §18.16 (the new fields and `POST /api/ssh/grants/check`) and the Hub copy.
- Modify: `internal/hub/ssh_admin.go` (`SSHHostView`, `SSHHostGroupView`, `SSHHosts`, `SSHHostGroups`), `internal/hub/ssh_grants.go` (`GrantCheck`, shared with `SaveGrant`), `internal/httpapi/ssh_admin.go` (`handleSSHPreviewGrant`, `handleSSHCheckGrant`, the route), `api/openapi.yaml`.
- Test: `internal/hub/ssh_admin_test.go`, `internal/hub/ssh_grants_test.go`, `internal/httpapi/ssh_admin_test.go`.

**Interfaces:**
- Produces:

```go
// SSHHostView gains:
//   Behind   bool          `json:"behind"`   // managed, enrolled and Applied < Serial
//   Accounts []string      `json:"accounts"` // the last report's Accounts.Present (untrusted text), sorted; [] when none
//   Notes    []SSHHostNote `json:"notes"`    // the Hub's own words about this host; []
type SSHHostNote struct {
	Code string `json:"code"` // stale | behind | not_enrolled | removal_pending
	Text string `json:"text"`
}
// SSHHostGroupView gains:
//   Editable state.SSHHostGroup `json:"editable"`  // exactly the fields PUT accepts, with host_certs
//   GrantIDs []string           `json:"grant_ids"` // the grants on it, sorted
// The check of a draft grant (POST /api/ssh/grants/check, and added to /preview's answer):
type GrantCheck struct {
	Privileged      bool   `json:"privileged"`
	Why             string `json:"why,omitempty"`    // sshaccess.PrivilegedIn's reason
	ConfirmRequired bool   `json:"confirm_required"` // the typed group name is needed for this save
	FreshRequired   bool   `json:"fresh_required"`   // a fresh sign-in is needed for this save
}
func (h *Hub) CheckGrant(ctx context.Context, c *directory.Caller, g state.SSHGrant) (GrantCheck, error)
```

- **The note texts** (the mockup's, made general):
  - `stale`: "No sync for <3 h 12 min>: the host's timer may be stopped (`systemctl status portcullis-host.timer`).";
  - `behind`: "Bundle <12> of <14> applied: the latest changes aren't on this host yet.";
  - `not_enrolled`: "Waiting for enrolment: run the enrolment code on the host. Get a new code from the ⋯ menu if it expired.";
  - `removal_pending`: "Removal pending: the host removes its Portcullis accounts and files at its next sync."
- **`state` stays** the string it is today: `ready`, `problem`, `stale`, `waiting for enrolment`, `removed` or `unmanaged`. OpenAPI documents it as that enum. MCP's `ssh_hosts` reads it, so it doesn't change. The UI turns it into words (Task 4).
- **`CheckGrant`** runs the same decisions `SaveGrant` makes, from one shared function `grantSaveNeeds(st, before, g) (priv bool, why string, typed, fresh bool)`, so the check can't drift from the save. `before` is the stored grant when `g.ID` names one.
- **The routes.** `POST /api/ssh/grants/check` takes a `state.SSHGrant` (strict decode) and answers `GrantCheck`. It's admins only, on the Hub listener, and has no MCP tool. `POST /api/ssh/grants/preview` answers `{rows, privileged, why, confirm_required, fresh_required}`: `rows` is unchanged, and the rest is added.

- [ ] **Step 1: Write the failing tests.**
  - `TestSSHHostFacts`:
    - a host with applied 12 and serial 14 → `behind`, plus a `behind` note with "Bundle 12 of 14 applied";
    - its last sync 3 h 12 min ago → a `stale` note;
    - a host not enrolled → `not_enrolled`;
    - a removed host → `removal_pending`;
    - an unmanaged host → `behind: false` and no notes;
    - a report with `present: ["bob","anna"]` → `accounts: ["anna","bob"]`.
  - `TestSSHHostGroupEditable` (replaces the `hgBody` half of `TestSSHTabPrivilegedCheck`): `PUT /api/ssh/hostgroups/web` with exactly `editable` as its body is accepted by the strict decode and changes nothing. `editable` never holds `hosts`, `grants`, `trust_command` or `builtin`. `grant_ids` lists `lab-users` for `lab`.
  - `TestCheckGrantMatchesSave` (replaces the `looksPrivileged` half of `TestSSHTabPrivilegedCheck`, case for case, and adds the report case):
    - `sudo: none`, own account → not privileged;
    - `sudo: full` → privileged, `confirm_required`, `fresh_required`;
    - account `root` → privileged;
    - port forwarding → privileged;
    - agent forwarding → privileged;
    - a draft privileged only because host `web-2` reports `deploy` as sudo-capable (RR-H1) → privileged, with that `why`;
    - an unchanged privileged grant already saved through the privileged path → privileged, not `confirm_required`, not `fresh_required`.
    - For each case, `SaveGrant` without the typed name and proof refuses exactly when the check says they are required.
  - `TestGrantPreviewCarriesCheck`: `/preview` returns `rows` as before, plus the four fields.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'SSHHostFacts|HostGroupEditable|CheckGrant' ./internal/httpapi/ -run GrantPreviewCarriesCheck`. Expected: FAIL.
- [ ] **Step 3: Implement.** Register the route on the Hub mux only. Add it to the OpenAPI route list and the route recorder's expectations.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ssh): host notes, behind and accounts; editable host groups; the server's grant check`.

### Task 3: VPN device links and the Access OpenAPI schemas

**Files:**
- Modify (in Task 1's docs PR): contract §16 / §9.7 (`manage` on `GET /api/vpn/devices`) and the Hub copy.
- Modify: `internal/hub/vpn_devices.go` (`VPNDeviceView.Manage`), `internal/hub/vpn_admin.go`, `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Test: `internal/hub/vpn_admin_test.go`, `internal/httpapi/openapi_test.go`.

**Interfaces:**
- `VPNDeviceView` gains `Manage *uiroute.Link \`json:"manage,omitempty"\``. It's set only when `!Managed` and the provider is a marketplace instance: `{route: "/apps/instance/", params: {id: <provider instance>, tab: "vpn"}, label: "Manage in <provider_label>"}`. `provider_label` is always set: the instance's name, or "Built-in (WireGuard)".
- **The schemas:**

| Operation | Request → response (Go type) |
|---|---|
| `getSshSettings` / `putSshSettings` | → `SSHSettingsView`; `{enabled, default_ttl_hours, code?, code_verifier?, nonce?}` |
| `getSshHosts` | → `{hosts: SSHHostView[]}` (`state` the enum above, `notes[].code` an enum) |
| `postSshHosts` | `{id, names, addrs, host_groups, managed, code, code_verifier, nonce}` → `{id, code?}` |
| `postSshHostsByIdCode`, `deleteSshHostsById`, `postSshHostsByIdAccountsByNameRemove` | as today |
| `getSshHostgroups` / `postSshHostgroups` / `putSshHostgroupsById` / `deleteSshHostgroupsById` | → `{host_groups: SSHHostGroupView[]}`; the body is `SSHHostGroup` (+ `id` on create, + the proof fields) |
| `getSshGrants`, `postSshGrants`, `putSshGrantsById`, `deleteSshGrantsById` | → `{grants: SSHGrantView[]}`; the body is `SSHGrant` + `confirm?` + the proof fields |
| `postSshGrantsCheck` / `postSshGrantsPreview` | → `GrantCheck` / `{rows: AccessRow[]} & GrantCheck` |
| `getSshHostgroupsByIdAccess`, `getSshHostsByIdAccess`, `getSshPeopleByUAccess` | → `{rows: AccessRow[]}` |
| `getSshCertificates`, `postSshCertificatesRevoke`, `postSshCertificatesUnrevoke`, `postSshHostCertificates` | → `SSHCertificatesView`; `{revoked}`; 204; `{certificate, valid_before}` |
| `getVpnDevices` / `deleteVpnDevicesById` | → `HostDeviceView[]` |
| `getDirectoryUsersByUsernameSigninHistory` | → `HistoryPage` (`entries[].kind` an enum: `sign_in`, `step_up`, `failed`, `confirmed`, `opened`, `help`, `method`, `certificate`, `ssh_certificate`, `impersonation`) |
| `getDirectory` | → `DirectoryView`, only if it is still `todo` (this plan reads `users[].id`) |
| `getMeSsh`, `postMeSshRevokeAll`, `getDirectoryUsersByUsernameSsh`, `postDirectoryUsersByUsernameSshRevokeAll` | → `MySSHView`; `{revoked}` |

**Interfaces:** `client.ts` exports `SSHSettingsView`, `SSHHostView`, `SSHHostNote`, `SSHHostGroupView`, `SSHHostGroup`, `SSHGrantView`, `SSHGrant`, `GrantCheck`, `AccessRow`, `SSHCertificatesView`, `IssuedRecord`, `SSHRevokedView`, `HostDeviceView`, `HistoryPage`, `HistoryEntry` and `MySSHView`.

- [ ] **Step 1: Write the failing tests.**
  - `TestVPNDeviceManageLink`: a NetBird device → `manage: {route:"/apps/instance/", params:{id:"netbird", tab:"vpn"}, label:"Manage in NetBird"}`; a built-in device has no `manage`.
  - `TestOpenAPIAccessSchemas`: `checkSchema` for each row against its Go type.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run VPNDeviceManageLink ./internal/httpapi/ -run OpenAPIAccess`. Expected: FAIL.
- [ ] **Step 3:** Write the schemas, and remove their `x-portcullis-schema: todo`. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 4:** Run the same tests and `cd ui && npm run typecheck`. Expected: PASS. Note the drop in the todo count in the PR.
- [ ] **Step 5: Commit** `feat(api): VPN manage links; OpenAPI schemas for Access`.

### Task 4: The Access model, short Hub times and data hooks

**Files:**
- Modify: `ui/apps/hub/lib/time/hub-time.ts` (`shortHubDateTime`, `hubDate`), `ui/apps/hub/test/hub-time.test.ts`.
- Create in `ui/apps/hub/lib/access/`: `model.ts`, `history.ts`, `queries.ts` (tests `ui/apps/hub/test/access-model.test.ts`, `access-history.test.ts`, `access-queries.test.ts`).

**Interfaces:**
- **`hub-time.ts`:**
  - `shortHubDateTime(iso, zone, nowMs)` → "22 Dec, 11:40", or "22 Dec 2025, 11:40" when the year (in `zone`) isn't the current one;
  - `hubDate(iso, zone)` → "29 Dec 2026";
  - both return "—" for empty or invalid input, or a year before 2000, as the old `when()` did.
  - `useHubTime()` gains `short(iso)` and `date(iso)`.
- **`model.ts`:**
  - `SECTIONS = [['ssh','SSH access'], ['vpn','VPN devices'], ['signins','Sign-in history']]`;
  - `SSH_SUBS = [['hosts','Hosts'], ['hostgroups','Host groups'], ['grants','Grants'], ['access','Access preview'], ['certs','Certificates']]`;
  - `sectionOf(q)` / `subOf(q)`: an unknown value → `ssh` / `hosts`, as `render()` did.
  - `HOST_STATE`: `ready` → {word:'ok', variant:'success'}, `problem` → {'problem','danger'}, `stale` → {'stale','warn'}, `waiting for enrolment` → {'not enrolled','warn'}, `removed` → {'removal pending','secondary'}, `unmanaged` → {'unmanaged','secondary'}. An unknown state shows its own text with `secondary`.
  - `needsAttention(h)`: `stale`, `problem` or `waiting for enrolment`.
  - `bundleText(h)`: "14 / 14", or "12 / 14 behind" when `h.behind`, or "—" when unmanaged.
  - `sshHeaderStatus(settings, hosts)`: "SSH access is on · 6 hosts, 2 need attention · certificates last 8 h by default". It drops ", 0 need attention", says "no hosts yet" with no hosts, and reads "SSH access is off" when off.
  - `ACCOUNT_WORDS(a)`: `{username}` → "own account".
  - `grantRights(g)`: "own account · sudo · 2 h", "root · 1 h · forwarding: agent", with the `(default)` suffix when `ttl_hours` is 0.
  - `words(s)`: the old split on spaces and commas.
  - `shortFP(fp)`: as in Global Constraints.
  - `USER_RE = /^[a-z0-9._-]{1,64}$/`.
  - `httpsURL(u)`: the old `myssh.js` check.
  - `vpnHeaderStatus(list)`: "6 devices on 2 providers · 3 online now".
  - `personHref(session, u)`: `${session.people_url}/people/?name=${enc(u)}`.
- **`history.ts`:**
  - `SHORT` (the method words) and `SOURCES` (the unknown-source words), verbatim from `access.js`;
  - `whatText(e)`: the old function, case for case;
  - `KIND_STYLE`: the icon and variant per kind — `failed` red with the word "failed", `impersonation` amber with the lucide `Eye` (as on Live), the others neutral, each with a lucide icon;
  - `HISTORY_PAGE = 20`.
- **`queries.ts`:**
  - `useSSHSettings()` (`['ssh','settings']`), `useSSHHosts()` (`['ssh','hosts']`), `useHostGroups()` (`['ssh','hostgroups']`), `useGrants()` (`['ssh','grants']`), `useCertificates(user)` (`['ssh','certs',user]`), `useVPNDevices()` (`['vpn','devices']`), `useDirectoryUsernames()` (`['directory','usernames']`: the ids from `GET /api/directory`, read once, `staleTime` 5 min; an error gives `[]` and the fields stay free text).
  - `useSignInHistory(user)` is an infinite query (`['signins',user]`) over `before=next`. It never runs when `!USER_RE.test(user)`.
  - `invalidateSSH(qc)` invalidates every `['ssh']` key.
  - None of them polls.

- [ ] **Step 1: Write the failing tests.**
  - `hub-time.test.ts`, `short times drop the current year` (with `TZ=Pacific/Auckland` in the setup, zone `Europe/Rome`).
  - `access-model.test.ts`, `section and sub fall back`.
  - `access-model.test.ts`, `host states in words with their variants`.
  - `access-model.test.ts`, `bundle and header status words`: the mockup's line; 0 attention; no hosts; off.
  - `access-model.test.ts`, `grant rights, account words and short fingerprints`.
  - `access-model.test.ts`, `https download only`: `javascript:alert(1)`, `http://x` and `not a url` give `''`.
  - `access-history.test.ts`, `whatText for every kind` (the `whatText` half of `TestAccessSignInHistoryNode`, plus each kind, case for case).
  - `access-queries.test.ts`, `history refuses a bad username before any request` (`Alice!` → no fetch), and `Older passes the cursor back as it came`: the second request is `…/alice/signin/history?limit=20&before=c%2F1%2B2`. Both from `TestAccessSignInHistoryNode`.
  - `access-queries.test.ts`, `nothing polls`: no refetch within 60 s under fake timers.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/hub-time.test.ts apps/hub/test/access-model.test.ts apps/hub/test/access-history.test.ts apps/hub/test/access-queries.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Access model, short Hub times and data hooks`.

### Task 5: Fresh sign-in writes and the shown-once code dialog

**Files:**
- Create: `ui/apps/hub/lib/access/fresh.ts`, `ui/apps/hub/components/ssh/fresh-note.tsx`, `ui/apps/hub/components/ssh/code-dialog.tsx`, each with a test.

**Interfaces:**
- **`fresh.ts`:**

```ts
type Proof = { code: string; code_verifier: string; nonce: string };
/** Always fresh: call from the click itself. Starts freshAuth() synchronously, then send(proof). */
function useFreshThen(): <T>(send: (p: Proof) => Promise<T>, opts?: { onStatus?: (t: string) => void }) => Promise<T>;
/** On demand: send() without a proof; a fresh_auth_required answer resolves {needsFresh: true, retry}.
 *  retry() must be called from a click: it starts freshAuth() synchronously, then send(proof). */
function useFreshRetry(): <T>(send: (p?: Proof) => Promise<T>) =>
  Promise<{ ok: true; value: T } | { ok: false; needsFresh: true; retry: () => Promise<T> }>;
```

  - Both are built on Plan 1's `useFreshAuth()`. `retry` never reuses a proof.
  - `FreshAuthError('cancelled')` rejects with an error whose message is `''`.
- **`<FreshNote retry reason?>`** (`data-ssh-fresh`): "This change needs a fresh sign-in." plus `reason` when given (the sheet passes its own, e.g. "switching host certificates off changes what people's machines trust."), and `<Button write>` *Confirm with a fresh sign-in*. While the popup runs, it shows Plan 1's status text, and a failure shows inline.
- **`<CodeDialog id code onClose>`** (`data-ssh-code-box`). It is titled "Enrol <id>" and carries:
  - the drawn sentence "Enrolment code for <id>. It's shown once and works for 15 minutes. Save it on the host as `code.txt` and run:";
  - `<Mono>sudo portcullis host enroll < code.txt</Mono>` with Copy;
  - a read-only `<textarea data-ssh-code aria-label="Enrolment code for <id>">`, focused and selected on open;
  - *Copy the code*, whose fallback on a clipboard failure is "Select the code and copy it.";
  - the note "It isn't stored in the browser or the address bar…" and Done.
  - Radix `onPointerDownOutside` and `onInteractOutside` are prevented. Esc and Done close it, and closing clears the state. A `pagehide` listener clears it too.

- [ ] **Step 1: Write the failing tests.**
  - `fresh.test.ts`, `always fresh opens the popup inside the click` (Review Focus 1): `window.open` is called before the handler returns, and `send` gets the proof.
  - `fresh.test.ts`, `on demand: sent without a proof first; fresh_auth_required offers retry` (the `PortcullisFreshAuth.start` / `fresh(what, …)` lines): first call body without `code`; `ApiError{status:403, kind:'fresh_auth_required'}` → `needsFresh`; `retry()` from a click → `window.open` synchronously, then the second body has the proof.
  - `fresh.test.ts`, `another 403 isn't a fresh sign-in`: `kind: 'impersonating'` → rejects with its message, no retry.
  - `fresh-note.test.tsx`, `note, button and inline failure`: a `blocked` failure shows "Allow pop-ups for this page…".
  - `code-dialog.test.tsx`, `shown once and dropped` (Review Focus 2): the textarea holds the code and is selected; an outside click keeps it open; Done closes it, and after close no element's value or text contains the code; `pagehide` clears it; `localStorage`, `sessionStorage` and `location.href` never contain it.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/fresh.test.ts apps/hub/components/ssh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the fresh-auth, `data-ssh-fresh`, `data-ssh-code` and `data-ssh-code-box` lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): fresh sign-in writes and the shown-once enrolment code`.

### Task 6: The Access page, section tabs, SSH pills and states

**Files:**
- Create in `ui/apps/hub/components/access/`: `access-page.tsx`, `ssh-section.tsx`, `section-error.tsx`, each with a test.
- Modify: `ui/apps/hub/app/access/page.tsx` (it renders `<div id="tab-access"><div id="access-root"><AccessPage /></div></div>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<AccessPage>`:**
  - It reads `?section=`, `?sub=`, `?user=`, `?kind=`, `?name=`, `?root=` and `?host_groups=`.
  - It renders a tab list (`role="tablist"`, each tab `data-access-section="<id>"` with `aria-selected`), then `<div data-access-body="<section>">`.
  - Picking a tab replaces the URL (`history.replaceState`, never a push) with `/access/?section=<id>` and drops the other parameters.
  - The header's title is "Access". Its status line is `sshHeaderStatus`, `vpnHeaderStatus`, or "One person's sign-ins, failed sign-ins, apps opened, certificates and help". Its primary action follows the sub-section: *Add a host…*, *New host group…*, *New grant…*, *Sign a host key…*, or none on Access preview, VPN and history.
- **`<SSHSection sub>`:**
  - It reads `useSSHSettings()` first.
  - The pills (`role="tablist"`, `data-ssh-section="<id>"`) carry counts for Hosts, Host groups and Grants, from the loaded lists. *SSH settings →* (`data-ssh-settings-link`) sits on the right and links to `/settings/?section=ssh`.
  - `settings.problems` show as one `warn` note under the pills, ending in a link to SSH settings.
  - `<div data-ssh-body="<sub>">` holds the sub-section.
  - **SSH off:** the pills are `disabled`. The body is the empty state "SSH access is off" / "Switch it on in Settings → SSH to sign short-lived SSH certificates for people's host groups. A fresh sign-in is asked." / *Open Settings → SSH*.
- **`<SectionError error onRetry what>`:** "The <what> couldn't be loaded: <status> <message>." with *Try again*. It is `role="alert"`.

- [ ] **Step 1: Write the failing tests.**
  - `access-page.test.tsx`, `three tabs, ssh first; picking one replaces the URL` (the `data-access-section` / `data-access-body` lines and `#tab-access`, `#access-root`): `history.pushState` is never called.
  - `access-page.test.tsx`, `header action follows the sub-section`.
  - `ssh-section.test.tsx`, `pills with counts and the settings link` (`data-ssh-section`, `data-ssh-settings-link` → `/settings/?section=ssh`, `data-ssh-body`).
  - `ssh-section.test.tsx`, `SSH off disables the pills and links to settings`.
  - `ssh-section.test.tsx`, `problems as one note`.
  - `ssh-section.test.tsx`, `a load error shows Try again`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/access`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, tab and pill lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Access page with section tabs, SSH sub-sections and states`.

### Task 7: Hosts

**Files:**
- Create in `ui/apps/hub/components/ssh/`: `hosts.tsx`, `host-menu.tsx`, `add-host-sheet.tsx`, `remove-host.tsx`, `remove-account.tsx`, `who-can-reach.tsx`, `access-table.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<Hosts>`** reads `useSSHHosts()` and `useHostGroups()`. It renders a `DataTable` with the columns Host (`<Mono>` id, names under it), Host groups, State, Last sync, Bundle applied / current, Host certificate until, and actions. Each row is `data-ssh-host="<id>"`.
  - **State:** a `<Badge>` from `HOST_STATE`, plus "<n> findings" (`warn`) when the last report has findings.
  - **The detail row,** a `<details>` under the row, shown when the host has findings, notes, or is unmanaged:
    - every `notes[].text` and every finding (`subject`: `detail`, as text);
    - for an unmanaged host, "Unmanaged: it trusts the CA through host group <g>. Run once on the host:" followed by each group's `trust_command` in `<Mono>` with Copy (`data-ssh-trust="<group>"`), from `useHostGroups()`.
  - **Actions:** *Who can reach…* (visible) and a ⋯ menu (`host-menu.tsx`). On a managed host that isn't removed, the menu has New enrolment code…, Remove an account… and *Certificates for this host's groups* (a link to `/access/?section=ssh&sub=certs&host_groups=<ids>`), and every host has Remove host…. Below `md`, the menu is a bottom sheet with 44 px rows.
  - **Below `md`,** each host is a card, as drawn: "web-2 · stale", "web-2.example.org · web", "synced 22 Dec, 08:29 · bundle 12 / 14 · host cert until 29 Dec 2026", then *Who can reach…* and ⋯.
  - **The footer:** "Managed hosts sync every 5 min. Unmanaged hosts trust the CA with `portcullis host trust` and never report back."
  - **Empty:** "No hosts yet" / "Add a host to give people short-lived SSH certificates for it. Create a host group first if you need one other than the built-in all."
- **`<AddHostSheet>`** (from the header action):
  - Id (`data-ssh-new-host`, "Lowercase letters, digits and dashes. It can't change later."), Names, Addresses, and Host groups (a checkbox list from `useHostGroups()`);
  - the radio choice Managed (recommended) / Unmanaged, each with its drawn description;
  - the fresh note, then Cancel and *Add host*.
  - *Add host* runs `useFreshThen()(p => POST /api/ssh/hosts {…, ...p})`. A managed answer with `code` opens `<CodeDialog>`. An unmanaged one says "Added <id>. Set it up with the host group's host trust command.". A refusal stays in the sheet.
- **New enrolment code…** runs `useFreshThen()` from the menu item's `onSelect` (no await before it), then POSTs `/api/ssh/hosts/{id}/code` and opens `<CodeDialog>`.
- **`removeHost(h)`** is a `confirm()` titled "Remove <id>?", with the managed or unmanaged sentence drawn, "A fresh sign-in follows.", and a red *Remove <id>*. Its `onApprove` is `freshThen(p => DELETE /api/ssh/hosts/{id} with p)`. Success says "Removed <id>." and invalidates `['ssh']`.
- **`removeAccount(h)`** is a `confirm()` titled "Remove an account from <id>", with "The host locks the account, ends its sessions and removes it at its next sync." It has a field "Portcullis account" (`<Input list>` over `h.accounts`) and a red *Remove the account*, off while the field is empty. `onApprove` POSTs `…/accounts/{name}/remove`. The Hub's refusal shows under the field, and the dialog stays open. Success says "The host removes <name> at its next sync.".
- **`<WhoCanReach target>`** is a sheet (`data-ssh-access`) titled "Who can reach <id>", with "Every person, account and grant that reaches it now". It reads `GET /api/ssh/{hosts|hostgroups}/{id}/access` and renders `<AccessTable>`. It has *Open in Access preview* (→ `/access/?section=ssh&sub=access&kind=hosts&name=<id>`) and Close.
- **`<AccessTable rows>`:** the columns Person, Account (`<Mono>`), Host, root, sudo, Via, Certificate until and Status. Status is `ok` (`success`) or the Hub's words (`warn`), and "needs a stronger sign-in" adds the drawn footnote. Rows stack below `md`, as drawn ("anna as anna · ok"). With no rows it says "Nobody.".

- [ ] **Step 1: Write the failing tests.**
  - `hosts.test.tsx`, `rows, words and detail rows` (`data-ssh-host`): the mockup's six hosts; "12 / 14 behind"; notes and findings as text, with a finding `<img src=x onerror=alert(1)>` rendered literally (Review Focus 4).
  - `hosts.test.tsx`, `unmanaged trust command with Copy` (`data-ssh-trust`): Copy writes the exact command (the fixture's command contains `"; rm -rf /`).
  - `hosts.test.tsx`, `phone cards and the menu as a bottom sheet`.
  - `add-host-sheet.test.tsx`, `add host opens the popup in the click, then shows the code` (`data-ssh-new-host`, `fresh('host')`): the body carries `names`, `addrs` and `host_groups` split by `words`, plus `managed` and the proof.
  - `add-host-sheet.test.tsx`, `unmanaged: no code, the trust sentence`.
  - `host-menu.test.tsx`, `new code: fresh in onSelect, then the dialog` (`fresh('code')`).
  - `remove-host.test.tsx`, `dialog with Cancel focused; approve starts the popup; sends DELETE with the proof` (the remove-host confirm line and `fresh('remove-host')`). Cancel sends nothing.
  - `remove-account.test.tsx`, `field with suggestions; refusal under it; stays open`.
  - `who-can-reach.test.tsx`, `sheet with the table and Open in Access preview` (`data-ssh-access`).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/ssh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the hosts lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): SSH hosts with detail rows, add host, enrolment codes and removal dialogs`.

### Task 8: Host groups and grants

**Files:**
- Create in `ui/apps/hub/components/ssh/`: `host-groups.tsx`, `host-group-sheet.tsx`, `grants.tsx`, `grant-sheet.tsx`, `use-grant-check.ts`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<HostGroups>`:**
  - A `DataTable` with the columns Host group (`<Mono>` id, a `built-in` badge, the label under it), Hosts and name patterns, From (source-address; "anywhere" when empty, "· VPN only"), Options (badges in words: `host certs` / `no host certs`, `delegable`, `shared accounts`), Grants, and actions *Who can reach…* and *Edit…*, plus Delete in a ⋯ menu (not on `all`). Each row is `data-ssh-hg="<id>"`.
  - The detail row, for a group with a `trust_command` or `hints`: "Unmanaged hosts in <id>: run once on each", the command with Copy, then "Account names to create by hand on them: <hints>".
  - Below `md`, the rows are cards, as drawn.
- **`<HostGroupSheet group?>`** (`data-ssh-hg-form`):
  - **The title:** "New host group" or "Edit host group <id>", with the sub-line "<label> · <n> hosts · <n> grant(s)".
  - **The fields,** grouped as drawn ("Which hosts", "From where"): Id (read-only when editing), Label, Description, Unmanaged host name patterns, Only from these networks, Only through the Portcullis VPN, Host certificates, Delegable, and Create shared accounts on managed hosts.
  - **Save** sends `{...group.editable, ...the form}`: never a view-only field (the old `hgBody` rule, now the server's `editable`). It goes through `useFreshRetry()`. A `needsFresh` answer shows `<FreshNote>`, with the reason "switching host certificates off changes what people's machines trust." when `host_certs` went from on to off, otherwise none. A refusal stays in the sheet.
- **`deleteHostGroup(g)`** is a `confirm()` titled "Delete host group <id>?", with "It can't be deleted while grants or hosts use it.".
  - When `g.grant_ids` or `g.hosts` aren't empty, the body adds "Refused: <id> is used by <n> grant(s) (<ids>) and <n> host(s) (<ids>). Move or remove them first.". The approve button is then disabled and the cancel button reads Close.
  - Otherwise there's a red *Delete <id>*. A server `in_use` answer shows the same refusal in the dialog.
- **`<Grants>`:**
  - A `DataTable` with the columns Group (`<Mono>`), Host group (`<Mono>`), Accounts (in words), sudo, Certificate lifetime, Forwarding, a privileged badge (`warn` "privileged") with `why` under it, and actions *Edit…* and Delete. Each row is `data-ssh-grant="<id>"`.
  - The footer: "A grant gives the members of one group short-lived certificates for one host group. Privileged = full sudo, the root account or forwarding."
  - Below `md`, cards "family-ssh → web / own account · 8 h".
  - Empty: "No grants yet.".
- **`useGrantCheck(draft)`:** a debounced (300 ms) `POST /api/ssh/grants/check` keyed by a sequence number. An answer for an older draft is dropped (Review Focus 3). While a check is pending, or one failed, it returns `{pending: true}`, and Save stays off.
- **`<GrantSheet grant?>`** (`data-ssh-grant-form`):
  - **The fields:** Group, Host group (a select of id — label), Each member's own account, Shared accounts ("Comma separated. root makes the grant privileged."), "Rights": sudo (no sudo / full sudo), hours ("1–12, empty = the default <n> h"), Port forwarding and Agent forwarding.
  - **When the check says `privileged`:** the amber note "Privileged grant: <why>. Type the group's name again to confirm; a fresh sign-in follows.". When `confirm_required`, the field "Type <group> to confirm" (`data-ssh-confirm`) also shows, with "It doesn't match the group's name." under it until it matches exactly (trimmed).
  - **Preview** POSTs `/preview` and renders "Who could reach what with this grant" and `<AccessTable>` in `data-ssh-preview`. Any field change clears it.
  - **Save** is disabled until the check has resolved for the current draft, and (when `confirm_required`) the typed name matches. When `fresh_required`, the Save click is `useFreshThen()(p => send({...draft, confirm: typed, ...p}))`. Otherwise it goes through `useFreshRetry()`. A server 400 "type the group's name (…)" shows inline.
- **`deleteGrant(g)`** is a `confirm()` titled "Delete the grant <group> → <host group>?", with "Its certificates keep working until they expire (at most <n> h). To end them now, revoke them under Certificates." It has three buttons: Cancel (focused), *Delete and open Certificates* (deletes, then routes to `/access/?section=ssh&sub=certs`) and a red *Delete the grant*.

- [ ] **Step 1: Write the failing tests.**
  - `host-groups.test.tsx`, `rows, option words, built-in all and detail row` (`data-ssh-hg`).
  - `host-group-sheet.test.tsx`, `save sends only editable fields` (the `hgBody` half of `TestSSHTabPrivilegedCheck`): `{id:'web', label:'W', vpn_via:['netbird'], hosts:['web-1'], trust_command:'x', host_certs:false, grants:2, editable:{label:'W', vpn_via:['netbird'], no_host_certs:true}}` → the body has no `hosts`, `trust_command` or `grants`.
  - `host-group-sheet.test.tsx`, `fresh needed on save offers the note with its reason` (`data-ssh-hg-form`).
  - `host-groups.test.tsx`, `delete of a group in use is refused in the dialog` (the delete host group confirm line).
  - `grants.test.tsx`, `rows with privileged badge and why` (`data-ssh-grant`).
  - `grant-sheet.test.tsx`, `privileged from the server's check, not from local rules` (Review Focus 3; the `looksPrivileged` half of `TestSSHTabPrivilegedCheck` now lives in Task 2's Go test).
  - `grant-sheet.test.tsx`, `typed name gates Save; fresh in the click` (`data-ssh-confirm`, `fresh('grant')`).
  - `grant-sheet.test.tsx`, `a stale check never enables Save` (Review Focus 3).
  - `grant-sheet.test.tsx`, `preview shown and cleared on change` (`data-ssh-preview`).
  - `grants.test.tsx`, `delete with three buttons; Delete and open Certificates routes there` (the delete grant confirm line).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/ssh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the host-group and grant lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): SSH host groups and grants with the server's privileged check`.

### Task 9: Access preview and Certificates

**Files:**
- Create in `ui/apps/hub/components/ssh/`: `access-preview.tsx`, `certificates.tsx`, `revoke.tsx`, `unrevoke.tsx`, `sign-host-key-sheet.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<AccessPreview>`:**
  - A form: "Who can reach a" (Host group / Host / Person), Name (`<Input list>` suggesting host groups, hosts or usernames to match the kind), "Only as root (or with sudo)", and Show.
  - It reads and writes `?kind=`, `?name=` and `?root=1` with `replaceState`, so Who can reach's *Open in Access preview* lands filled in and shown.
  - Show GETs `/api/ssh/{kind}/{name}/access[?root=1]` and renders `<AccessTable>`. A refusal shows inline.
- **`<Certificates>`:**
  - **The person filter:** a Person field (`?user=`; empty means everyone) and Show. With a person set, *Revoke all of <u>'s certificates…* is offered.
  - **`incomplete`:** the `warn` note `data-ssh-incomplete`, "Revocation incomplete (key unknown): <short fps>. The Hub never saw that key, so hosts can't refuse it by fingerprint until its certificate expires."
  - **Issued:** "Unexpired certificates, newest first. Revoking a key makes hosts refuse it from their next sync."
    - The columns are a checkbox (`aria-label="Select <fp>"`), Issued, Person, Host group, Key (`shortFP`), Principals, Valid until, How ("pkce (own key)") and From.
    - `?host_groups=` filters the rows client-side, and shows as a removable chip.
    - **The selection bar** appears when a row is ticked: "<n> selected · Clear · Revoke <n> key(s)…". It sticks to the bottom below `md`. The selection dedupes fingerprints.
  - **Revoked keys:** "Hosts refuse these keys. An entry ends when the last certificate of the key would have expired." The columns are Key, Why, By, Added and Listed until ("never ends"), plus a `key unknown` badge and *Un-revoke…*.
  - Below `md`, both lists are cards, as drawn.
- **`revokeSelected(fps)`** is a `confirm()` titled "Revoke <n> key(s)?", with "Hosts refuse them from their next sync (within 5 min on managed hosts)." and a red *Revoke <n> key(s)*. It POSTs `{fingerprints}`. Success says "Revoked <n>." and clears the selection.
- **`revokeAll(u)`** is a `confirm()` titled "Revoke every certificate of <u>?", with "All <n> unexpired SSH certificates of <u> are revoked. Hosts refuse them from their next sync." and a red *Revoke all of <u>'s*. It POSTs `{user}`.
- **`unrevoke(r)`** is a `typedConfirm()` titled "Take <short fp> off the revoked list?", with "Hosts accept the key again from their next sync, for any certificate of it that hasn't expired.".
  - `expected` is the full fingerprint, with the note "Type the key's full fingerprint to confirm <full fp>", "It doesn't match yet." until it matches, and "A fresh sign-in follows. There's no AI tool for this.".
  - `onApprove` is `freshThen(p => POST /unrevoke {fingerprint, confirm: typed, ...p})`. It uses the `typedConfirm` hooks, so its input is `#cf-typed` on this page only while the dialog is open.
- **`<SignHostKeySheet>`** (the header action) is titled "Sign a host key", with "For an unmanaged host, so people's known_hosts trust it".
  - Its fields are Host group, Public key ("The host's /etc/ssh/ssh_host_ed25519_key.pub.") and Names, then the fresh note and *Sign the key*, which is `freshThen`.
  - The answer replaces the form with "Signed. Valid until <date>.", "Save it as `/etc/ssh/ssh_host_ed25519_key-cert.pub` and add to sshd_config:", `<Mono>HostCertificate /etc/ssh/ssh_host_ed25519_key-cert.pub</Mono>` with Copy, a read-only textarea holding the certificate with Copy, and Done.

- [ ] **Step 1: Write the failing tests.**
  - `access-preview.test.tsx`, `kind, name and root build the request; the URL carries them`.
  - `certificates.test.tsx`, `incomplete note` (`data-ssh-incomplete`).
  - `certificates.test.tsx`, `selection bar dedupes and revokes` (the revoke-keys confirm line).
  - `certificates.test.tsx`, `revoke all of a person's` (the revoke-all confirm line).
  - `certificates.test.tsx`, `host_groups filter chip`.
  - `unrevoke.test.tsx`, `typed full fingerprint, then the popup in the click` (`fresh('unrevoke')`). A short or wrong fingerprint keeps approve off.
  - `sign-host-key-sheet.test.tsx`, `fresh in the click; the certificate with Copy` (`fresh('host-key')`).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/ssh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the preview and certificate lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): SSH access preview and certificates with revoke and un-revoke dialogs`.

### Task 10: VPN devices and Sign-in history

**Files:**
- Create in `ui/apps/hub/components/access/`: `vpn-devices.tsx`, `signin-history.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<VPNDevices>`:**
  - A `DataTable` with the columns Person (a link to `personHref`), Device, Provider (`provider_label`), Address (`<Mono>`), Last seen, Expires ("never"), Status (a badge with the word `online` / `offline`), and actions.
  - The actions: a built-in device (`managed`) gets *Remove…* (`data-vpn-remove="<id>"`). A provider device gets its `manage` link ("Manage in NetBird →"), shown only when `ROUTE_PATHS.hub` has the route, otherwise "in <provider_label>" as text.
  - The intro reads "Every person's VPN devices on every provider." The footer reads "Built-in devices can be removed here. A provider app's devices are managed in that app."
  - Below `md`, cards "Laptop of anna · online".
  - Empty: "No VPN devices" / "People add devices on their VPN page (<people host>/vpn). Provider apps' devices show here too."
- **`removeDevice(d)`** is a `confirm()` titled "Remove <user>'s VPN device "<name>"?" (the old text's words), with "It can't connect any more. <user> can add a new device on their VPN page." and a red *Remove the device*. It sends `DELETE /api/vpn/devices/{id}`. A refusal shows under its row ("Couldn't remove it: <status> <message>. Nothing changed.", `role="alert"`). Success refetches the list.
- **`<SignInHistory>`** (`data-hist-out` on the results):
  - **The person field:** `<Input list>` over `useDirectoryUsernames()`, with the hint "Pick from the list or type a username.", plus Show (Enter submits).
  - **Show** lowercases and trims the name. A name that fails `USER_RE` shows "A username is 1 to 64 characters: a-z, 0-9, "." "_" or "-"." and sends nothing. A valid one replaces the URL with `/access/?section=signins&user=<u>`.
  - **The results:**
    - "Sign-in history of <u>, newest first." with *Open <u>'s page* (`personHref`);
    - the `unknown` note (`warn`), "Some of the history couldn't be read right now (<sources>): what's shown may be incomplete.";
    - a table of When, What and From, one row `data-hist-kind="<kind>"` per entry, with the kind's icon and badge (Task 4) and `whatText`. From is "<browser> · <ip>", or "—";
    - *Older* (`data-hist-older`) while `next` is set;
    - "Nothing yet." when empty.
  - **Before anyone is picked:** "Pick a person" / "There's no server-wide feed: the history is per person. The Live page has the last hour's sign-ins for everyone." with a link to `/live/`.
  - **A failed load:** "Couldn't load <u>'s history: <status> <message>." and *Try again*.

- [ ] **Step 1: Write the failing tests.**
  - `vpn-devices.test.tsx`, `lists every device as text; Remove only on built-in` (the list half of `TestAccessVPNRemoveConfirms`): `Laptop <b>` is literal; a person links to `https://people.example.org/people/?name=alice`; `data-vpn-remove` only on `d1`.
  - `vpn-devices.test.tsx`, `remove asks with the names and sends nothing on Cancel` (the confirm half of `TestAccessVPNRemoveConfirms`): the dialog names "Laptop <b>" and alice; Cancel → no request; approve → `DELETE /api/vpn/devices/d1`.
  - `vpn-devices.test.tsx`, `manage link only for a known route; refusal under the row`.
  - `signin-history.test.tsx`, `refused before any request; valid name loads; Older passes the cursor` (the rendering half of `TestAccessSignInHistoryNode`: "Signed in · security key", "Firefox <i>" literal, "Sign-in failed · password: bad", the incomplete note; `data-hist-out`, `data-hist-kind`, `data-hist-older`).
  - `signin-history.test.tsx`, `Show replaces the URL's user`.
  - `signin-history.test.tsx`, `empty states and Try again`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/access`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the VPN and history lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): VPN devices and sign-in history`.

### Task 11: The SSH settings form and the people SSH card

**Files:**
- Create: `ui/apps/hub/components/ssh/ssh-settings.tsx` and its test.
- Create: `ui/apps/people/components/ssh/ssh-card.tsx`, `ui/apps/people/lib/ssh.ts` and their tests.
- Modify: `ui/apps/people/app/signin/page.tsx` (it renders the placeholder, then `<MySSHCard />`. Plan 9 keeps it when it builds the page), `ui/parity-ticks.json`.

**Interfaces:**
- **`<SSHSettingsForm>`** (exported for Plan 7's `#ssh-settings-root`):
  - the switch "SSH access is on" (`data-ssh-enabled`);
  - "Default certificate lifetime", a select of 1–12 h;
  - Save through `useFreshRetry()`: the Hub asks for a fresh sign-in when switching on or raising the lifetime;
  - then a `<dl>` with User CA, Host CA (`<Mono>` fingerprints), and CLI sign-in client (`ready` / `not ready`);
  - then "User CA public keys (for TrustedUserCAKeys)" and "Host CA public keys (for @cert-authority)", each key in `<Mono>` with Copy.
  - Plan 7 owns the section frame, and this plan owns the form.
- **`useMySSH()` / `usePersonSSH(u)`** (`lib/ssh.ts`) read `GET /api/me/ssh` / `GET /api/directory/users/{u}/ssh`. Any refusal (403, 404 or 503), or `enabled: false`, gives `null`, and the card renders nothing, as `mount()` did.
- **`<SSHCard view self revokePath>`** (`data-ssh-card="<user>"`). It's titled "SSH access", with "Where you can sign in with SSH, through your groups." (self).
  - **Host groups:** a table of Host group (`<Mono>` id plus the label as text), Accounts (each `<Mono>`), sudo ("yes"), Hosts ("—") and Certificates until. Below `md`, it stacks. Empty: "No SSH access yet: an administrator grants it through a group." (self) or "No SSH access.".
  - **Certificates:** a table of Host group, Key (`shortFP`), Valid until and How.
  - **Revoke:** self gets *Revoke all my SSH certificates…* with "Do this when you lose a device.", and a person's card gets *Revoke all SSH certificates…*. Each is a `confirm()` with the old text: "Revoke all your SSH certificates? Do this when you lost a device. Sign in again with portcullis login to get new ones." or "Revoke every SSH certificate of <u>? Hosts refuse them from their next sync.". It shows "Revoked <n>." in a `role="status"`.
  - **Self only, with commands:** "Start", "Install the Portcullis CLI (download), then run:" — the download link only when `httpsURL(view.download)`, with `target="_blank" rel="noopener"` — and each command in `<Mono>` with Copy. A person's card never shows commands.
  - `<MySSHCard>` and `<PersonSSHCard user>` wrap it.

- [ ] **Step 1: Write the failing tests.**
  - `ssh-settings.test.tsx`, `switch, lifetime and fresh retry on save` (`data-ssh-enabled`).
  - `ssh-card.test.tsx`, `card lists as text with commands and https download` (`TestMySSHCard`, case for case): "Web <b>" literal, `<code>alice</code>`, "SHA256:abc" (short form, full in `title`), the commands, `href="https://github.com/porelli/portcullis-hub/releases"`.
  - `ssh-card.test.tsx`, `a non-https download has no link` (`javascript:alert(1)` → no `href` anywhere; Review Focus 4).
  - `ssh-card.test.tsx`, `a person's card has no commands and says Revoke all SSH certificates`.
  - `ssh-card.test.tsx`, `a refusal renders nothing`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/ssh/ssh-settings.test.tsx apps/people/components/ssh`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `data-ssh-enabled` and `TestMySSHCard`. `data-ssh-card` stays Plan 9's line, ticked when Plan 9 mounts the card on People → person.
- [ ] **Step 6: Commit** `feat(ui): SSH settings form and the people SSH card`.

### Task 12: Safety checks: no markup, no secrets in the Access code, each script once

**Files:**
- Create: `ui/apps/hub/test/access-safety.test.ts`.
- Modify: `ui/scripts/csp-manifest.mjs` and `csp-manifest.test.mjs` (the script-once check), `ui/parity-ticks.json`.

**Interfaces:**
- **`access-safety.test.ts`** replaces `TestAccessJSSafe`. It reads the source of `components/access/**`, `components/ssh/**` and `lib/access/**` and asserts:
  - none uses `localStorage`, `sessionStorage`, `console.log`, `eval(`, `innerHTML` or `dangerouslySetInnerHTML`;
  - `components/access/vpn-devices.tsx` and `signin-history.tsx` don't name `private`, `public_key` or `config`, as the old test asked of `access.js` (the SSH sheets need `public_key`);
  - `ssh-section.tsx` links to `/settings/?section=ssh`;
  - the history code checks `USER_RE` before its query runs.
- **The script-once check** replaces `TestPagesLoadEachScriptOnce`. While building the manifest, `csp-manifest.mjs` fails the build when any HTML file of either export has the same `<script src>` twice, or two identical inline scripts.

- [ ] **Step 1: Write the failing tests.**
  - `access-safety.test.ts`, `no markup or storage in the Access code`, `no key material names in VPN and history`, `settings link and username check`.
  - `csp-manifest.test.mjs`, `a page loading a script twice fails the build`: a fixture HTML with two `<script src="/_next/static/x.js">` → a thrown error naming the file.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/access-safety.test.ts && node --test scripts/csp-manifest.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command and `make ui`. Expected: PASS, and the real exports pass the check.
- [ ] **Step 5: Tick** `TestAccessJSSafe` and `TestPagesLoadEachScriptOnce`.
- [ ] **Step 6: Commit** `test(ui): Access safety scan and the one-script-per-page build check`.

### Task 13: Playwright suite for Access, and the parity check

**Files:**
- Create: `ui/e2e/access.spec.ts`, `ui/e2e/access-fixtures.ts`.
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/hub/`, with the mockup's data:
  - `_api_ssh_settings.json`, `_api_ssh_hosts.json` (six hosts, one with a 64-character id), `_api_ssh_hostgroups.json`, `_api_ssh_grants.json`, `_api_ssh_certificates.json`;
  - `_api_vpn_devices.json`;
  - `_api_directory_users_anna_signin_history.json`.
- Create, under the people fixtures: `_api_me_ssh.json`.
- Modify: `ui/parity-ticks.json`.

**Interfaces:** `routeAccess(page, scenario: 'on' | 'off' | 'empty' | 'fresh-needed' | 'hosts-503' | 'popup-blocked' | 'impersonating')` follows Plan 2's pattern. The fresh-auth popup is the Plan 1 fixture's fake authorize page, which posts the callback message back. Each test loops over the two themes.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `access page`: `/access/` opens on SSH → Hosts with six rows (or cards), the pills' counts and the problems note; axe passes; no horizontal scroll; no console or CSP errors.
  - `old hashes land`:
    - `#access` → `/access/?section=ssh`;
    - `#access/ssh/grants` → the Grants pill;
    - `#access/vpn` → VPN devices;
    - `#access/signins?user=anna` → anna's history.
  - `add a host`: *Add a host…* → fill → *Add host* → the popup opens → the code dialog. An outside click keeps it open; Done closes it, and the code is gone from the page.
  - `privileged grant`: *Edit…* on web-admins → full sudo shows the typed field; a wrong name keeps Save off; the right name → Save → the popup → saved.
  - `fresh on demand`: a host-group Save answered `fresh_auth_required` → the `data-ssh-fresh` note → *Confirm with a fresh sign-in* → saved.
  - `certificates`: tick two rows → the selection bar (sticky at 390 px) → *Revoke 2 keys…* → done. *Un-revoke…* needs the full fingerprint.
  - `vpn and history`: Remove a built-in device; *Manage in NetBird →* routes to the instance's VPN tab; history for `Alice!` sends nothing; anna's history loads and *Older* appends.
  - `ssh off`: the pills are disabled, and *Open Settings → SSH* routes to `/settings/?section=ssh`.
  - `long ids on the phone` (Review Focus 5): `scrollWidth <= clientWidth` on Hosts, the selection bar and the Un-revoke dialog.
  - `impersonating` (Review Focus 6): every write is disabled with the reason; *Who can reach…*, Preview, Show and *Older* still work.
  - `people card` (people project): `/signin/` shows the card with the commands and Copy.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test access.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with `| Access (Plan 6) | 49 / 49 |`. Then run `grep -c '^- \[ \] Access (Plan 6)' docs/superpowers/ui-parity.md`. Expected: `0`.
- [ ] **Step 6: Commit** `test(ui): Access Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (all 49 "Access (Plan 6)" lines)

Keys are `Access (Plan 6) | <item>`. Paths are under `ui/apps/hub/components/` unless they say otherwise. "e2e" means `ui/e2e/access.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestAccessJSSafe` | 12 | `ui/apps/hub/test/access-safety.test.ts::no markup or storage in the Access code` |
| test `TestAccessVPNRemoveConfirms`; hook `data-vpn-remove`; confirm `'Remove ' + d.user + '’s VPN device “' + d.name + '”? …'` | 10 | `access/vpn-devices.test.tsx::remove asks with the names and sends nothing on Cancel` |
| test `TestAccessSignInHistoryNode`; hooks `data-hist-kind`, `data-hist-older`, `data-hist-out` | 4, 10 | `access/signin-history.test.tsx::refused before any request; valid name loads; Older passes the cursor` |
| test `TestMySSHCard` | 11 | `ui/apps/people/components/ssh/ssh-card.test.tsx::card lists as text with commands and https download` |
| test `TestSSHTabPrivilegedCheck` | 2, 8 | `internal/hub/ssh_grants_test.go::TestCheckGrantMatchesSave` and `ssh/host-group-sheet.test.tsx::save sends only editable fields` |
| test `TestPagesLoadEachScriptOnce` | 12 | `ui/scripts/csp-manifest.test.mjs::a page loading a script twice fails the build` |
| hooks `data-access-body`, `data-access-section`; ids `#tab-access`, `#access-root` | 6 | `access/access-page.test.tsx::three tabs, ssh first; picking one replaces the URL` |
| routes `/^access(?:\/ssh(?:\/([a-z]+))?)?$/`, `/^access\/vpn$/`, `/^access\/signins(?:\?user=…)?$/` | 13 | e2e `old hashes land` |
| fresh-auth `PortcullisFreshAuth.start` (ssh.js:113); fresh-auth `fresh(what, …)` | 5 | `ui/apps/hub/test/fresh.test.ts::on demand: sent without a proof first; fresh_auth_required offers retry` |
| hook `data-ssh-fresh` | 5 | `ssh/fresh-note.test.tsx::note, button and inline failure` |
| hooks `data-ssh-code`, `data-ssh-code-box` | 5 | `ssh/code-dialog.test.tsx::shown once and dropped` |
| fresh-auth `fresh('code')` | 7 | `ssh/host-menu.test.tsx::new code: fresh in onSelect, then the dialog` |
| confirm `'Remove ' + hst.id + '? A managed host removes …'`; fresh-auth `fresh('remove-host')` | 7 | `ssh/remove-host.test.tsx::dialog with Cancel focused; approve starts the popup; sends DELETE with the proof` |
| hooks `data-ssh-trust`, `data-ssh-host` | 7 | `ssh/hosts.test.tsx::unmanaged trust command with Copy`, `ssh/hosts.test.tsx::rows, words and detail rows` |
| hook `data-ssh-new-host`; fresh-auth `fresh('host')` | 7 | `ssh/add-host-sheet.test.tsx::add host opens the popup in the click, then shows the code` |
| hook `data-ssh-access` | 7 | `ssh/who-can-reach.test.tsx::sheet with the table and Open in Access preview` |
| hooks `data-ssh-hg-form`, `data-ssh-hg` | 8 | `ssh/host-group-sheet.test.tsx::fresh needed on save offers the note with its reason`, `ssh/host-groups.test.tsx::rows, option words, built-in all and detail row` |
| confirm `'Delete host group ' + g.id + '? Refused while grants or hosts use it.'` | 8 | `ssh/host-groups.test.tsx::delete of a group in use is refused in the dialog` |
| hooks `data-ssh-grant-form`, `data-ssh-grant` | 8 | `ssh/grants.test.tsx::rows with privileged badge and why` |
| confirm `'Delete this grant? …'` | 8 | `ssh/grants.test.tsx::delete with three buttons; Delete and open Certificates routes there` |
| hook `data-ssh-confirm`; fresh-auth `fresh('grant')` | 8 | `ssh/grant-sheet.test.tsx::typed name gates Save; fresh in the click` |
| hook `data-ssh-preview` | 8 | `ssh/grant-sheet.test.tsx::preview shown and cleared on change` |
| confirm `'Revoke every unexpired SSH certificate of ' + u + '?'` | 9 | `ssh/certificates.test.tsx::revoke all of a person's` |
| hook `data-ssh-incomplete` | 9 | `ssh/certificates.test.tsx::incomplete note` |
| confirm `'Revoke ' + fps.length + ' key(s)? …'` | 9 | `ssh/certificates.test.tsx::selection bar dedupes and revokes` |
| fresh-auth `fresh('unrevoke')` | 9 | `ssh/unrevoke.test.tsx::typed full fingerprint, then the popup in the click` |
| fresh-auth `fresh('host-key')` | 9 | `ssh/sign-host-key-sheet.test.tsx::fresh in the click; the certificate with Copy` |
| hook `data-ssh-enabled` | 11 | `ssh/ssh-settings.test.tsx::switch, lifetime and fresh retry on save` |
| hooks `data-ssh-section`, `data-ssh-settings-link`, `data-ssh-body` | 6 | `access/ssh-section.test.tsx::pills with counts and the settings link` |

## Done when

- Tasks 1–13 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with "Access (Plan 6)" at 49 / 49.
- `TestOpenAPISchemaTodoCount` logs fewer `todo` operations, and the PR says how many.
- With `HUB_DEV=1 HUB_UI=next`, `/access/` works end to end on the fixture Hub, in three engines, two viewports and both themes. The people app's `/signin/` shows the SSH card.

## Not in this plan

- The delegates' SSH tab on people.<domain> (`renderDelegate`, `/ssh/`), People → person's SSH card mount (`data-ssh-card`, `data-pp-ssh`, `data-gp-ssh`): Plan 9.
- The Settings → SSH section frame (`#settings-ssh`, `#ssh-settings-root`): Plan 7, which mounts Task 11's form.
- Notes §3.9 (an Access count in the sidebar from nav counts): not drawn. It is parked.
