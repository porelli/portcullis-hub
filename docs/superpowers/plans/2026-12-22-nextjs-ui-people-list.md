# Next.js UI — Plan 9a: People list, Invite and Import CSV — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build people.<domain>'s People list at `/`, for bob, dana and alice:
- the table, which becomes stacked cards on a phone;
- membership marks with a legend;
- email states in words;
- the admin-only Sign-in column and Stale Keycloak records card;
- search with its count;
- the three overview warnings, "no match", directory off and the empty directory.

Then the Invite sheet: groups and a rule-based group's reason for admins, Advanced password onboarding, the "isn't offered" note while Password is off, pre-fill from `/people/?action=new&…`, and the shown-once link or password after Create. Then Import CSV:
- the upload;
- the review grid (ticks, edited cells, ↺ keep current, filters, the effect on rule-based groups, re-checked 400 ms after an edit), whose rows become cards with an *Edit row…* sheet on a phone;
- Apply, with the removal dialog;
- the results, with setup links shown once;
- Discard;
- Download CSV.

On the Go side, an import review's problems gain `{field, code}` (notes, API ask 6), so a phone row card can mark the field without parsing the text. Tick this sub-plan's 42 lines.

**Starts after 9.0 is merged.** It is independent of 9b–9g. It replaces exactly:
- 9.0's `/` placeholder (`ui/apps/people/app/people-home.tsx`: the legacy redirect stays first);
- 9.0's `PEOPLE_ROUTE.invite` entry (`ui/apps/people/app/people/route.tsx`).

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useSession`, `useCanWrite`, `READ_ONLY_REASON`, `Button write`, `Sheet`, `Dialog`, `DataTable` (with Plan 2's `renderCard`), `Input`, `Mono`, `Badge`, `EmptyState`, `toast`, `useQueryParam`, `usePoll` / `useDocumentVisible`, `expectNoA11yViolations`, `expectNoHorizontalScroll`.
- **Plan 2:** `confirm` / `typedConfirm` (`onApprove`, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `parity-ticks.json`, `useMediaQuery`.
- **Plan 3:** 3b's `useLeaveGuard(key, dirty, name)`; 3c's `ApiError.field` / `code`.
- **Plan 4:** `useHubTime` (`dateTime`), for the invite expiry.
- **Plan 7.0:** `X-Portcullis-Error-Kind` / `X-Portcullis-Error-By` on refusals.
- **9.0:**
  - `useRoles()` / `has(r, perm)`, `personHref`, `groupHref`, `<ShownOnceSecret>`, `<PickInput>`, `pickProblem`, `PEOPLE_ROUTE`, and the `['directory']` query behind `<PickInput>` (consumed here as `useDirectory()`);
  - `routePeople` / `people-fixtures.ts`;
  - the Global Constraints below.

**Architecture:**
- **Go:** `directory.ReviewRow` gains `Issues []ReviewIssue` next to `Problems`. Each issue is `{field, code, text}`, and `text` is exactly the matching `Problems` entry, so the MCP `import_review` tool, the CLI and the frozen old UI read unchanged answers. `ImportReview` builds both from one `problem(field, code, format, …)` helper, so they can't drift.
- **UI:**
  - pure models in `ui/apps/people/lib/`: `list.ts` (search, marks, Sign-in words, the count), `invite.ts` (the body, pre-fill, the new-person rule check), `import.ts` (the review state, its reducer, stats, the apply rows, the issue words, CSV export);
  - components in `ui/apps/people/components/list/`, `components/invite/` and `components/import/`.
  - The import review replaces the list in place at `/?import=1`. A reload with nothing loaded replaces the URL with `/`. The file and its rows live only in component state.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. The CSV is parsed by the Hub (the upload stays the one multipart route). Download builds a `Blob` in the browser, as today. Icons are lucide (`UserPlus`, `Upload`, `Zap`, `Hand`, `Hourglass`, `BadgeCheck`, `Trash2`, `RotateCcw`, `Download`, `Pencil`, `RefreshCw`, `TriangleAlert`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22, with every API change in their notes): `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 4, 5, 6, 8; ambiguity 10; API ask 6), `people-list.html` and `invite-import.html` (workspace root). Their generators are `../gen/people.py` (`who_cell`, `mpill`, `keycell`, `LEGEND`, `toolbar`, `acts`, `STATUS`, `stale_card`, and the warnings / off / empty states in `build`) and `../gen/invite.py` (`inv_sheet`, `import_review`, `import_done`, and the dialogs in `build`). Their words are the copy.
- **The old UI:** `web/directory.js`:
  - 656–700 (load, off, warnings);
  - 724–830 (`membershipPills`, `keyStatus`, `matchesSearch`, `renderPeopleTable`, `renderStale`);
  - 888–897 (`emailBadge`);
  - 579–603 (`showSecret`);
  - 1283–1438 (invite: `inviteFormHtml`, `fillInvite`, `createUser`, `inviteRuleHtml`, `matchesNewPerson`);
  - 2966–3236 (import);
  - 3280–3282 (`remove-stale`) and 3381 (Discard).

  Also `internal/httpapi/webui_emailverify_test.go` (`TestPeoplePageBadges`).
- **Go:**
  - `internal/httpapi/people.go` (`handleImportReview`, `handleImportApply`, `importReviewPath`);
  - `internal/httpapi/directory.go` (`handleCreateUser`, `createUser`, `settled`, `handleRemoveStale`);
  - `internal/directory/importcsv.go` (`ReviewRow`, `reviewRow`, `checkFieldValues`) and `importcsv_test.go`;
  - `internal/directory/service.go` (`CreateRequest`, `Result`);
  - `internal/httpapi/mcptools_directory.go` (`import_review`, `import_apply`).
- **Contract:** §9.4 (invites), §9.6 (custom fields, delegated permissions, bulk import), §9.7 (`applied` / `why`).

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
  - **Shared keys.** A parity key that has lines in more than one sub-plan (9.0's table) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

These apply to 9a:

- **Who sees what** (hints; the Hub refuses the rest):
  - *Invite* needs `has(r, 'invite')`;
  - *Import CSV* needs admin or any of `edit_details`, `invite` or `remove` (the old `canImport`);
  - the Sign-in column, the Keycloak warning and the Stale Keycloak records card are for admins;
  - the invite sheet's Groups and Advanced are for admins.
- **The list is read, not polled.** It reads `GET /api/directory` on open, after every write, on *Try again* and on window focus. The directory-off state retries every 30 s while visible ("This page tries again in 30 s."), and it is the only poll.
- **The import review is a draft.** While a file is under review, `useLeaveGuard('import', true, 'the import review')` asks before leaving. Cancel asks "Discard this import review?" / "Nothing was changed.", with *Keep reviewing* focused.
- **Setup links from Import and Create are secrets** under the series rule. They aren't in the `['directory']` cache, the URL or `sessionStorage`, and the results view drops them on Done, `pagehide` and unmount.

## Review Focus

1. **A review answer for older edits.** An edit while a re-check is in flight bumps `seq`. The older answer is dropped: it never replaces the rows, never clears "checking your edits…", and never enables *Apply*. *Apply* is enabled only when the latest answer has no issues on a ticked row, nothing is pending, there's no read error, and at least one row is ticked. Pinned in Task 2 and Task 5.
2. **An issue code the UI doesn't know.** A row with `issues: [{field: "team", code: "quota_exceeded", text: "team: too many"}]` shows the server's text under the row and on the `team` cell, counts as a problem, and keeps *Apply* disabled. An issue with an empty or unknown `field` marks the row, not a cell. Pinned in Task 2.
3. **A pre-fill link that asks for too much.** `/people/?action=new&username=zoe&groups=lldap_admin,family,users_nextcloud-family&email=%3Cb%3E` ticks only the groups whose `guarding === false` (never `lldap_admin` or a group with a missing flag). The values go into the inputs as text, and the sheet shows the "Filled in from a link…" note. For a delegate no group is ticked at all. Pinned in Task 4.
4. **A spreadsheet formula in a cell.** A cell `=HYPERLINK("x")` or `@cmd` is shown as the input's value. Download CSV writes it as `"'=HYPERLINK(""x"")"`, every cell quoted, with a BOM and CRLF. The file is named `<name>-reviewed.csv`. Pinned in Task 2.
5. **The setup links after Apply.** The results show each link once in a read-only input (`#pd-inv-<i>`) with *Copy*. After *Done* (`data-act="imp-done"`), `pagehide` or leaving the page, no DOM node, cache entry or storage holds a link, and the list reads the directory again. A failed row shows its error text with "failed", never a link. Pinned in Task 5.

---

### Task 1: Import issues with `{field, code}` (Go, OpenAPI, client)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §9.6, bulk import: `rows[].issues[] {field, code, text}` and the code table below. Docs repo and the Hub copy.
- Modify: `internal/directory/importcsv.go` (`ReviewIssue`, `ReviewRow.Issues`, a `(*ReviewRow).problem` helper used by every `Problems = append` site in `ImportReview`, `reviewRow` and the field-value check), `api/openapi.yaml`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Modify `api/openapi.yaml` for the routes this sub-plan calls, giving each a checked schema and removing `x-portcullis-schema: todo`:
  - `GET /api/directory` (`DirectoryOverview`);
  - `POST /api/directory/users` (`CreateUserRequest` / `CreatedUser`, with `applied` / `why`);
  - `POST /api/directory/import/review` (the multipart and the JSON request; `ImportReview`);
  - `POST /api/directory/import/apply` (`ImportApplyRequest` / `ImportApplyResult`);
  - `DELETE /api/directory/keycloak-stale/{username}`.
- Test: `internal/directory/importcsv_test.go`, `internal/httpapi/openapi_test.go`, `internal/httpapi/mcptools_directory_test.go`.

**Interfaces:**
- Produces:

```go
// ReviewIssue is one problem of a review row in parts (contract §9.6).
type ReviewIssue struct {
	Field string `json:"field"` // "username" | "display_name" | "email" | a custom field name | "" (the row)
	Code  string `json:"code"`  // one of the codes below
	Text  string `json:"text"`  // exactly the matching Problems entry
}
// ReviewRow gains: Issues []ReviewIssue `json:"issues"` (always an array; len == len(Problems), same order).
```

- **The codes** (each site keeps its text byte for byte):

| Code | Field | Today's text |
|---|---|---|
| `required` | username / display_name / email | "username is required", "display_name is required for new users", "email is required for new users" |
| `short_row` | "" | "row is too short (no username column)" |
| `cell_count` | "" | "row has %d cells, header has %d" |
| `duplicate` | username | "duplicate username in file: %s" |
| `cannot_clear` | display_name / email | "cannot clear display_name by import", "cannot clear email by import" |
| `invalid_email` | email | "email must be a valid email address" |
| `too_long` | display_name / the field | "display_name must be at most 128 characters", "field %s: %q is too long (max %d characters)" |
| `single_valued` | the field | "field %s: field is single-valued (got %d values)" |
| `not_allowed_value` | the field | "field %s: %q is not one of the allowed values" |
| `unknown_person` | the field | "field %s: %q is not a known user" |
| `admin_only` | the field | "field %s is admin-only", "… (cannot be emptied by a delegate)" |
| `needs_permission` | "" | the five "… requires the … permission" texts |
| `admin_target` | "" | "only an admin can change %s" |
| `reserved` | username | `reservedMsg(user)` |
| `deleted` | username | "%s was deleted; an admin must re-create it" |

  `checkFieldValues` returns `[]ReviewIssue` (field-local text). The caller prefixes "field <name>: " into `Text` and `Problems`, exactly as today.
- **The client:** `client.ts` exports `DirectoryOverview`, `DirectoryUser`, `ImportReview`, `ImportReviewRow`, `ImportIssue`, `ImportApplyRow`, `ImportApplyResult`, `CreateUserRequest` and `CreatedUser`.

- [ ] **Step 1: Write the failing tests.**
  - `TestImportReviewIssues` (`importcsv_test.go`): every case of `TestImportReviewProblems`, `TestImportReviewDelegateProblemsImproved` and `TestImportReviewClearedRequiredFields` again, asserting `len(Issues) == len(Problems)` and `Issues[i].Text == Problems[i]`, plus the field and code. For example:
    - gina's `gina@example` → `{email, invalid_email}`;
    - city `Rome` → `{city, not_allowed_value, "field city: \"Rome\" is not one of the allowed values"}`;
    - a delegate's row for an admin → `{"" , admin_target}`.
  - `TestImportReviewIssuesAlwaysArray`: a clean row and a `same` row → `issues: []` (never `null`) in the JSON.
  - `TestMCPImportReviewUnchanged` (`mcptools_directory_test.go`): the tool's answer still has `problems` with today's texts.
  - `TestOpenAPIDirectoryList`: `checkSchema` for the five operations above.
- [ ] **Step 2:** Run `go test ./internal/directory/ -run 'ImportReviewIssues' ./internal/httpapi/ -run 'MCPImportReviewUnchanged|OpenAPIDirectoryList'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Every existing `importcsv_test.go` and `webui_*` test stays green unchanged. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): import review issues carry field and code`.

### Task 2: The pure models: list, invite and import

**Files:**
- Create in `ui/apps/people/lib/`: `list.ts`, `invite.ts`, `import.ts`, with tests `list.test.ts`, `invite.test.ts`, `import.test.ts`.

**Interfaces:**
- **`list.ts`:**
  - `matchesSearch(u: DirectoryUser, q: string): boolean`. It does a lowercase substring match over username, display name, email, every field value and group names; `''` matches everyone.
  - `countWords(shown, total, q)`: "7 people", "1 person"; with a query, "0 of 7".
  - `marks(u): {group: string; kind: 'rule' | 'hand' | 'ends' | 'plain'; words: string}[]`. Its words:
    - rule: "through the rule", or "via rule, account created by <x>";
    - hand: "added by hand" plus ": <reason>" for admins, and " · until <date>";
    - ends: "until <date>";
    - plain: "".

    `memberships` wins over `groups`.
  - `signInWords(u): {tone: 'ok' | 'warn' | 'bad' | 'muted'; text: string}[]`, the old `keyStatus` words:
    - `protected === 'service'` → "service account (not in Keycloak)";
    - no `keycloak` → "Keycloak unknown";
    - not imported → "not signed in yet";
    - an error → "Keycloak status unavailable";
    - "<n> passkey(s)" or "no passkey";
    - "disabled in Keycloak";
    - one "pending: <action>" per required action.
  - `emailState(u): 'verified' | 'unverified' | null`. The words are "Verified" / "Not verified".
- **`invite.ts`:**
  - `prefill(q: URLSearchParams, groups: GroupView[], admin: boolean): {username; email; display_name; groups: string[]; fromLink: boolean}`. Only `guarding === false` groups are kept, and none for a non-admin.
  - `matchesNewPerson(expr): boolean`, the old `validRule` + `evalNew`, fail-closed. This is a hint only: the Hub refuses a non-matching pick without a reason.
  - `inviteBody(form): CreateUserRequest`. `onboarding` is `'invite'`, or `'password'` with `generate_password`, `password` (when set) and `require_passkey`. `reasons` holds only the ticked rule groups the person won't match.
  - `inviteProblem(form, groups): {field: string; text: string} | null`:
    - "A username is required";
    - "<g> is rule-based and <u> won't match its rule: adding them by hand needs a reason" (`field: 'reason:<g>'`);
    - "at least 12 characters" for a set password.
- **`import.ts`:**
  - `type ImportState` holds `{file, header, rows, orig, review, tick, tickMissing, show, q, pending, seq, error, results}`. `reduce(s, a)` takes the actions `cell`, `keep`, `addRow`, `tick`, `show`, `q`, `reviewSent`, `reviewAnswer({seq, sentRows, review?, error?})` and `applied`.
  - A `reviewAnswer` whose `seq` or `sentRows` isn't the current one is ignored.
  - `stats(s): {new; changed; missing; same; apply; problems: {user; field: string; text: string}[]}` uses `issues`, never the text.
  - `applyBlockedWhy(s): string`, in order: "checking your edits…", "fix the error above first", "<n> problem(s) to fix first (<first three>; …)", "nothing to apply", or `''`.
  - `buildApply(s, users): ImportApplyRow[]`, the old `buildApply` rule for rule: new rows create with every non-empty file value; changed rows send only the differing values; ticked missing rows become `{user, remove: true}`.
  - `issueWords(i: ImportIssue, fields): string`. Known codes get the mockup's words ("email: not an email address", "city: “Rome” isn't one of Milan, Lyon, Oslo", and "<field>: required" and so on). An unknown code gives `i.text`.
  - `csvCell(v)` / `csvBlob(s)`.

- [ ] **Step 1: Write the failing tests.**
  - `list.test.ts`, `search, count and marks` (zoe isn't in the fixture: "0 of 7"; bob's `family` by rule → `kind: 'rule'`; a hand entry with a reason shows the reason for admins only).
  - `list.test.ts`, `sign-in words` (each `keyStatus` branch, and `webauthn-register` → "pending: webauthn-register").
  - `list.test.ts`, `email badges in words` (`TestPeoplePageBadges`' badge half: verified, unverified, none → `null`).
  - `invite.test.ts`, `a link pre-fills only safe groups` (Review Focus 3).
  - `invite.test.ts`, `rule groups a new person can't match need a reason` (`city is "Milan" or team has "family"` → false; `not (city is "Milan")` → true; an invalid tree → false).
  - `invite.test.ts`, `the body for an invite and for a password`.
  - `import.test.ts`, `stale answers are dropped` (Review Focus 1).
  - `import.test.ts`, `apply is blocked by issues, known or not` (Review Focus 2).
  - `import.test.ts`, `apply rows for new, changed and removed` (the mockup's zoe, bob with City Milan → Lyon and Team family → family|guests, and frank ticked).
  - `import.test.ts`, `csv cells neutralise formulas` (Review Focus 4).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/lib`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): people list, invite and import models`.

### Task 3: The People list, its states and the stale Keycloak records

**Files:**
- Create in `ui/apps/people/components/list/`: `people-list.tsx`, `people-table.tsx`, `list-states.tsx`, `stale-card.tsx`, each with a test.
- Modify: `ui/apps/people/app/people-home.tsx` (it renders `<PeopleList />` after the legacy redirect), `ui/parity-ticks.json`.

**Interfaces:**
- **`<PeopleList query?>`** renders:
  - `<h1>People</h1>` with the status line `STATUS[role]`, for example "7 people · 1 not signed in yet · 1 without a passkey · 1 stale Keycloak record" for an admin. For a delegate it lists what they can do ("you can invite people, edit their details and help them sign in"), from `useRoles()`.
  - the actions: *Invite* (`data-act="invite-open"`, `UserPlus`) and *Import CSV* (`data-act="import-pick"`, `Upload`, a hidden `<input type="file" accept=".csv,text/csv">`). Both are `<Button write>` and follow the role rule.
  - the warnings (`.pd-warnings`), one `role="note"` warn line per `keycloak_error` (admins), `invites_error` and `fields_error`, in the mockup's words, with the server's detail in `<code>`;
  - the toolbar: `<label class="sr-only" for="pd-search">Search people</label>`, `<Input id="pd-search" type="search" placeholder="Search name, email, field or group">` and the count (`pd-people-count`);
  - `<PeopleTable>`, then the legend ("through the group's rule", "added by hand", "membership ends", "Open a person for their page");
  - `<StaleCard>` for admins with stale records and no query.
- **`<PeopleTable users fields admin me>`** is a `DataTable`:
  - the columns are Person, one per shown field, Groups, and Sign-in (admins only);
  - each row is `data-user="<u>"`. A click anywhere on the row and the name button (`data-act="open-user"`, `data-user`) both go to `personHref(u)`;
  - the tags "you" and "admin" are text;
  - the email is followed by its `data-email-state="verified|unverified"` badge in words;
  - a manager value links to `personHref`;
  - marks are an icon plus an `sr-only` word, and each group is a `groupHref` link;
  - no match → "Nobody matches “<q>”." (the query as text).

  Below `md` it renders one card per person (the mockup's `people_cards`), with every column in words.
- **`<ListStates>`:**
  - **off** (`!available`, or the read failed): "The directory is temporarily unavailable" with the reason in `<code>`, "This page tries again in 30 s." and *Try again*. Any role. Polled every 30 s while visible.
  - **empty:** "No people yet" / "Invite the first person: they get a one-time link and register a passkey." and *Invite* (for those who may).
  - **loading:** skeleton rows.
- **`<StaleCard>`** ("Stale Keycloak records", with the mockup's sub line) has one row per `stale_keycloak` entry: the username, the id in `<Mono>`, the reason, and *Remove…* (`data-act="remove-stale"`, `data-user`). The click opens `typedConfirm`:
  - title "Remove the stale Keycloak copy of <u>?";
  - body "LLDAP no longer has **<u>**. This deletes only the Keycloak copy; nothing else changes.";
  - typed value `<u>`;
  - *Cancel* focused, and the red "Remove the copy".

  It sends `DELETE /api/directory/keycloak-stale/<enc u>` `{confirm: u}`. The toast is "Removed the Keycloak copy of <u>", and the directory is read again. A refusal shows inline in the dialog.

- [ ] **Step 1: Write the failing tests.**
  - `people-list.test.tsx`, `what each role sees` (bob: no actions, no Sign-in column, no stale card; dana: Invite and Import CSV; alice: all of it, with the status line in the mockup's words).
  - `people-list.test.tsx`, `search filters and counts` (`#pd-search` with `zoe` → "Nobody matches “zoe”." and "0 of 7").
  - `people-table.test.tsx`, `rows open the person; data-act and data-user hooks` (`data-act="open-user"`, `data-user="bob"`, the row's `data-user`, and a click → `/people/?name=bob`; a name `<b>x` is text).
  - `people-table.test.tsx`, `marks are icon plus word, with a legend` (no mark relies on colour; each `sr-only` word is present).
  - `people-table.test.tsx`, `email badges` (`TestPeoplePageBadges`: "Verified" with `data-email-state="verified"`, "Not verified" with `"unverified"`, none without an email).
  - `list-states.test.tsx`, `warnings, off with a 30 s retry, empty` (fake timers: two reads 30 s apart while visible, none while hidden).
  - `stale-card.test.tsx`, `typed removal; Cancel sends nothing` (Remove stays disabled at `oldt`, `oldtom` enables it, and the body is `{confirm: 'oldtom'}`).
  - Every component passes vitest-axe. While impersonating, Invite, Import CSV and Remove… are disabled with `READ_ONLY_REASON`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/list`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the list, search, open-user, data-act, data-user, badge and stale lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): People list with roles, marks, warnings, states and stale Keycloak records`.

### Task 4: The Invite sheet, Create, and the shown-once link or password

**Files:**
- Create in `ui/apps/people/components/invite/`: `invite-sheet.tsx`, `invite-groups.tsx`, `invite-advanced.tsx`, `created.tsx`, each with a test.
- Modify: `ui/apps/people/app/people/route.tsx` (the `invite` entry only: `<PeopleList query={query} />`, which opens the sheet when `action=new`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<InviteSheet open onClose prefill?>`** is a Sheet titled "Invite someone", with the sub line "A new account and a one-time link". It is full screen below `md`. Its fields are Username (`#nu-username`, autofocused), Email (`#nu-email`, `type="email"`) and Display name (`#nu-display`). With `prefill.fromLink` it shows the info note "Filled in from a link (an AI tool's invite form). Check it before you create the account. Only groups that grant no extra rights can be ticked from a link."
- **`<InviteGroups>`** (admins only) shows "Groups" with one checkbox per group (`name="nu-group"`, `data-on="inv-group"`, and `data-rule="1"` on rule-based ones), with the tags "rule-based" and "admin" as text.
  - `lldap_admin`'s line says "Administrator group: the person is onboarded from the server (`./portcullis invite`), not with a link."
  - A ticked rule group shows its box (`.pd-inv-rule`, `data-rg="<g>"`) with the rule text in `<code>`, then one of:
    - "they match the rule: nothing else needed.";
    - "They won't match the rule (a new account has no details yet), so they are added by hand." and a required Reason input (`data-reason-for="<g>"`, `maxlength="500"`).

    Then `adds_blocked` as warn text when set.
  - The note under it is "The new person gets a one-time invite link: …".
- **`<InviteAdvanced>`** (admins only):
  - **Password off** (`dir.password_on === false`): it renders only `<p data-pw-onboard-off>` with the lock icon and "Onboarding with a password isn't offered: the Password sign-in method is off (Hub → Settings → Sign-in)."
  - **Password on:** "Advanced", with the checkbox `#nu-use-password` "Onboard with a password instead of an invite link". When it's ticked, it shows:
    - the radios "Generate a strong password (shown once)" / "Set one";
    - `#nu-password` (`type="password"`, `autocomplete="new-password"`, "at least 12 characters"), enabled only for "Set one";
    - `#nu-require-passkey` "Require passkey registration at first sign-in" (checked).
- **Delegates** see the fields and "The new person gets a one-time invite link and no groups. Rule-based groups add them once their details match (fill them in after the invite)."
- **Create and invite** (`data-act="invite-create"`, `<Button write>`):
  - `inviteProblem` first, shown inline on its field;
  - then `POST /api/directory/users` `inviteBody(…)`, as a mutation with `gcTime: 0`;
  - a refusal with `field` (for example "zoe is taken: pick another username") shows under that field, and any other refusal at the sheet's foot;
  - on success: close the sheet, toast "<u> created", hand `{title, value, meta}` to 9.0's shown-once flash for `<u>` (see "Not in this plan"), and go to `personHref(u)`.

  The flash entries:
  - an invite → "One-time invite link for <u>: send it to them now" / the URL / "Expires <dateTime>. It works once and replaces any earlier invite. It won't be shown again.";
  - `server_invite` → "<u> is an administrator: onboard or recover them on the server" / the command / "Administrators get their invite link on the server, not through the Hub. Run this command there.";
  - a password → "Password for <u>: copy it now" / the password / "It won't be shown again." (plus " <u> registers a passkey at first sign-in." with `require_passkey`).

  `applied === false` adds the note "saved, not applied yet: <why>" (text), and each of `warnings` adds its own line.
- The `password` and `#nu-password` values are cleared when the sheet closes and on `pagehide`. They are never put in the URL or the cache.

- [ ] **Step 1: Write the failing tests.**
  - `invite-sheet.test.tsx`, `fields, prefill note, and the link's safe groups` (Review Focus 3, with `#nu-username`, `#nu-email` and `#nu-display`).
  - `invite-groups.test.tsx`, `a ticked rule group shows its rule and the reason` (`data-on="inv-group"`, `data-rule="1"`, `data-rg="users_nextcloud-family"`, `data-reason-for`; with no reason, Create shows "users_nextcloud-family is rule-based and zoe won't match its rule: adding them by hand needs a reason" on the reason input and sends nothing).
  - `invite-advanced.test.tsx`, `password on: generate or set; off: the note` (`#nu-use-password`, `#nu-password` disabled for Generate, `#nu-require-passkey` checked; `data-pw-onboard-off` with Password off and none of the three inputs).
  - `invite-sheet.test.tsx`, `create: the body, a field refusal, success hands the secret on` (`{username: 'zoe', email: 'zoe@example.org', display_name: 'Zoe Park', groups: ['mail_users', 'users_nextcloud-family'], reasons: {'users_nextcloud-family': 'joins the family Nextcloud'}, onboarding: 'invite'}`; a 409 with `field: username` lands under `#nu-username`; on success the flash holds the link, and the TanStack cache holds no `invite.url`).
  - `invite-sheet.test.tsx`, `delegates get no groups`.
  - `created.test.tsx`, `invite, server command and password words`.
  - Every component passes vitest-axe, and while impersonating Create is disabled with `READ_ONLY_REASON`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/invite`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the invite lines.
- [ ] **Step 6: Commit** `feat(ui): Invite sheet with groups, reasons, password onboarding and the shown-once result`.

### Task 5: Import CSV: upload, review grid and row cards, Apply, results, Discard, Download

**Files:**
- Create in `ui/apps/people/components/import/`: `import-review.tsx`, `review-grid.tsx`, `review-cards.tsx`, `edit-row-sheet.tsx`, `import-footer.tsx`, `import-results.tsx`, each with a test.
- Modify: `ui/apps/people/components/list/people-list.tsx` (`?import=1` swaps the list for `<ImportReview>`), `ui/parity-ticks.json`.

**Interfaces:**
- **Upload.** *Import CSV* picks one file. Over 5 MB it shows "CSV file too large (max 5 MB)" inline and sends nothing. Otherwise it POSTs `multipart/form-data` (`file`) to `/api/directory/import/review`, with no JSON content type (the one exception), and replaces the URL with `/?import=1`. A refusal shows inline under the actions.
- **`<ImportReview>`** has:
  - the breadcrumb "People › Import";
  - the heading "Import review: <file>" (`<Mono>`);
  - the status "1 new · 2 changed · 1 not in file · 3 unchanged (hidden)";
  - the intro paragraph verbatim;
  - "Ignored columns (not a field): <cols>" (warn) and the read error (`role="alert"`);
  - the "Show rows" group, with four checkboxes (`data-on="imp-show"`, values `new`, `changed`, `missing`, `same`; unchanged starts off) and the filter (`<label class="sr-only" for="pd-imp-q">Filter rows</label>`, `#pd-imp-q`, `data-on="imp-q"`).

  Then the grid (`md` and up) or the cards (below `md`), then *+ add row* (`data-act="imp-add"`) and *Download CSV* (`data-act="imp-download"`), then "Effect on rule-based groups:" (`aria-live="polite"`: "<g> +a −r" with the words in `sr-only`, "recomputing…" while pending, "no change"), then `<ImportFooter>`.
- **`<ReviewGrid>`** is a table with one row per shown review row (at most 500; past that, "<n> more rows: narrow the filter to see them."):
  - a tick (`data-on="imp-tick"`, `data-key="<i>"` or `"m:<user>"`, `aria-label` "Apply <u>" / "Remove <u>");
  - the username cell, then the Status words: "new · gets a setup link", "changed", or "not in file", plus " · will be removed" when ticked;
  - one cell input per column (`data-on="imp-cell"`, `aria-label="Row <n> <col>"`). A person field gets 9.0's `<PickInput kind="person">`, and a list field gets `list="pd-dl-<field>"` with one `<datalist id="pd-dl-<field>">` per list field;
  - a changed cell shows the current value struck through ("current value", in `sr-only` too) and ↺ (`data-act="imp-keep"`, `aria-label="Keep the current <col> of <u>"`);
  - an edited cell shows "(edited; file said <x>)" or "(kept current; file said <x>)";
  - a cell with an issue gets `aria-invalid` and the issue words. Under the row, a problem row holds each `issueWords` line, with ⚠ `aria-hidden` and the word "Problem:" in `sr-only`;
  - a missing row shows "tick to remove this person (<display name>)".

  Each edit dispatches `cell`. 400 ms after the last edit, it POSTs `/api/directory/import/review` `{header, rows}` (JSON), and the answer goes through `reviewAnswer`.
- **`<ReviewCards>`** (below `md`) has one card per row: the user, a status tag in words ("new", "changed", "<n> problems", "not in file"), a summary line ("City ~~Milan~~ → Lyon · Team ~~family~~ → family|guests"), one "⚠ <issueWords>" line per issue, and *Edit row…* (*Fix…* when it has issues). A missing row has the "Remove <u>" checkbox instead.
- **`<EditRowSheet row>`** puts the same cell inputs, ↺ and issue words into a full-screen sheet, one labelled input per column, with the issues written under their own field (`issue.field`). *Done* closes it (edits are already dispatched).
- **`<ImportFooter>`** (sticky):
  - *Apply <n> change(s)* (`data-act="imp-apply"`, `<Button write>`), disabled with `aria-disabled` whenever `applyBlockedWhy` isn't `''`, with the reason beside it (`role="status"`);
  - *Cancel* (`data-act="imp-cancel"`).
  - **Apply with removals:** `confirm({title: 'Apply also removes <n> person/people?', body: 'Apply also removes <names, first 10, then …> from LLDAP and Keycloak. This can't be undone.', confirmLabel: 'Apply and remove <n>', danger: true})`, with Cancel focused, then `POST /api/directory/import/apply {rows: buildApply(…)}` (`gcTime: 0`).
  - **Apply without removals** sends at once.
  - The toast is "<ok> of <n> rows applied" on full success; anything else shows the results.
  - **Cancel:** `confirm({title: 'Discard this import review?', body: 'Nothing was changed.', cancelLabel: 'Keep reviewing', confirmLabel: 'Discard'})`, then back to `/`.
- **`<ImportResults results>`** has "Import applied: <file>", "Rows were applied one at a time", and the warn note "Copy the setup links now: they won't be shown again." Then a table (cards below `md`), with Person, Result ("done" / "failed" with the error text) and Setup link. The link is a read-only `<Input id="pd-inv-<i>">` with `<label class="sr-only">Invite link for <u></label>`, *Copy* (`data-act="copy-input"`, `data-input="pd-inv-<i>"`) and "expires <dateTime>". *Done* (`data-act="imp-done"`) drops the results, reads the directory again and replaces the URL with `/`. `pagehide` and unmount drop them too (Review Focus 5).
- **Download CSV** uses `csvBlob(state)` and an object URL that is revoked on the next tick. It is named `<file minus .csv>-reviewed.csv`.

- [ ] **Step 1: Write the failing tests.**
  - `import-review.test.tsx`, `upload, the counts, ignored columns, filters` (a 6 MB file → the inline refusal and no request; the mockup's fixture → "1 new · 2 changed · 1 not in file · 3 unchanged (hidden)", "Ignored columns (not a field): shoe_size"; `#pd-imp-q` `bo` → only bob; unticking `changed` hides bob and gina).
  - `review-grid.test.tsx`, `ticks, edits, keep current, datalists` (`data-key="0"`, `data-key="m:frank"`; an edit to bob's City → "(edited; file said Lyon)"; ↺ → the current value and "(kept current; …)"; `#pd-dl-city` lists Milan, Lyon, Oslo).
  - `review-grid.test.tsx`, `issues mark their cell by field` (gina's email and city cells are `aria-invalid`; the problem row reads "email: not an email address", "city: “Rome” isn't one of Milan, Lyon, Oslo").
  - `import-footer.test.tsx`, `apply blocked with the reason; a stale answer never enables it` (Review Focus 1: "2 problems to fix first (…)", then "checking your edits…" after an edit, with fake timers at 400 ms).
  - `import-footer.test.tsx`, `apply with a removal asks first` (the confirm's words; Cancel sends nothing; approve sends `{rows: [..., {user: 'frank', remove: true}]}`).
  - `import-footer.test.tsx`, `cancel asks to discard` (Keep reviewing is focused and keeps the review).
  - `review-cards.test.tsx`, `phone cards with Edit row and per-field issues` (the edit-row sheet's email input carries the email issue).
  - `import-results.test.tsx`, `links once with Copy, dropped on Done and pagehide` (Review Focus 5: `#pd-inv-0`, `data-input="pd-inv-0"`, `data-act="copy-input"` writes the URL to a clipboard spy; frank's "failed" with his error text; after Done, no `input[readonly]` holds the URL and the `['directory']` query is invalidated).
  - `import-review.test.tsx`, `download neutralises formulas` (Review Focus 4, through a `URL.createObjectURL` spy).
  - Every component passes vitest-axe. While impersonating, Apply and + add row are disabled and the review still reads.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/import`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the import lines.
- [ ] **Step 6: Commit** `feat(ui): Import CSV review grid, phone row cards, apply, results and download`.

### Task 6: Playwright suite for the list, Invite and Import, and the parity check

**Files:**
- Create: `ui/e2e/people-list.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (adds the exported `routeList(page, scenario)` only).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data (bob, carl, dana, frank, gina, mia and root; fields Manager, City and Team; `oldtom` stale):
  - `_api_directory.json`, `_api_directory_warnings.json`, `_api_directory_off.json`, `_api_directory_empty.json`;
  - `_api_directory_import_review.json` (zoe new, bob changed, gina with two issues, frank missing, and `shoe_size` ignored);
  - `_api_directory_import_apply.json` (zoe with an invite, bob done, frank failed).
- Modify: `ui/parity-ticks.json`.

**Interfaces:** `routeList(page, scenario: 'base' | 'warnings' | 'off' | 'empty' | 'import' | 'impersonating')` follows 9.0's `routePeople` pattern. Every non-loopback request is aborted.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `list by role`: bob, dana and alice see what the mockups draw. At 390 the list is cards, and a tap opens `/people/?name=bob`.
  - `search`: `#pd-search` `zoe` → "Nobody matches “zoe”." and "0 of 7".
  - `states`: the three warnings; off with *Try again*; empty with *Invite*.
  - `stale`: Remove… → the typed dialog with Cancel focused; `oldtom` → the DELETE, then the row is gone.
  - `invite`: `/people/?action=new&username=zoe&groups=lldap_admin,family` opens the sheet pre-filled with only `family` ticked. Create (stubbed) lands on `/people/?name=zoe`, and the request body holds no URL of the answer. At 390 the sheet is full screen.
  - `import`: pick a CSV; the grid at 1440 and the cards at 390; Apply is disabled with "2 problems to fix first"; untick gina → Apply 2 changes; tick frank → the removal dialog → the results with zoe's link; Done → the list. No horizontal scroll at 390, and the grid scrolls inside its own wrapper at 1440.
  - `impersonating`: Invite, Import CSV and Remove… are disabled with the reason; the list still reads.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-list.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and `routeList`.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's 42 lines ticked.
- [ ] **Step 6: Commit** `test(ui): People list, Invite and Import Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (9a: 42 lines)

Keys are `people.<domain> (Plan 9) | <item>`. Paths are under `ui/apps/people/` unless they say otherwise. "e2e" means `ui/e2e/people-list.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestPeoplePageBadges` (the badge half; the panel half is 9b's `TestVerifiedEmailPanelJS`) | 3 | `components/list/people-table.test.tsx::email badges` |
| hook `data-act` (directory.js:777 and mysignin.js:13, one key); hook `data-user` (directory.js:798 and mysignin.js:13, one key); value `data-act="open-user"` | 3 | `components/list/people-table.test.tsx::rows open the person; data-act and data-user hooks` |
| values `data-act="invite-open"`, `data-act="import-pick"` | 3 | `components/list/people-list.test.tsx::what each role sees` |
| value `data-act="remove-stale"` | 3 | `components/list/stale-card.test.tsx::typed removal; Cancel sends nothing` |
| id `#pd-search` | 3 | `components/list/people-list.test.tsx::search filters and counts` |
| ids `#nu-username`, `#nu-email`, `#nu-display` | 4 | `components/invite/invite-sheet.test.tsx::fields, prefill note, and the link's safe groups` |
| hooks `data-on`, `data-rule`, `data-rg`, `data-reason-for`; values `data-on="inv-group"`, `data-rule="1"` | 4 | `components/invite/invite-groups.test.tsx::a ticked rule group shows its rule and the reason` |
| ids `#nu-use-password`, `#nu-password`, `#nu-require-passkey`; hook `data-pw-onboard-off` | 4 | `components/invite/invite-advanced.test.tsx::password on: generate or set; off: the note` |
| value `data-act="invite-create"` | 4 | `components/invite/invite-sheet.test.tsx::create: the body, a field refusal, success hands the secret on` |
| values `data-on="imp-show"`, `data-on="imp-q"`; id `#pd-imp-q` | 5 | `components/import/import-review.test.tsx::upload, the counts, ignored columns, filters` |
| hook `data-key`; values `data-on="imp-tick"`, `data-on="imp-cell"`, `data-act="imp-keep"`, `data-act="imp-add"`; id `#pd-dl-` | 5 | `components/import/review-grid.test.tsx::ticks, edits, keep current, datalists` |
| value `data-act="imp-download"` | 5 | `components/import/import-review.test.tsx::download neutralises formulas` |
| value `data-act="imp-apply"`; confirm `'Apply also REMOVES ' + plural(removing.length, 'person', 'people') + ' (' + re…` | 5 | `components/import/import-footer.test.tsx::apply with a removal asks first` |
| value `data-act="imp-cancel"`; confirm `'Discard this import review? Nothing was changed.'` | 5 | `components/import/import-footer.test.tsx::cancel asks to discard` |
| id `#pd-inv-`; hook `data-input`; values `data-act="copy-input"`, `data-act="imp-done"` | 5 | `components/import/import-results.test.tsx::links once with Copy, dropped on Done and pagehide` |

The e2e `people-list.spec.ts` runs every row above end to end.

**Lines (ui-parity.md @ `ef572105`):** 1400, 1457–1462, 1503–1516, 1602–1618, 1625, 1638, 1718–1719.

## Done when

- Tasks 1–6 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's 42 lines ticked.
- `TestOpenAPISchemaTodoCount` logs five fewer `todo` operations (the five routes of Task 1), and no route is added.
- With `HUB_DEV=1 HUB_UI=next`, people.<domain>'s `/` shows the list for bob, dana and alice, with Invite and Import working end to end on the fixture Hub, in three engines, two viewports and both themes.

## Not in this plan

- **The person page that opens after Create** (`/people/?name=<u>`) is 9b's. So is drawing the shown-once box and the "saved, not applied yet" note at its top: 9b reads 9.0's shown-once flash with `takeShownOnce(name)`.
- The person-side email verify panel (`TestVerifiedEmailPanelJS`), edit details and the Sign-in actions: 9b.
- A server-side "would a new person match this rule" answer. The invite sheet keeps the old client check as a hint, and the Hub refuses a pick without a reason.
