# Next.js UI — Plan 9b: A person's page (details, groups, apps, Sign-in card, sign in as, mail, VPN and SSH, history, delete) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/people/?name=<u>` (9.0's `PEOPLE_ROUTE.person` entry, plus `?action=password|invite`): one long page with section cards and jump links. It has:
- the header and the details, with Edit details (a sheet) and the email line (Verify email with the code, or Mark verified);
- Groups with Add to group…, Apps and Values;
- the Sign-in card: method rows, certificates, Issue for a YubiKey (CSR sheet, PEM), the setup link, Remove all passkeys / authenticator apps, Require passkey, Clear pending, Reset password with the password hint, and the sign-in history;
- Sign in as… (the reason, a fresh YubiKey sign-in, the running line, Stop, Start again);
- Mail (passwords, aliases for admins, the voided and unconfirmed rows);
- VPN devices and SSH (Plan 6's card);
- History;
- Delete (typed).

What each viewer sees follows the mockup's comparison:
- **bob** (no rights) sees details and groups. On his own page, a card links to `/signin/`.
- **dana** (a delegate) sees what her permissions allow, and a lock with the reason on administrators.
- **alice** (an admin) sees everything.

On the Go side:
- every person carries server-computed `can` flags, Edit and Delete included;
- history entries carry structured fields;
- `applied: false` carries a reason code;
- the sign-in-as refusals are codes;
- `values.from` becomes a list of groups;
- mail passwords carry a `state` enum.

Also build the sign-in pieces 9e reuses. Tick this sub-plan's 105 lines.

**Starts after 9.0.** **9c and 9e start after this sub-plan:** 9c uses `<DirHistory>`, `historyWords` and `appliedNote`, and 9e uses the sign-in components in `ui/apps/people/components/signin/`. It ships as one Hub PR, with its contract docs PR merged first.

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useSession`, `useCanWrite`, `READ_ONLY_REASON`, `Button write`, `Sheet`, `Dialog`, `DataTable` (`renderCard`), `Input`, `Mono`, `Badge`, `EmptyState`, `toast`, `freshAuth` / `FreshAuthError` / `cancelFreshAuth`, `useLegacyRedirect`.
- **Plan 2:** `confirm` / `typedConfirm` (`onApprove` run inside the click, `body: ReactNode`, `cancelLabel`, `confirmLabel`, `danger`), `parity-ticks.json`.
- **Plan 3:** 3a's `ui/parity-moves.json`; 3b's `useLeaveGuard`; 3c's `ApiError.field` / `code` and the `FieldError` JSON answers.
- **Plan 4:** `useHubTime` (`dateTime`, `ago`).
- **Plan 6:** `X-Portcullis-Error-Kind`, `hub.KindOf`; `<PersonSSHCard user>` / `usePersonSSH(u)` (`ui/apps/people/components/ssh/`, `lib/ssh.ts`); the `manage` link on VPN devices.
- **Plan 7.0:** `setErrorHeaders`, `X-Portcullis-Error-By`, `ApiError.by`.
- **Plan 9.0** (`ui/packages/ui/src/people/`):
  - `useRoles` / `has`;
  - `personHref` / `groupHref` / `hubHref` / `hubLinkProps` / `peopleRefHref`;
  - `useDirectory()` / `DIRECTORY_KEY` / `invalidateDirectory(qc)`, the one `GET /api/directory` read;
  - `useDay()` and `utcHHMM(iso)`;
  - `putShownOnce` / `takeShownOnce(user)`, which hands this page 9a's Create setup link;
  - `PEOPLE_ROUTE`;
  - `<ShownOnceSecret>`, `<PickInput>`, `pickMatches`, `usePeopleFresh`;
  - `data-act="dialog-close"` / `#pd-dialog-title` on every dialog;
  - `routePeople` and `ui/e2e/people-fixtures.ts`;
  - the series' Global Constraints.

**Architecture:**
- **Go:**
  - `directory.UserView` gains `can` (`PersonCan`), computed with the same `authorize` the mutations use, on a dry run against the snapshot the overview was read from. `hub.HelpCan` gains the flags the other cards need.
  - `settled` gains `why_code`.
  - `PersonSignIn` gains `impersonate_refusal_code`, and the start's refusals carry the same codes in a new `X-Portcullis-Error-Code` header, written by 7.0's `setErrorHeaders`.
  - `GET /api/directory/audit` entries gain flat fields (`kind`, `subject`, `group`, `until`, `reason`, …), parsed by the Hub on read from `action` / `target` / `detail`. The log file isn't migrated.
  - `PersonValue` gains `from_groups` and `from_note`.
  - `MailPasswordView` gains `state`.
  - Every change is additive. `from`, `why`, `impersonate_refusal`, `status`, `voided_reason` and `detail` stay for the old UI, MCP and the CLI.
- **UI:**
  - pure models live in `ui/apps/people/lib/person/` (`viewer.ts`, `history.ts`, `impersonation.ts`, `values.ts`, `email.ts`), `ui/apps/people/lib/applied.ts`, `ui/apps/people/lib/mail-passwords.ts` and `ui/apps/people/lib/signin/methods.ts`;
  - the person page lives in `ui/apps/people/components/person/`;
  - the sign-in pieces both pages use live in `ui/apps/people/components/signin/`;
  - `<DirHistory>` lives in `ui/apps/people/components/history/`, and `<JumpLinks>` in `ui/apps/people/components/jump-links.tsx`.
- **No polling.** Each card reads once on open and after each of its writes. History has *Refresh*.
- **Listeners.** Every route this page reads is already on the people listener: `registerDirectory` registers `registerSignInHelp`, `registerImpersonation` and `registerPersonMail` on both listeners (`server.go` `peopleMux` → `registerDirectory`; `mail.go:60`). This plan widens no listener.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Icons are lucide (`Pencil`, `Plus`, `KeyRound`, `Mail`, `Wifi`, `History`, `Trash2`, `Eye`, `Ban`, `Usb`, `Download`, `Copy`, `BadgeCheck`, `Lock`, `RefreshCw`, `ExternalLink`, `AppWindow`, `SlidersHorizontal`, `UsersRound`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22, with every API change in their notes):
  - `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 3, 4, 5, 11; ambiguities 4, 7, 10, 11; API asks 1–5 and 8) and `person.html` (workspace root);
  - the generator `../gen/person.py` names the parts: `phead`, `details`, `groups_card`, `apps_card`, `signin_card`, `imp_row`, `mail_card`, `access_card`, `audit_card`, `danger_card`, `delegate_page`, `delegate_on_admin`, `self_page`, `other_page`, `core_admin_page`, and every dialog (`edit_sheet`, `add_group_dlg`, `setup_link_dlg`, `reset_pk_dlg`, `reset_auth_dlg`, `password_sheet`, `delete_dlg`, `markv_dlg`, `imp_dlg`, `imp_stop_dlg`, `revoke_dlg`, `issue_sheet`, `mailrev_dlg`, `vpnrm_dlg`);
  - `../gen/msi.py` holds the method rows (`methods`, `person_acts`, `PW_HINT`, `PW_HINT_OFF`, `apps_need`, `history`).

  Their words are the copy.
- **The old UI:**
  - `web/directory.js`: 540–560 (`canEdit`, `canRemove`), 864–1260 (details, email, the person page, add to group, mail, apps and values), 1439–1518 (`userAction`), 2430–2600 (extras and history words), 3238–3330 (the `onClick` confirms);
  - `web/mysignin.js` in person mode: `methodRow` 271–345, `methodsHtml`, `certList`, `historyHtml`, `loadVPN` 818–856, `loadHistory` 858–890, certificates and the CSR 1120–1190, signing in as 1196–1335;
  - `web/myssh.js` (the person card);
  - tests `webui_mysignin_test.go`, `webui_impersonation_test.go` 453–760, `webui_picker_test.go` 160–250, `webui_totp_test.go` 367–390, `webui_signin_test.go` 279–330.
- **Go:**
  - `internal/httpapi/directory.go` (`registerDirectory`, `handleAudit`, `settled` / `settledFor`), `people.go`, `signin_help.go`, `impersonation.go`, `mail.go` (`registerPersonMail`), `vpn_people.go`, `ssh_people.go`;
  - `internal/directory/service.go` (`UserView`), `authz.go` (`authorize`, `CheckHelp`), `evaluate.go` (`Settle`), `audit.go`;
  - `internal/hub/signin_help.go` (`HelpCan`, `PersonSignIn`), `impersonation.go` (`errImp*`), `people_reads.go` (`PersonValue`), `mail_admin.go` (`PersonMailView`), `mail_creds.go` (`MailPasswordView`, `MailPasswords`).
- **Contract:** §9.5 (audit), §9.6 (fields, permissions), §9.7 (a person's page, sign-in help, "Signing in as someone else", settle's `applied` / `why`), §9.8 (email verification), §19.9 (mail passwords).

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
- **Sections by `can`, not by guesses.** A card the viewer can't use is left out. A single control they can't use stays visible, disabled, with its reason under it (a `.locked9` line, `aria-describedby`): "Only an admin can change alice: delegates never act on administrators or members of a permission group." The client's old `canEdit` / `canRemove` / `signInTab` / `personKeyActions` logic isn't ported: the page reads `user.can` and `signin.can`.
- **The impersonation start record** (`{user, id}`, the old `portcullis-imp-start`) is the one value kept in `sessionStorage`. It holds no secret: the id isn't a bearer (D38). It is removed on Stop, on Start again, and when the person has no running impersonation with that id. The start URL (`next`) is never stored, logged or put in history: it is passed straight to `location.assign`.
- **A password typed into Reset password** lives only in the sheet's state. Cancel, a save, closing the sheet and `pagehide` empty it, and it goes only into the POST body.
- **9a's handed-over setup link.** On mount the page calls `takeShownOnce(name)` once and shows the box in `<ShownOnceSecret>` at the top, with its `notes` (for example the "saved, not applied yet" note) as text under it. `take` deletes it, so a reload or Back shows nothing.

## Review Focus

1. **A delegate on someone she may not manage.** dana opens an administrator's page (`alice`), a permission-group member, herself and the bootstrap admin. No write control is enabled. Each card that has one locked control shows its reason in words, and there is no Sign-in card. A forged `can: {edit: true}` in a fixture still draws Edit, and the PUT the fixture answers with 403 shows "not allowed: …" inline in the sheet. Nothing grants more than the server answers. Pinned in Tasks 4 and 5.
2. **The person's name changes while a card is loading.** Going from `?name=bob` to `?name=carol` (Back, or a link in History) while bob's apps, mail and sign-in reads are in flight never draws bob's data on carol's page (query keys carry the name; `TestOnHashPersonJS`). A name that isn't in the directory shows "No such person: <name>." with a link back to People, and no other read is sent. Pinned in Task 4.
3. **The setup link and the generated password are shown once.** After *Create link* or *Reset password*, or with a box from 9a's `takeShownOnce`, the secret appears in `<ShownOnceSecret>` at the top of the page. It isn't in the URL, the TanStack cache (`gcTime: 0`), `sessionStorage` or `localStorage`. Done, Esc, navigating to another person, and `pagehide` drop it, and no node holds it afterwards. `?action=password` and `?action=invite` open the sheet or dialog once, and the URL is then replaced without `action`. Pinned in Task 6.
4. **Sign in as, end to end.** The reason must be 3–200 characters on one line, or Continue stays disabled with the words under it. Continue opens the YubiKey window inside its click. A popup that is cancelled shows nothing. A start refused with code `target_admin` or `no_yubikey` shows its words inline in the dialog. Coming back while this tab's start is still listed as running shows "That start link was already used or didn't work, so you weren't signed in as bob." with *Start again*. Every time reads UTC whatever `TZ` is (`TestImpersonationTimesUTC`). Pinned in Task 7.
5. **History entries the client doesn't know.** An entry with an unknown `kind`, or none at all (written before this change), shows `action` + `target` as text, with the raw line in an `sr-only` span and the `title`. It never throws and never shows "undefined". `group.convert_preview` entries are hidden. A `reason` of `“</li><script>` is text. Pinned in Task 3.

---

### Task 1: `can` flags on every person (Go)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §9.7 (`can` on a directory user and the new `HelpCan` flags; `why_code`; `impersonate_refusal_code` and `X-Portcullis-Error-Code`), §9.5 (an audit entry's parsed fields), §9.6 (`from_groups`, `from_note`), §19.9 (`state`), and §5.1 "Errors" (the code header), in the docs repo and the Hub copy.
- Create: `internal/directory/can.go`.
- Modify: `internal/directory/service.go` (`UserView.Can`, filled in the overview), `internal/hub/signin_help.go` (`HelpCan` gains `RequirePasskey`, `ClearActions`, `MailAliases`, `MailRevoke`, `VPNRemove`, `SSHRevoke`), `api/openapi.yaml` (`DirectoryUser.can`, `HelpCan`), `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Test: `internal/directory/can_test.go`, `internal/hub/signin_help_test.go`.

**Interfaces:**
- Produces:

```go
// PersonCan: what the caller may do to this person (contract §9.7). A hint for the
// UI; each mutation still runs authorize on a fresh snapshot.
type PersonCan struct {
	Edit         bool `json:"edit"`          // PUT /users/{u} and /details (edit_details)
	MarkVerified bool `json:"mark_verified"` // Edit && email set && !verified && !self
	Delete       bool `json:"delete"`        // DELETE /users/{u} (remove)
	AddToGroup   bool `json:"add_to_group"`  // admins, not a protected account
	Invite       bool `json:"invite"`        // a setup link (admin; or invite holder on their own invitee)
	SignIn       bool `json:"sign_in"`       // GET /users/{u}/signin answers (admin or sign_in_help on u)
	Apps         bool `json:"apps"`          // GET /users/{u}/apps (admins)
	History      bool `json:"history"`       // GET /api/directory/audit?user= (admins)
}
// can computes it for c with authorize(c, perm, u.Username, sn, cfg) == nil per flag;
// on a protected account every flag but sign_in is false.
func (s *Service) can(c *Caller, u UserView, sn *snapshot, cfg *Config) PersonCan
// UserView gains: Can PersonCan `json:"can"`
```

- `HelpCan`'s new flags are computed with the rules the routes use: `RequirePasskey` and `ClearActions` for admins on a non-protected person; `MailAliases` for admins; `MailRevoke` with `mailHelpAllowed`; `VPNRemove` with the person VPN route's check; `SSHRevoke` with `handlePersonSSHRevokeAll`'s check.

- [ ] **Step 1: Write the failing tests.**
  - `TestPersonCanMatchesAuthorize` (`can_test.go`) is table-driven, over callers (alice admin, dana with edit_details, invite, remove and sign_in_help, bob none) × targets (bob, carol created by dana, alice admin, a `helpers` member, dana herself, `admin` core-admin, the service user). Each flag equals whether the matching mutation succeeds on the same fake directory: the test runs the mutation and compares.
    - Spot cases: dana on carol → `{edit, delete, invite, sign_in}` true and `mark_verified` false (verified); `apps`, `history` and `add_to_group` false; dana on alice → every flag false; bob on bob → all false; alice on `admin` → all false but `sign_in`.
  - `TestHelpCanNewFlags` (`signin_help_test.go`): alice on bob → all six true; dana with sign_in_help → `mail_revoke`, `vpn_remove` and `ssh_revoke` true, the rest false.
  - `TestOpenAPIDirectoryUserCan`: `checkSchema` for `DirectoryUser` and `HelpCan`.
- [ ] **Step 2:** Run `go test ./internal/directory/ -run PersonCanMatchesAuthorize ./internal/hub/ -run HelpCanNewFlags ./internal/httpapi/ -run OpenAPIDirectoryUserCan`. Expected: FAIL.
- [ ] **Step 3: Implement.** Compute from the snapshot `handleDirectory` already holds: no extra LLDAP or Keycloak call per row. Run `cd ui && npm run gen:api` and export `PersonCan`, `HelpCan`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm run typecheck`. Expected: PASS (the old UI's `webui_*` tests unchanged).
- [ ] **Step 5: Commit** `feat(api): server-computed can flags on every person and on the sign-in view`.

### Task 2: Reason codes for `applied: false` and the sign-in-as refusals; `values.from` as a list; mail password `state` (Go)

**Files:**
- Modify:
  - `internal/directory/evaluate.go` (`Settle` returns a code too), `internal/httpapi/directory.go` (`settled.WhyCode`, `settledFor`);
  - `internal/hub/hub.go` (`CodedError`, `CodeOf`), `internal/hub/impersonation.go` (each `errImp*` and the refusal helpers carry a code), `internal/hub/signin_help.go` (`PersonSignIn.ImpersonateRefusalCode`);
  - `internal/httpapi/errheaders.go` (7.0's `setErrorHeaders` also writes `X-Portcullis-Error-Code`);
  - `internal/hub/people_reads.go` (`PersonValue.FromGroups`, `FromNote`, `SetBy`);
  - `internal/hub/mail_creds.go` (`MailPasswordView.State`, set where `status` / `voided_reason` are set today);
  - `api/openapi.yaml`, `ui/packages/api/src/{schema.d.ts,client.ts}` (`unwrap` reads the code header into `ApiError.code` when the body has none).
- Test: `internal/directory/evaluate_test.go`, `internal/hub/impersonation_test.go`, `internal/httpapi/errheaders_test.go`, `internal/hub/people_reads_test.go`, `internal/hub/mail_creds_test.go`, `ui/packages/api/src/client.test.ts`.

**Interfaces:**
- Produces:

```go
// Settle(ctx, groups...) (applied bool, why, code string). code, when why != "":
//   timed_out | request_gone | no_store | ldap_down | refused | eval_error | group_problems
// settled gains: WhyCode string `json:"why_code,omitempty"`
// A non-admin caller gets why = whyNotAdmin and why_code = "pending_sync" (never the evaluator's own).

// hub: a refusal with a machine code; Error() is Msg (today's text, unchanged).
type CodedError struct{ Code, Msg string }
func CodeOf(err error) string // errors.As; "" when none
// Impersonation codes (start and PersonSignIn.ImpersonateRefusalCode):
//   switched_off | admins_only | self | protected | target_admin | disabled | reason |
//   no_yubikey (errImpNoTouch) | no_session (errImpNoSID) | unavailable (errImpKCNA) |
//   caller_running | target_running | unfinished
// PersonSignIn gains: ImpersonateRefusalCode string `json:"impersonate_refusal_code"`
// setErrorHeaders also writes X-Portcullis-Error-Code: CodeOf(err) when it matches ^[a-z_]{1,32}$.

// PersonValue gains:
//   FromGroups []string `json:"from_groups"` // [] when none; the winning group(s), in order
//   FromNote   string   `json:"from_note,omitempty"` // default | fail_closed | own_entry | set_by | everyone
//   SetBy      string   `json:"set_by,omitempty"`    // with from_note set_by

// MailPasswordView gains:
//   State string `json:"state"` // active | unconfirmed | reset_by_restore | provider_changed
// status ("active|voided|unconfirmed") and voided_reason stay as they are for the old UI.
```

- **The client.** `ApiError.code` is filled from `X-Portcullis-Error-Code` on text answers, through the same pattern check.

- [ ] **Step 1: Write the failing tests.**
  - `TestSettleCodes` (`evaluate_test.go`), one case per path: the timer → `timed_out`, a cancelled context → `request_gone`, no store → `no_store`, LLDAP 503 → `ldap_down`, a 4xx → `refused`, another error → `eval_error`, an applied run with group errors → `(true, …, "group_problems")`. `why` is unchanged byte for byte in each case.
  - `TestSettledForNonAdmin` (`directory_test.go`): a delegate's create into groups with LLDAP down → `{applied: false, why: whyNotAdmin, why_code: "pending_sync"}`.
  - `TestImpersonationRefusalCodes` (`impersonation_test.go`): each rule's refusal keeps its text and `CodeOf` gives its code (alice on gina admin → `target_admin`; switched off → `switched_off`; no security key or YubiKey method on → `no_yubikey`). The person view's `impersonate_refusal_code` matches `impersonate_refusal`.
  - `TestErrorHeaders` (7.0's) gains: a `CodedError` refusal → `X-Portcullis-Error-Code: target_admin`; a code `a b` is dropped.
  - `TestPersonValueFrom` (`people_reads_test.go`): a combined value from `kids` and the default → `from_groups: ["kids"]`, `from_note: "everyone"`, and `from` unchanged ("kids, everyone with access"); an own entry → `[]`, `own_entry`; set by alice → `set_by`, `set_by: "alice"`; fail-closed → `fail_closed`.
  - `TestMailPasswordState` (`mail_creds_test.go`): active → `active`; voided by a restore → `reset_by_restore`; voided by a provider change → `provider_changed`; the server unreadable → `unconfirmed`. `status` and `voided_reason` are byte for byte as before.
  - `client.test.ts`, `code from the header on text answers`.
- [ ] **Step 2:** Run `go test ./internal/directory/ -run SettleCodes ./internal/httpapi/ -run 'SettledForNonAdmin|ErrorHeaders' ./internal/hub/ -run 'ImpersonationRefusalCodes|PersonValueFrom|MailPasswordState'` and `cd ui && npx vitest run packages/api`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep every text byte for byte. The MCP tool tests and the old UI's tests stay green unchanged. Run `npm run gen:api`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm test -w packages/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): reason codes for applied:false and sign-in-as refusals; values.from as a list; mail password state`.

### Task 3: Structured history entries and `<DirHistory>` (Go + UI)

**Files:**
- Create: `internal/directory/history.go` (`ParseHistory`), `internal/directory/history_test.go`.
- Modify: `internal/httpapi/directory.go` (`handleAudit` answers `[]HistoryEntry`), `api/openapi.yaml` (`HistoryEntry`), `ui/packages/api/src/{schema.d.ts,client.ts}` (the `HistoryEntry` alias).
- Create: `ui/apps/people/lib/person/history.ts`, `ui/apps/people/components/history/dir-history.tsx`, with tests `ui/apps/people/test/person-history.test.ts` and `components/history/dir-history.test.tsx`.

**Interfaces:**
- Produces (the old fields stay, the parsed ones are flat beside them):

```go
// HistoryEntry is an audit entry plus what the Hub reads from its action/target/detail
// (the client's old regexes, once, on the server).
type HistoryEntry struct {
	AuditEntry                 // time, actor, action, target, detail, result, error, via, client
	Kind    string `json:"kind,omitempty"`    // the action, when parsed; "" otherwise
	Subject string `json:"subject,omitempty"` // the person the entry is about
	Group   string `json:"group,omitempty"`
	Until   string `json:"until,omitempty"`   // RFC 3339 date, "" for never
	Reason  string `json:"reason,omitempty"`
	Include *bool  `json:"include,omitempty"` // group.exception add: added (true) or kept out (false)
	Joined  *bool  `json:"joined,omitempty"`  // group.sync: + or -
	Cause   string `json:"cause,omitempty"`   // group.sync: rule | exception | exception_expired | membership_expired | reverted
	Rule    string `json:"rule,omitempty"`    // group.rule: the rule text
	Op      string `json:"op,omitempty"`      // group.rule: set | manual | convert; group.exception: add | remove; group.allow_any_field: on | off
}
func ParseHistory(e AuditEntry) HistoryEntry
```

- **`history.ts`** (`type HistoryEntry` from `@portcullis/api`):
  - `historyWords(e, scope: {group: string} | {user: string}): string` gives the old `historyWords` / `syncWords` / `personHistoryWords` / `USER_WORDS` text, built from the parsed fields only. With `{user}`, a group entry gets its group first ("kids: set the end of bob to 6 Jan 2027"). An unknown or empty `kind` gives `action + ' ' + target`.
  - `actorWords(e)`: "the rules" for `portcullis-hub (rules)`, plus " via AI (<client>)".
  - `resultTag(e)`: `undefined` for `ok`; `{word: 'refused', tone: 'warn'}`; `{word: 'error', tone: 'danger'}`.
  - `visible(entries)` drops `group.convert_preview`.
- **`<DirHistory scope: {user} | {group}, headingId, title, sub>`** reads `GET /api/directory/audit?user=|group=` (key `['dir-history', kind, name]`). It renders the mockup's `audit_card`: `<ol class="hist">` of time (`useHubTime().dateTime`), words, result tag and actor, with the raw entry in `title` and in an `sr-only` span. The header button is *Refresh* (`data-act="gp-hist-reload"`).
  - States: "Nothing yet." when empty; "Can't load the history: <text>." (`role="alert"`) on error.
  - The person page passes `headingId="pd-pp-hist-h"`, and 9c passes `pd-gp-hist-h`.

- [ ] **Step 1: Write the failing tests.**
  - `TestParseHistory` (`history_test.go`), one case per branch of the old `historyWords`:
    - `group.exception` `add user=bob include=true until=2027-01-06T00:00:00Z reason=school trip` → `{kind, subject: bob, group: kids (from target), include: true, until, reason: "school trip", op: add}`;
    - `remove user=bob` → `op: remove`;
    - `group.sync` `+rule` → `joined: true, cause: rule`;
    - `-exception expired` → `cause: exception_expired`;
    - `group.rule` `manual` / `convert rule=… keep=a (stale review)` / `rule=…`;
    - `group.add_member` `user=bob until=never` → until "";
    - `group.expiry`; `group.allow_any_field allow=true` → `op: on`;
    - `user.invite` → `{kind: user.invite, subject: bob}`;
    - an unknown action → `kind: ""` and nothing else parsed.
  - `TestAuditHistoryFields` (`directory_test.go`): `GET /api/directory/audit?user=bob` → each entry has its old fields unchanged plus the parsed ones; the MCP `audit` tool's result is a superset of before.
  - `person-history.test.ts`, `words from structured fields` (the mockup's six AUD rows: "kids: set the end of bob to 6 Jan 2027", "sent a new invite", "changed the details", "reset the passkeys" with `refused`, "family: added bob", "created the account"; actor "dana via AI (claude-desktop)").
  - `person-history.test.ts`, `unknown and missing kind fall back to action and target; previews hidden` (Review Focus 5).
  - `dir-history.test.tsx`, `entries as text, refresh, empty and error` (`#pd-pp-hist-h`, `data-act="gp-hist-reload"`; a reason `“</li><script>` is literal).
- [ ] **Step 2:** Run `go test ./internal/directory/ -run ParseHistory ./internal/httpapi/ -run AuditHistoryFields` and `cd ui && npx vitest run apps/people/test/person-history.test.ts apps/people/components/history`. Expected: FAIL.
- [ ] **Step 3: Implement.** The regexes move to Go, once; the client parses nothing. `npm run gen:api`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and the same vitest command. Expected: PASS.
- [ ] **Step 5: Tick** `#pd-pp-hist-h` and `gp-hist-reload`.
- [ ] **Step 6: Commit** `feat: structured history entries; DirHistory for people and groups`.

### Task 4: The viewer model, the page frame, details and email

**Files:**
- Create in `ui/apps/people/lib/person/`: `viewer.ts`, `email.ts`, with tests `ui/apps/people/test/person-viewer.test.ts`, `person-email.test.ts`.
- Create: `ui/apps/people/components/jump-links.tsx` and its test.
- Create in `ui/apps/people/components/person/`: `person-page.tsx`, `person-header.tsx`, `details-card.tsx`, `email-line.tsx`, `edit-details-sheet.tsx`, `core-admin-note.tsx`, each with a test.
- Modify: `ui/apps/people/app/people/route.tsx` (the `person` entry only), `ui/parity-ticks.json`.

**Interfaces:**
- **`viewer.ts`:** `type Sections = {details: true; edit: boolean; markVerified: boolean; groups: true; addToGroup: boolean; apps: boolean; signin: 'card' | 'link' | null; mail: boolean; access: boolean; history: boolean; delete: boolean; lockedReason?: string}`.
  - `sectionsFor(u: DirectoryUser, me: string, roles): Sections` reads only `u.can` and `u.self`:
    - `signin` is `'link'` on one's own page, `'card'` when `can.sign_in`, else `null`;
    - `mail` and `access` follow `can.sign_in`;
    - `apps` and `history` follow `can.apps` and `can.history`.
  - `lockedReason` is "Only an admin can change <u>: delegates never act on administrators or members of a permission group." when the viewer holds a directory permission, `can.edit` is false, and `u.admin` or the person is in a permission group. It is "Your details are changed by an admin or a delegate with Edit details." on one's own page without `can.edit`.
  - An unknown `can` key is ignored, and a missing `can` gives all false.
- **`email.ts`:** `emailOutcome(prev, err): {sent: boolean; note: string}` is the old `emailCodeOutcome`, from the 400 JSON answer's `attempts_left` (not the text): "Wrong code: 2 tries left.", "Wrong code again: this code is used up. Ask for a new one.", a 410's text, or the error text.
- **`<JumpLinks items: {id, label}[]>`** is a `<nav aria-label="On this page">` of in-page links (`.jump9`), horizontally scrollable on phones without page scroll. 9e uses it on the Sign-in page.
- **`<PersonPage name action>`** reads `useDirectory()`.
  - A name not found shows "No such person: <name>." and *Back to People* (`data-act="people-list"`), and no other read is sent.
  - On mount it calls `takeShownOnce(name)` and, when there is a box, renders it in `<ShownOnceSecret>` at the top with its notes.
  - The page renders, in the mockup's order:
    - the breadcrumb "People › <name>" (`data-act="people-list"`);
    - `<PersonHeader>` (initials avatar `aria-hidden`; display name, the tags "you" / "administrator" / "bootstrap admin (server-managed)" / "Not verified"; the meta line "<u> · since <useDay(created)> · account created by <created_by>"; and *Edit details…* (`data-act="edit-details"`, `<Button write>`) when `sections.edit`);
    - `<JumpLinks>` of the shown sections only (Details, Groups and apps, Sign-in, Mail, VPN and SSH, History);
    - `<CoreAdminNote>` for `protected: core-admin` (`.pd-core-admin`, `role="note"`, the mockup's words);
    - then the cards.
  - Query keys carry `name`. A change of `name` drops the previous person's queries from the screen and any shown-once box (Review Focus 2).
  - The page root is `<div data-panel="people">` (9.0's hook).
- **`<DetailsCard>`** is a `<dl>` of the directory's fields (each value from `attrs`; a person field links to `personHref`) and the email line (`<div data-pp-email="<u>">`). An admin-only field the viewer can't change shows `.locked9` "admin-only field".
- **`<EmailLine>`** shows the address (`<Mono>`) and the state tag `data-email-state="verified"` ("Verified", with `BadgeCheck`) or `"unverified"` ("Not verified"). Then:
  - **own and unverified:** *Verify email* (`data-act="email-verify-send"`) POSTs `/api/me/email/verify`. The code field follows (`#pd-email-code`, `inputmode="numeric"`, `autocomplete="one-time-code"`, `maxlength="8"`), with *Confirm* (`data-act="email-verify-confirm"`, which refuses a non-8-digit code inline with "Enter the 8 digits from the email.") and *Send a new code*. The status line reads "We sent a code to <email>. It expires at <hh:mm>." or `emailOutcome`'s note;
  - **`can.mark_verified`:** *Mark verified…* (`data-act="email-mark-verified"`) opens `confirm()` "Mark bob's email as verified?" / "Apps may trust bob@example.org to recognise him. Only do this if you have confirmed the address with him." / *Mark verified*, which POSTs `…/email/verified`.
- **`<EditDetailsSheet user fields>`** ("Edit details of <u>" / "Email, display name and the directory's fields") has:
  - `#pu-email` (type email), `#pu-display`, and then "Fields": per field kind, a person field (`<PickInput kind="person">`), a list (a select), a multi list (checkboxes), or text. Each control carries `data-field="<name>"`, and admin-only fields are disabled with the note for a non-admin;
  - the footer: the changes count ("2 changes"), Cancel, and *Save details* (`data-act="save-user"`).
  - Save PUTs `/api/directory/users/{u}` (email, display name) when they changed, then `/details` when fields changed, then `invalidateDirectory(qc)`. A refusal stays inline under its field when `ApiError.field` names one, else at the sheet's foot. `useLeaveGuard('edit-details', dirty, 'Edit details')`.

- [ ] **Step 1: Write the failing tests.**
  - `person-viewer.test.ts`, `sections for bob, dana and alice` (the mockup's comparison, from fixture `can`s: bob on bob → link, no edit; bob on alice → details and groups only; dana on carol → edit, sign-in card, delete, no apps or history; dana on alice → the locked reason; alice on bob → everything).
  - `person-viewer.test.ts`, `a missing or unknown can shows nothing` (Review Focus 1).
  - `person-email.test.ts`, `outcomes from attempts_left, 410 and other errors`.
  - `email-line.test.tsx`, `send, code, confirm, wrong code; mark verified asks` (`#pd-email-code`, `email-verify-send`, `email-verify-confirm`, `email-mark-verified`, `data-email-state`, `data-pp-email`; the Mark verified confirm line: Cancel focused, no POST on Cancel).
  - `edit-details-sheet.test.tsx`, `fields by kind with data-field; save sends only what changed; a field refusal stays on its field` (`#pu-email`, `#pu-display`, `save-user`, `data-field`; a fixture 403 shows "not allowed: …" inline, Review Focus 1).
  - `person-page.test.tsx`, `not found; name change never shows the old person; the old hash lands` (Review Focus 2; `TestOnHashPersonJS`: `#people/bob` → `/people/?name=bob`, then a change to carol re-renders without throwing).
  - `person-page.test.tsx`, `header, crumb and jump links by viewer` (`data-act="people-list"`, `edit-details` present for alice, absent for bob).
  - `person-page.test.tsx`, `a box from 9a's create is shown once with its notes` (`putShownOnce('bob', …)` then mount → the box and the note; remount → none).
  - `core-admin-note.test.tsx`, `the built-in administrator: note, tags, Add to group locked` (`#pd-core-admin-why` describes the disabled button).
  - `jump-links.test.tsx`, `links to shown sections only`.
  - Every component passes vitest-axe, and impersonation disables Edit, Verify, Mark verified and Save.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/person apps/people/components/jump-links.test.tsx apps/people/test/person-viewer.test.ts apps/people/test/person-email.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the details, email and header lines.
- [ ] **Step 6: Commit** `feat(ui): person page frame, details, email verification and Edit details`.

### Task 5: Groups, Add to group, Apps and Values

**Files:**
- Create in `ui/apps/people/components/person/`: `groups-card.tsx`, `add-to-group-dialog.tsx`, `apps-card.tsx`, each with a test.
- Create: `ui/apps/people/lib/person/values.ts`, `ui/apps/people/lib/applied.ts`, with tests `ui/apps/people/test/person-values.test.ts`, `applied.test.ts`.
- Modify: `ui/parity-ticks.json`, `ui/parity-moves.json` (the one move below), `docs/superpowers/ui-parity.md` (regenerated), `ui/scripts/parity.test.mjs`.

**Interfaces:**
- **`<GroupsCard user>`** (`<h2 id="pd-pp-groups-h">`) has one `<li data-group="<g>">` per membership, with a link to `groupHref(g)` and, for admins, the membership word:
  - "member";
  - "matches the rule" (with `Zap`);
  - "added by hand";
  - "until <useDay(until)>" from `memberships[].until`.

  Then *Add to group…* (`data-act="add-to-group"`) when `can.add_to_group`, and "Memberships change on each group's page." On the core admin it is disabled, with `#pd-core-admin-why` "The built-in administrator can't be added to groups."; for a delegate, "Only an admin changes memberships."
- **`<AddToGroupDialog user>`** ("Add <u> to a group") holds the mockup's text and `<PickInput kind="group" id="pa-group">` (`data-pick="group"`), with each candidate's words: "rule-based, doesn't match the rule: a reason is asked on its page", "manual · permission group", "built-in, administrators".
  - *Continue on the group's page →* (`data-act="add-to-group-go"`) goes to `groupHref(g) + '&pick=<u>'`. 9c reads `pick` there: picked, not added.
  - A candidate in another case is accepted as the group's own name. Anything else is refused inline, "No such group: <typed>.", with no navigation (`TestAddToGroupPickJS`).
- **`values.ts`:** `fromParts(v: PersonValue): ({group: string} | {text: string})[]` gives the mockup's "from <a>kids</a>, everyone with access", built from `from_groups` and `from_note` (words: default → "default", fail_closed → "fail-closed", own_entry → "own entry", set_by → "set by <set_by>", everyone → "everyone with access"). It never splits `from`.
- **`applied.ts`:** `type AppliedReason = 'pending_sync' | 'ldap_down' | 'timed_out' | 'request_gone' | 'no_store' | 'refused' | 'eval_error' | 'group_problems'`. `appliedNote(res: {applied: boolean; why?: string; why_code?: string}): {tone: 'warn' | 'info'; text: string} | undefined` is undefined when applied without a why. Otherwise `why_code` picks the lead, and the Hub's `why` follows as text:

  | `why_code` | Lead |
  |---|---|
  | `pending_sync` | "Saved, not applied yet: it applies at the next directory sync." |
  | `ldap_down` | "Saved, not applied yet: LLDAP can't be reached right now." |
  | `timed_out` | "Saved; applying it goes on in the background." |
  | `group_problems` | "Applied, with problems:" |
  | other, or unknown | "Saved, not applied yet:" |

  9a and 9c use it.
- **`<AppsCard user>`** reads `GET /api/directory/users/{u}/apps` (`['person-apps', u]`) when `can.apps`.
  - Apps (`<h2 id="pd-pp-apps-h">`): each app is a Hub link (`hubHref`, new tab, `ExternalLink`), then "via <group links>" with "(until <date>)", or "everyone signed in".
  - Values (`<h2 id="pd-pp-values-h">`): a table of App · value, Value (a Hub link) and From (`fromParts`). It becomes stacked cards below `md`.
  - The empty states are "No apps." and "No per-person values.", and the error is "Can't load the apps: <text>.".
- **The move:** `people.<domain> (Plan 9) | test TestVerifiedEmailPanelJS` → `Apps, Marketplace, instance pages (Plan 3)`, why "settings.js's verified_email option on the instance Settings tab". The test (`webui_picker_test.go:216`) reads `settings.js`'s `verifiedEmailHtml`, not the people page's email line, which `email-line.test.tsx` pins without it. It is ticked in the same commit with 3c's test of the `verified_email` option (confirm its name in the merged code). If 3c has no such test, Task 9 adds `verified-email.test.tsx` to 3c's component instead, with the old cases: "2 members have no verified email and can't have an account.", the Show list, `<carol>` as text, and "set by the Hub".

- [ ] **Step 1: Write the failing tests.**
  - `groups-card.test.tsx`, `memberships with words, links and Add to group by can` (`#pd-pp-groups-h`, `data-group`, `add-to-group`).
  - `add-to-group-dialog.test.tsx`, `a candidate in any case goes to its page with pick; anything else is refused` (`TestAddToGroupPickJS`, `#pa-group`, `add-to-group-go`: `KIDS` → `/groups/?name=kids&pick=bob`; `nope` → the refusal, no navigation).
  - `person-values.test.ts`, `from parts from the list, never from the joined text` (`from: "a, b"` with `from_groups: ["a, b"]` → one group named "a, b").
  - `applied.test.ts`, `leads by code; the non-admin text; unknown code` (the mockup's "saved, not applied yet: LLDAP is read-only right now. bob is added to family at the next sync." comes from `why` after the lead).
  - `apps-card.test.tsx`, `apps via groups, values with from, empty and error` (`#pd-pp-apps-h`, `#pd-pp-values-h`; the Hub links carry `rel="noopener noreferrer"`).
  - `parity.test.mjs`, `TestVerifiedEmailPanelJS moves to Plan 3`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/person apps/people/test/person-values.test.ts apps/people/test/applied.test.ts scripts/parity.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the move and run `node ui/scripts/parity.mjs`.
- [ ] **Step 4:** Run the same command and `node ui/scripts/parity.mjs --check`. Expected: PASS.
- [ ] **Step 5: Tick** the groups, apps and values lines and the moved test.
- [ ] **Step 6: Commit** `feat(ui): person groups, Add to group, apps and values; applied notes`.

### Task 6: The shared sign-in pieces and the person's Sign-in card

**Files:**
- Create in `ui/apps/people/components/signin/`: `method-rows.tsx`, `cert-list.tsx`, `csr-sheet.tsx`, `pem-panel.tsx`, `apps-need.tsx`, `signin-history.tsx`, `vpn-card.tsx`, `signin-status.tsx`, each with a test. Create `ui/apps/people/lib/signin/methods.ts` and its test `ui/apps/people/test/signin-methods.test.ts`.
- Create in `ui/apps/people/components/person/`: `signin-card.tsx`, `person-actions.tsx`, `password-sheet.tsx`, `setup-link-dialog.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces** (the `signin/` and `lib/signin/` exports are 9e's too):
- **`lib/signin/methods.ts`:**
  - `type Mode = 'self' | 'person'`;
  - `methodLine(m: SignInMethod, view, mode): {sub: string; tag: {word: string; tone}}` holds the old `methodRow` words for every state: "off on this server", "set · weakest: some apps may not accept it", "couldn't be read right now" / "unknown", "none yet", the count, "after your password (or key)", "<n> set up: the most allowed", "<a> of <max> allowed", "valid until <date>", and "none yet: an administrator issues it" for self;
  - `certTag(c)`: "valid", "expires in <n> days", "expired", "revoked";
  - `historyLine(e)`: the history row's words, kind (`ok` | `failed` | `imp`) and the "where" line, from the view (`whatText`);
  - `unknownNote(view)`: "Some of the history couldn't be read right now (<sources>): what's shown may be incomplete.".
- **`<MethodRows view mode actions below? readOnlyBy?>`** renders `.msi-methods` with one `<div data-msi-method="<id>">` per method, in the view's order. Each row has its name, sub line, tag and actions, plus its panel `<div data-msi-panel="<id>">`.
  - `actions: (m: SignInMethod) => ReactNode` and `below: (m) => ReactNode` (the inline panel, a sheet on phones) are render props. Person mode passes Reset password… (`data-act="password"`, `data-user`) and Issue for a YubiKey… (`data-msi-act="yk-issue"`, lock icon); 9e passes its own.
  - `readOnlyBy` (an admin's name while impersonating) disables every action with `READ_ONLY_REASON`.
  - Passkey lists: `<li data-msi-key="<id>">` "<label> · <model> · added <date>". Authenticator lists: `<li data-msi-auth="<id>">`.
  - Every action button carries `data-msi-act`, plus `data-cred` and `data-method` where the old one did.
- **`<CertList view kind mode onRevoke?>`** has one `<li data-msi-cert="<serial>">` per certificate: the serial (`<Mono>`), "from … until …", and `certTag`.
  - *Revoke…* (`data-msi-act="revoke"`, `data-serial`, `data-kind`) appears when `onRevoke` is passed and the certificate isn't revoked or expired. It opens `confirm()` "Revoke <who>'s <browser certificate|YubiKey certificate> <serial>?" ("your" in self mode) / "It stops working within a minute and can't be used again." / *Revoke* (red), then calls `onRevoke(serial)` inside `onApprove`.
- **`<CSRSheet mode user onIssue>`** has the title "Issue a YubiKey certificate for <u>" (person) or "Renew your YubiKey certificate" (self), and "Slot 9a, touch policy cached".
  - It shows the commands (`<pre data-msi-cmds>`, the exact `ykman` lines with `CN=<u>`, Copy) and the request field (`#msi-csr`, `data-msi-csr`, which must start `-----BEGIN CERTIFICATE REQUEST-----`, else "Paste the request from /tmp/request.csr.").
  - The fresh-line note sits above *Issue certificate* (lock icon), whose click runs `usePeopleFresh()` with `ctx` "yubikey_cert" inside the click, then `onIssue({csr, ...proof})`. Cancel (`data-msi-act="panel-close"`) calls `cancelFreshAuth()`.
- **`<PEMPanel res who>`** shows "<u> · serial <serial>, until <date>.", the PEM in a read-only `<textarea data-msi-pem>`, and *Download client.crt* (`data-msi-act="pem-download"`, a `Blob` URL revoked right after the click). Then "Then import it into the YubiKey:" and `ykman piv certificates import 9a /tmp/client.crt` with Copy. The PEM is held only in the sheet's state.
- **`<AppsNeed apps>`**: "Apps and what they need", one row per app with "you can sign in" / "none of your methods meets it" / "not known yet" (person mode: "<u> can sign in", "none of <u>'s methods meets it").
- **`<SignInHistory url>`** reads the view's history URL, plus `?before=` for *Show older* (`data-msi-act="hist-more"`); *Refresh* is `data-msi-act="hist-reload"`. It renders `<ol data-msi-hist>`, with `data-hist-kind` on each item, and `unknownNote` above.
- **`<VPNCard source: {list: string; remove?: (id) => string}>`** (`<ul data-msi-vpn>`) has one row per device (`data-vpn-id`, `data-vpn-name`): the name, "built-in VPN · <address> · online", or the provider label with "Manage in <provider> ↗" (Plan 6's `manage`, https only).
  - *Remove…* (`data-msi-act="vpn-remove"`) appears for managed devices when `source.remove` is set, and opens `confirm()` "Remove <name>?" / "It can't connect any more." / *Remove*.
  - The person page passes `{list: '/api/people/{u}/vpn-devices', remove}` only when `can.vpn_remove`; 9e passes its own.
- **`<SignInStatus>`**: the card's status line (`data-msi-status`, `role="status"`) and each panel's (`data-msi-pstatus`).
- **`<SignInCard user>`** (`<section class="pd-pp-sign" data-msi-person="<u>">`, `<h2 id="pd-pp-sign-h">`) reads `GET /api/directory/users/{u}/signin` (`['person-signin', u]`). It holds the tags row, the limit note, `<MethodRows mode="person">`, `<CertList>` per certificate method (`onRevoke` when `can.revoke`), `<PersonActions>`, the password hint, the `imp_row` (Task 7), `<AppsNeed>`, and `<SignInHistory url="…/signin/history">`.
  - A read error shows "Sign-in can't be loaded: <text>." and *Try again*, on the element with `data-pp-sign-fallback`, the old fallback's place.
  - On unmount and on refetch, a fresh sign-in in progress is cancelled (`cancelFreshAuth`).
- **`<PersonActions>`** (`.msi-person-acts`), each by `can`:
  - *Send setup link…* (`data-act="invite"`) opens `<SetupLinkDialog>`;
  - *Remove all passkeys…* (`data-act="reset-passkeys"`) opens `typedConfirm` with the mockup's words and the key list. It POSTs `{confirm: u, invite: !u.admin}`, then shows the new link, or for an administrator the server command (`server_invite`) in `<ShownOnceSecret>`;
  - *Remove authenticator apps…* (`data-act="reset-authenticators"`) opens `typedConfirm`, "Remove <n> authenticator app(s)", POSTs `{confirm: u}`, and toasts "<n> authenticator app(s) removed";
  - *Require passkey* toasts "<u> will be asked to register a passkey at next sign-in", with no dialog;
  - *Clear pending* toasts "Cleared pending actions".
- **`<SetupLinkDialog>`** ("Send a setup link to <u>") has the mockup's text and, while `authenticator_on`, the checkbox `data-pp-invite-auth` "Also set up an authenticator app (after the passkey)". *Create link* (`data-act="invite-go"`) POSTs `/invite` with `{authenticator: true}` when the box is ticked, and shows the link in `<ShownOnceSecret>`: "One-time setup link for <u>: send it to him now" / "Expires <time>. It works once and replaces any earlier link. It won't be shown again.".
- **`<PasswordSheet user>`** ("Reset the password of <u>", "LLDAP password", replacing the old `prompt()`):
  - the hint;
  - the choice between "Generate a strong one (shown once)" and "Set one" (12–128 characters);
  - for another administrator, the warn note "<u> is an administrator: you are about to take over her password." and the typed name, with `body.confirm = u`;
  - *Reset password* (red, `data-act="password"`). The result shows in `<ShownOnceSecret>` "Password for <u>: copy it now".
- **The password hint** (`data-pw-hint`): "Reset password… sets <u>'s LLDAP password. It signs in to Portcullis only while Password is on; apps that check LDAP passwords use it either way.", or with Password off, "…only while Password is on (it is off now: Hub → Settings → Sign-in); …" (`TestPasswordActionCopy`; `password_on` from the directory overview).
- `?action=password` opens `<PasswordSheet>` once, and `?action=invite` opens `<SetupLinkDialog>` once, when the matching `can` is true. The URL is then replaced without `action` (Review Focus 3).

- [ ] **Step 1: Write the failing tests.**
  - `signin-methods.test.ts`, `method lines for every state, person and self` (from `methodRow`'s branches).
  - `method-rows.test.tsx`, `rows, keys and panels with their hooks` (`data-msi-method`, `data-msi-panel`, `data-msi-key`, `data-msi-auth`, `data-cred`, `data-method`, `data-msi-act`; `readOnlyBy` disables every action).
  - `method-rows.test.tsx`, `labels, apps, certificates and history are text` (`TestMySignInEscapes`, case for case: a passkey label `<b>x</b>`, an app `<i>`, a certificate subject and every history field literal; the "Setup link used" detail and the unknown sources shown).
  - `cert-list.test.tsx`, `revoke on live certificates only; the confirm` (`data-msi-cert`, `data-serial`, `data-kind`, `revoke`; the Revoke confirm line; Cancel sends nothing).
  - `csr-sheet.test.tsx`, `commands, request check, fresh sign-in inside the click` (`data-msi-cmds`, `#msi-csr`, `data-msi-csr`; a `window.open` spy fires before the click handler returns; Cancel calls `cancelFreshAuth`, the cancel line).
  - `pem-panel.test.tsx`, `PEM, download, nothing kept` (`data-msi-pem`, `pem-download`).
  - `apps-need.test.tsx`, `words per state in both modes`.
  - `signin-history.test.tsx`, `older, refresh, unknown note` (`data-msi-hist`, `hist-more`, `hist-reload`).
  - `vpn-card.test.tsx`, `rows with id and name, Remove asks, provider links https only` (`data-msi-vpn`, `data-vpn-id`, `data-vpn-name`, `vpn-remove`, the Remove confirm line).
  - `signin-card.test.tsx`, `exactly what can allows` (`TestPersonSignInTabActions`, case for case: a holder with revoke, setup_link and remove_passkeys gets Revoke on each live certificate and the two buttons, never Reset password or Issue; `{revoke}` alone gives Revoke only; an admin gets every action with its `data-act`; a refetch cancels a fresh sign-in in progress).
  - `signin-card.test.tsx`, `a read error shows Try again in the fallback place` (`data-pp-sign-fallback`).
  - `person-actions.test.tsx`, `remove authenticators typed; setup link with the authenticator box` (`TestDirectoryTOTPActions`: the typed name, the POST `{confirm: 'bob'}`; the box sends `{authenticator: true}`; `data-pp-invite-auth`, `invite-go`, `invite`, `reset-passkeys`, `reset-authenticators`).
  - `password-sheet.test.tsx`, `generate or set; an administrator needs the typed name; the hint in both wordings` (`TestPasswordActionCopy`: `password_on` true and false; `data-pw-hint`; `data-act="password"`; the typed password is gone after Cancel).
  - `setup-link-dialog.test.tsx`, `the link shown once and dropped` (Review Focus 3).
  - `signin-status.test.tsx`, `card and panel status lines` (`data-msi-status`, `data-msi-pstatus`).
  - Every component passes vitest-axe, and impersonation disables every action.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/signin apps/people/components/person apps/people/test/signin-methods.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the Sign-in card's lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): sign-in method rows, certificates, CSR, history and VPN card; the person's Sign-in card`.

### Task 7: Sign in as

**Files:**
- Create: `ui/apps/people/lib/person/impersonation.ts` and its test `ui/apps/people/test/person-impersonation.test.ts`.
- Create in `ui/apps/people/components/person/`: `impersonation-row.tsx`, `impersonation-dialog.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`impersonation.ts`** (times through 9.0's `utcHHMM`, never the local zone):
  - `minutesLeftWords(until, now)`;
  - `runningLine(run, now)` → "<admin> is signed in as <person> since 10:02 UTC · reason “<reason>” · 18 min left (until 10:32 UTC)";
  - `reasonProblem(r)` → "Type a reason (3–200 characters, one line)." or `''`;
  - `refusalWords(code, user)` → the inline words for each Task 2 code: `target_admin` "Signing in as <u> isn't possible: <u> is an administrator.", `switched_off` "…: it is switched off (Hub → Settings → Sign-in).", `self` "…: you can't sign in as yourself.", `no_yubikey` "…: it needs security keys or YubiKey certificates switched on.", `protected`, `disabled`, `caller_running`, `target_running`, `unfinished`. An unknown code gives "Signing in as <u> isn't possible right now.";
  - `startRecord`: `get()`, `set({user, id})` and `forget()` over `sessionStorage['portcullis-imp-start']` (the one stored value; part-specific constraint).
- **`<ImpersonationRow view user>`** (admins only) has four states:
  - **offer**, while `can.impersonate`: `<div data-msi-imp>` with *Sign in as <u>…* (`data-msi-act="imp-open"`, lock icon) and "asks for your YubiKey and a reason · ends after at most <max_minutes> min · your own session ends · <u> sees it in his history and at his next sign-in" (`max_minutes`, 30 when missing), and `data-msi-imp-status`;
  - **running**: `<div data-msi-imp-running>` with `<span data-msi-imp-line>` `runningLine`, and *Stop…* (`data-msi-act="imp-stop"`), which opens `confirm()` "Stop <admin> signing in as <person>?" / "The session as <person> ends at once." / *Stop* (red) and POSTs `…/impersonation/stop`. A 404 counts as done;
  - **burned**: the stored start's id equals the running one's, so `<div data-msi-imp-notice role="alert">` shows "That start link was already used or didn't work, so you weren't signed in as <u>." and *Start again* (`data-msi-act="imp-again"`). Start again stops it without asking, forgets the record, re-reads, and opens the dialog;
  - **refusal**: `<div data-msi-imp-refusal>`, with the lock and `refusalWords(view.impersonate_refusal_code, u)`.
- **`<ImpersonationDialog user maxMinutes>`** ("Sign in as <u>", danger) has the mockup's text with `maxMinutes` and the reason field (`#msi-imp-reason`, `data-msi-imp-reason`, `maxlength="200"`, Enter submits).
  - The fresh line is "Then sign in again in a small window with a YubiKey touch (a security key or a YubiKey certificate)." Cancel has the initial focus.
  - *Continue with your YubiKey* (lock icon) is disabled while `reasonProblem`. Its click calls `usePeopleFresh()` first, then POSTs `{reason, code, code_verifier, nonce}` to `…/impersonation`.
  - A refusal shows `refusalWords(ApiError.code)` inline, or its text when there is no code. "Starting…" shows while it runs.
  - A `next` that isn't https (`http` on an http page) gives "The Hub answered no start link: try again.". Otherwise it calls `startRecord.set({user, id})`, shows "Opening <u>'s portal…" and calls `location.assign(next)`.
  - Closing during the popup calls `cancelFreshAuth()`, unless the start was already sent.

- [ ] **Step 1: Write the failing tests.**
  - `person-impersonation.test.ts`, `UTC whatever the zone` (`TestImpersonationTimesUTC`: with `TZ=Pacific/Auckland` and Hub zone `Europe/Rome`, `runningLine` of a run started `2026-11-12T14:02:00Z` reads "since 14:02 UTC").
  - `person-impersonation.test.ts`, `refusal words by code; an unknown code` (Review Focus 4).
  - `impersonation-dialog.test.tsx`, `reason checked, fresh sign-in in the click, POST and the top window` (`TestSignInAsDialog`, case for case: "ok" and two lines keep Continue disabled; Continue → `window.open` before the handler returns, then the POST body `{reason: 'checking his calendar sync', code, code_verifier, nonce}`, then `location.assign` of the fixture's `https://auth.example.org/realms/portcullis/portcullis-impersonate/start?id=…`; `data-msi-imp-reason`, `data-msi-imp-status`; Esc during the popup calls `cancelFreshAuth`).
  - `impersonation-dialog.test.tsx`, `a coded refusal is inline; a non-https next is refused`.
  - `impersonation-row.test.tsx`, `max minutes from the view, 30 without` (`TestSignInAsMaxMinutes`).
  - `impersonation-row.test.tsx`, `running line, Stop asks, burned start offers Start again` (`TestSignInAsRunningAndStartAgain`: `data-msi-imp-running`, `data-msi-imp-line`, `imp-stop`, the Stop confirm line, `data-msi-imp-notice`, `imp-again`; Start again sends the stop without a dialog, then opens the dialog).
  - `impersonation-row.test.tsx`, `refusal shown with the lock; no offer` (`data-msi-imp-refusal`, `data-msi-imp`, `imp-open` absent).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/person/impersonation-row.test.tsx apps/people/components/person/impersonation-dialog.test.tsx apps/people/test/person-impersonation.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the sign-in-as lines.
- [ ] **Step 6: Commit** `feat(ui): sign in as someone else from the person page, refusals by code, times in UTC`.

### Task 8: Mail, VPN and SSH, History and Delete

**Files:**
- Create: `ui/apps/people/lib/mail-passwords.ts` and its test `ui/apps/people/test/mail-passwords.test.ts`.
- Create in `ui/apps/people/components/person/`: `mail-card.tsx`, `access-card.tsx`, `history-card.tsx`, `delete-card.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`mail-passwords.ts`** reads Task 2's `state`, never `status`:
  - `passwordStateWords(p: MailPasswordView): {word: string; tone: 'ok' | 'warn' | 'danger' | 'off'}`:

    | `state` | Word | Tone |
    |---|---|---|
    | `active` | none | ok |
    | `unconfirmed` | "not confirmed: the mail server can't be read" | warn |
    | `reset_by_restore` | "reset by a restore" | danger |
    | `provider_changed` | `voided_reason` as text | danger |
    | anything else | "unknown" | off |

  - `isActive(p)` is true only for `active` and `unconfirmed`: those rows get Revoke; an unknown state fails closed.
  - `mailMeta(p)`: "created <date> · expires <date>" or "· no expiry" (`useDay`).
- **`<MailCard user>`** (`<section data-pp-mail="<u>">`, `<h2 id="pd-pp-mail-h">`, body `<div data-pp-mail-body>`) reads `GET /api/directory/users/{u}/mail` when `can.sign_in`. The route is on both listeners already (`registerPersonMail` via `registerDirectory`). A 403 or 404 hides the card, as the old page did.
  - The body shows the addresses, or "No mailbox: <u> isn't in mail_users.".
  - Admins (`can.mail_aliases`) get the aliases textarea (`#pd-pp-aliases`, `data-pp-aliases`) with "One address per line, on a mail domain." and *Save aliases* (`data-act="mail-aliases-save"`). It PUTs `{aliases}`, and a refusal shows inline under the field.
  - "Mail passwords" lists each row with its label, `mailMeta` and `passwordStateWords`. An active row gets *Revoke…* when `can.mail_revoke` (`data-act="mail-pw-revoke"`, `data-id`, `data-label`), which opens `confirm()` "Revoke <u>'s mail password “<label>”?" / "Mail apps using it stop at once." / *Revoke* (red) and DELETEs `…/mail/passwords/{id}`.
  - Then "Only <u> can create a mail password, on his Sign-in page." The page never creates one.
- **`<AccessCard user>`** ("VPN devices and SSH") holds `<VPNCard>` (Task 6) and, under "SSH access", `<div data-pp-ssh="<u>">` wrapping Plan 6's `<PersonSSHCard user>` (`data-ssh-card`; its Revoke all asks with the old text, the confirm `q` site).
- **`<HistoryCard user>`** is `<DirHistory scope={{user}} headingId="pd-pp-hist-h" title="History" sub="Changes to <u>'s account and memberships, newest first (the audit log).">`, shown when `can.history`.
- **`<DeleteCard user>`** ("Delete <u>", "Deletes <u> from LLDAP and Keycloak. This can't be undone.", or for a delegate "You can delete people (Remove people). This can't be undone.") is shown when `can.delete`.
  - *Delete <u>…* (`data-act="delete-user"`) opens `typedConfirm` "Delete <u>?" / "Delete <u> from LLDAP and Keycloak. He loses every app at once. This can't be undone." / *Delete <u>*. It DELETEs with `{confirm: u}`, calls `invalidateDirectory(qc)`, toasts "Deleted <u>", and replaces the URL with `/`.

- [ ] **Step 1: Write the failing tests.**
  - `mail-passwords.test.ts`, `words by state; unknown fails closed` (an unknown `state` gives "unknown" and `isActive` false; `status` is never read).
  - `mail-card.test.tsx`, `addresses, aliases for admins, rows by state, Revoke asks; only the person creates` (`data-pp-mail`, `data-pp-mail-body`, `#pd-pp-mail-h`, `#pd-pp-aliases`, `data-pp-aliases`, `mail-aliases-save`, `data-id`, `data-label`, `mail-pw-revoke`, the revoke confirm line; a delegate sees no aliases; the three mockup rows; a 404 hides the card).
  - `access-card.test.tsx`, `VPN rows and the SSH card mounted with its hooks` (`data-pp-ssh`, `data-ssh-card="bob"`; the Revoke all confirm with "Revoke every SSH certificate of bob? Hosts refuse them from their next sync.", Cancel sends nothing).
  - `delete-card.test.tsx`, `typed name; delete goes back to People`.
  - `history-card.test.tsx`, `shown only with can.history`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/person apps/people/test/mail-passwords.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the mail, VPN, SSH and delete lines.
- [ ] **Step 6: Commit** `feat(ui): person mail, VPN and SSH, history and delete`.

### Task 9: Playwright suite for the person page, and the parity check

**Files:**
- Create: `ui/e2e/people-person.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (adds `routePerson` only).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data:
  - `_api_directory.json`: bob, carol (created by dana), alice (admin), gina (admin), `admin` (core-admin), the fields Manager, City, Team, Office (admin-only) and Phone, and each person's `can` per viewer;
  - `_api_directory_users_bob_signin.json`, `…_apps.json`, `…_mail.json`, `_api_people_bob_vpn-devices.json`, `_api_directory_users_bob_ssh.json`, `_api_directory_audit_user_bob.json`;
  - the impersonation states (offer, running, burned, refusal `target_admin`).

**Interfaces:** `routePerson(page, scenario: 'alice-on-bob' | 'dana-on-carol' | 'dana-on-alice' | 'bob-self' | 'bob-on-alice' | 'core-admin' | 'imp-running' | 'imp-refused' | 'impersonating')`. It follows 9.0's pattern, and nothing leaves the machine.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `alice on bob`: every card in order, the jump links scroll to their card, and the phone shows stacked cards with every action visible.
  - `viewers` (Review Focus 1): dana on carol has edit and delete and no apps or history; dana on alice shows the reason and no write; bob on himself shows Verify email and the Sign-in link card; bob on alice shows details and groups only.
  - `setup link and password shown once` (Review Focus 3): after *Create link*, the secret is visible; after Done no element contains it, and `sessionStorage` / `localStorage` hold nothing but `portcullis-imp-start` when set.
  - `sign in as`: the dialog, the fake authorize popup (Plan 1's fixture), then the top window is sent to the start URL, which the route answers.
  - `issue a YubiKey certificate`: the sheet, the fresh popup, the PEM, Download.
  - `impersonating`: every write on the page is disabled with "Read-only while impersonating", and the reads still render.
  - Every test asserts axe, no horizontal scroll at 390, and no console or CSP errors.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-person.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helper.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this map's lines ticked (the shared keys per the rule below).
- [ ] **Step 6: Commit** `test(ui): person page Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (9b: 105 lines)

Keys are `people.<domain> (Plan 9) | <item>`, and `Settings (Plan 7) | test TestPasswordActionCopy` for the moved line, which 7a's move sends here. Paths are under `ui/apps/people/components/` unless they say otherwise. "e2e" means `ui/e2e/people-person.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestPasswordActionCopy` (moved in); hook `data-pw-hint` (directory.js:1111 and mysignin.js:356, one key) | 6 | `person/password-sheet.test.tsx::generate or set; an administrator needs the typed name; the hint in both wordings` |
| test `TestSignInAsDialog`; hooks `data-msi-imp-reason`, `data-msi-imp-status`; fresh-auth `openImpersonate(st)` (mysignin.js:1330 and 1370, one key) | 7 | `person/impersonation-dialog.test.tsx::reason checked, fresh sign-in in the click, POST and the top window` |
| test `TestSignInAsMaxMinutes` | 7 | `person/impersonation-row.test.tsx::max minutes from the view, 30 without` |
| test `TestSignInAsRunningAndStartAgain`; hooks `data-msi-imp-running`, `data-msi-imp-line`, `data-msi-imp-notice`; values `data-msi-act="imp-stop"`, `"imp-again"`; confirm `'Stop ' + run.admin + …` | 7 | `person/impersonation-row.test.tsx::running line, Stop asks, burned start offers Start again` |
| hooks `data-msi-imp`, `data-msi-imp-refusal`; value `data-msi-act="imp-open"` | 7 | `person/impersonation-row.test.tsx::refusal shown with the lock; no offer` |
| test `TestImpersonationTimesUTC` | 7 | `test/person-impersonation.test.ts::UTC whatever the zone` |
| test `TestMySignInEscapes` | 6 | `signin/method-rows.test.tsx::labels, apps, certificates and history are text` |
| test `TestPersonSignInTabActions`; hook `data-msi-person`; id `#pd-pp-sign-h` | 6 | `person/signin-card.test.tsx::exactly what can allows` |
| hook `data-pp-sign-fallback` | 6 | `person/signin-card.test.tsx::a read error shows Try again in the fallback place` |
| test `TestAddToGroupPickJS`; id `#pa-group`; value `data-act="add-to-group-go"` | 5 | `person/add-to-group-dialog.test.tsx::a candidate in any case goes to its page with pick; anything else is refused` |
| test `TestOnHashPersonJS`; value `data-act="people-list"` | 4 | `person/person-page.test.tsx::not found; name change never shows the old person; the old hash lands` |
| test `TestVerifiedEmailPanelJS` | 5 | moved to `Apps, Marketplace, instance pages (Plan 3)` (`parity.test.mjs::TestVerifiedEmailPanelJS moves to Plan 3`), ticked with 3c's `verified_email` test |
| test `TestDirectoryTOTPActions`; hook `data-pp-invite-auth`; values `data-act="invite-go"`, `"invite"`, `"reset-passkeys"`, `"reset-authenticators"` | 6 | `person/person-actions.test.tsx::remove authenticators typed; setup link with the authenticator box` |
| hook `data-field`; ids `#pu-email`, `#pu-display`; value `data-act="save-user"` | 4 | `person/edit-details-sheet.test.tsx::fields by kind with data-field; save sends only what changed; a field refusal stays on its field` |
| hooks `data-email-state`, `data-pp-email`; id `#pd-email-code`; values `data-act="email-verify-confirm"`, `"email-verify-send"`, `"email-mark-verified"`; confirm `'Mark ' + user + '\'s email as verified? …'` | 4 | `person/email-line.test.tsx::send, code, confirm, wrong code; mark verified asks` |
| value `data-act="edit-details"` | 4 | `person/person-page.test.tsx::header, crumb and jump links by viewer` |
| id `#pd-core-admin-why` | 4 | `person/core-admin-note.test.tsx::the built-in administrator: note, tags, Add to group locked` |
| id `#pd-pp-groups-h`; hook `data-group`; value `data-act="add-to-group"` | 5 | `person/groups-card.test.tsx::memberships with words, links and Add to group by can` |
| ids `#pd-pp-apps-h`, `#pd-pp-values-h` | 5 | `person/apps-card.test.tsx::apps via groups, values with from, empty and error` |
| hooks `data-pp-mail`, `data-pp-mail-body`, `data-pp-aliases`, `data-id`, `data-label`; ids `#pd-pp-mail-h`, `#pd-pp-aliases`; values `data-act="mail-aliases-save"`, `"mail-pw-revoke"`; confirm `'Revoke ' + user + '\'s mail password …'` | 8 | `person/mail-card.test.tsx::addresses, aliases for admins, rows by state, Revoke asks; only the person creates` |
| hooks `data-pp-ssh`, `data-ssh-card`; confirm `q` (myssh.js:108; shared key) | 8 | `person/access-card.test.tsx::VPN rows and the SSH card mounted with its hooks` |
| id `#pd-pp-hist-h`; value `data-act="gp-hist-reload"` | 3 | `history/dir-history.test.tsx::entries as text, refresh, empty and error` |
| hooks `data-msi-act`, `data-msi-method`, `data-msi-panel`, `data-msi-key`, `data-cred`, `data-method`, `data-msi-auth` | 6 | `signin/method-rows.test.tsx::rows, keys and panels with their hooks` |
| hooks `data-msi-cert`, `data-kind`, `data-serial`; value `data-msi-act="revoke"`; confirm `'Revoke ' + who + ' ' + what + ' ' + serial + …` | 6 | `signin/cert-list.test.tsx::revoke on live certificates only; the confirm` |
| value `data-act="password"` | 6 | `person/password-sheet.test.tsx::generate or set; an administrator needs the typed name; the hint in both wordings` |
| value `data-msi-act="yk-issue"`; hooks `data-msi-cmds`, `data-msi-csr`; id `#msi-csr`; fresh-auth `fresh('yubikey_cert')`; fresh-auth `PortcullisFreshAuth.cancel` (mysignin.js:1361, the panel's Cancel; shared key) | 6 | `signin/csr-sheet.test.tsx::commands, request check, fresh sign-in inside the click` |
| hook `data-msi-pem`; value `data-msi-act="pem-download"` | 6 | `signin/pem-panel.test.tsx::PEM, download, nothing kept` |
| hooks `data-msi-status`, `data-msi-pstatus` | 6 | `signin/signin-status.test.tsx::card and panel status lines` |
| hook `data-msi-hist`; values `data-msi-act="hist-reload"`, `"hist-more"` | 6 | `signin/signin-history.test.tsx::older, refresh, unknown note` |
| hooks `data-msi-vpn`, `data-vpn-id`, `data-vpn-name` (shared keys); value `data-msi-act="vpn-remove"`; confirm `'Remove ' + name + '? It can\'t connect any more.'` | 6 | `signin/vpn-card.test.tsx::rows with id and name, Remove asks, provider links https only` |
| fresh-auth `PortcullisFreshAuth.cancel` (mysignin.js:893, a reload drops the flow; mysignin.js:1254, the dialog's close; shared key) | 6, 7 | `person/signin-card.test.tsx::exactly what can allows` (refetch cancels), `person/impersonation-dialog.test.tsx::reason checked, fresh sign-in in the click, POST and the top window` (Esc cancels) |
| fresh-auth `PortcullisFreshAuth.start` (mysignin.js:931 and 1268; shared key) | 6, 7 | `signin/csr-sheet.test.tsx::commands, request check, fresh sign-in inside the click`, `person/impersonation-dialog.test.tsx::reason checked, fresh sign-in in the click, POST and the top window` |

**Shared keys** (9.0's table): `PortcullisFreshAuth.start` (also 9e, 9f, 9g), `PortcullisFreshAuth.cancel` (also 9f), `confirm q` (also 9c, 9e), and `data-vpn-id` / `data-vpn-name` (also 9g). 9b pins its sites with the tests above. Each key is ticked by whichever of those sub-plans merges last, listing every site's test.

**Lines (ui-parity.md @ `ef572105`):** 920, 1413–1415, 1417, 1424, 1426, 1442–1444, 1450, 1463, 1466–1468, 1470–1494, 1496–1502, 1517–1518, 1619, 1622, 1720–1727, 1729, 1733, 1740–1742, 1744–1755, 1779–1792, 1813–1823, 1826–1829.

## Done when

- Tasks 1–9 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked (the shared keys per the rule).
- `TestOpenAPISchemaTodoCount` logs no more `todo` operations than before (this plan adds no route).
- With `HUB_DEV=1 HUB_UI=next`, `/people/?name=bob` works for alice, dana and bob on the fixture Hub, in three engines, two viewports and both themes.

## Not in this plan

- The People list, Invite and Import (9a). Group pages, where memberships change and `?pick=` is read (9c). Org chart and Setup (9d).
- One's own Sign-in page and its self actions: change or remove the password, rename passkeys (and `lib/signin/labels.ts::labelProblem`), authenticator apps, create a browser certificate, renew the YubiKey certificate, and create mail passwords. That is 9e, on this plan's `signin/` components.
- The Hub's Audit page (Plan 8) and its `GET /api/audit`.
