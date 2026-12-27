# Next.js UI — Plan 9c: Groups, group pages and the rule editor (people.<domain>) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/groups/` and `/groups/?name=…` on people.<domain>.

The list has the search and, for admins, New group.

A group's page has:
- the header, the rule line and the any-field switch;
- People, with each row's state as an icon plus a word and a legend: rule, added by hand, kept out, ending and pending. Each row has its actions: Keep out, Change end, Remove and Let back in;
- Add people, with amber "pending: press Add" chips and a leave guard;
- the "saved, not applied yet" and "adds blocked" notes;
- Used by, with the delete impact and Delete group (typed);
- History;
- the Mail list card.

Also build the rule editor (blocks ⇄ text, a live preview, suggestions, and the parse error underlined over its whole span), Edit rule…, Make manual… and Make rule-based… (write, review, apply; a 409 asks to review again).

On the Go side:
- a rule parse error keeps `column` and gains `end`;
- the group mail list's two routes, `GET /api/mail/settings` and `PUT …/mail-list`, are also served on the people listener, for administrators only (user ruling 2026-12-22; Task 2).

Tick this sub-plan's 75 lines.

**Starts after 9.0 and 9b are merged.** 9c uses 9b's structured history (`<DirHistory>`) and its `applied: false` reason codes. It doesn't touch 9a, 9d, 9e, 9f or 9g, and it replaces only the `/groups/` page.

| Sub-plan | File | Starts after |
|---|---|---|
| 9.0 | `2026-12-22-nextjs-ui-people-shell.md` | Plans 1–8 |
| 9b | `2026-12-22-nextjs-ui-people-person.md` | 9.0 |
| **9c** | `2026-12-22-nextjs-ui-people-groups.md` (this) | 9b |

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useSession`, `useCanWrite`, `READ_ONLY_REASON`, `Button write`, `Sheet`, `Dialog`, `Input`, `Mono`, `EmptyState`, `DataTable` (with `renderCard`), `toast`, `useQueryParam`, `expectNoA11yViolations`, `expectNoHorizontalScroll`.
- **Plan 2:** `confirm` / `typedConfirm` (`onApprove`, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `parity-ticks.json`, the e2e `routeX` pattern.
- **Plan 3:** 3b's `<LeaveGuardProvider>` / `useLeaveGuard(key, dirty, name)`; 3c's `ApiError.field` / `code`.
- **Plan 4:** `useHubTime` (`zone`, `dateTime`), `session.time_zone`.
- **Plan 7.0:** `X-Portcullis-Error-Kind` / `-By`, `ApiError.by`.
- **9.0:**
  - `useRoles()` / `has()`, `groupHref`, `personHref`, `hubHref`, `hubLinkProps`;
  - `<PickInput kind="person">` / `pickMatches` / `pickProblem`, `usePeopleFresh` (unused here: no group action takes a fresh sign-in);
  - the `data-panel="groups"` page root, `ui/e2e/people-fixtures.ts` (`routePeople`).
- **9.0:** `useDirectory()` / `invalidateDirectory(qc)` (`DIRECTORY_KEY = ['directory']`) and `peopleRefHref`, from `@portcullis/ui`.
- **9b:** `<DirHistory>`, `historyWords`, `appliedNote`, `AppliedReason`, and its person-mail test `person/mail-card.test.tsx::addresses, aliases for admins, rows by state, Revoke asks; only the person creates` (cited by the `TestDirectoryMailSections` tick).

### From 9b

These are the names 9b's plan defines, and 9c uses them as they are.

```ts

// ui/apps/people/lib/history.ts + components/history/dir-history.tsx (9b)
type HistoryEntry = { time: string; action: string; kind: string; subject?: string; group?: string;
  until?: string | null; reason?: string; result: 'ok' | 'refused' | 'error'; actor: string; via?: string; client?: string; error?: string };
function historyWords(e: HistoryEntry, scope: { group: string } | { user: string }): string; // the old historyWords / syncWords words
// Reads GET /api/directory/audit?group=<g> (or ?user=); drops group.convert_preview;
// "Nothing yet."; the Refresh button data-act="gp-hist-reload" (9b's line).
function DirHistory(props: { scope: { group: string } | { user: string }; headingId: string; title: string; sub: string }): JSX.Element;

// ui/apps/people/lib/applied.ts (9b): the "saved, not applied yet" note from {applied:false, why, why_code}.
type AppliedReason = 'pending_sync' | 'ldap_down' | 'timed_out' | 'request_gone' | 'no_store' | 'refused' | 'eval_error' | 'group_problems';
// An unknown why_code gets the lead "Saved, not applied yet:", and the Hub's why follows as text.
function appliedNote(res: { applied: boolean; why?: string; why_code?: string }): { tone: 'warn' | 'info'; text: string } | undefined;
```

`values.from` as a list is 9b's: the only reader is the person page's Values card. The group page has no `values.from` reader, and "Used by" reads `GET …/uses`, which is unchanged.

**Architecture:**
- **Go:**
  - `rules.ErrorSpan(err) (col, end int)`. The parse answers (`ruleBody.parse` in `internal/httpapi/people.go`) add `"end"` next to `"column"`.
  - The existing `GET /api/mail/settings` and `PUT /api/directory/groups/{group}/mail-list` are also registered on the people listener (Task 2), with the same handlers and the same admin check. There's no new read.
- **UI:**
  - pure models in `ui/apps/people/lib/groups/`: `rows.ts` (the row states), `picks.ts` (the staged picks and their words), `impact.ts` (`deleteWhat`, `anyFieldOffText`, `suspendRemovals`), `until.ts` (Hub-zone `datetime-local` ⇄ ISO);
  - the rule model in `ui/apps/people/lib/rules/` (`tree.ts`, `suggest.ts`, `span.ts`);
  - components in `ui/apps/people/components/groups/` and `components/rule-editor/`;
  - the page `ui/apps/people/app/groups/page.tsx`, which renders `<GroupsList>` without `?name=` and `<GroupPage name>` with it.
  - Every read is fetched on open and refetched after each write (`invalidateDirectory`, and the group's `uses` / history / mail-list keys). There is no polling, as the old tab had none.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Icons are lucide (`Zap` rule, `Hand` added by hand, `Ban` kept out, `Hourglass` ending, `Clock` pending, `TriangleAlert` not explained, `Lock` protected, `Users`, `Link`, `History`, `Mail`, `Trash2`, `Undo2`, `Shield`, `Code`, `LayoutGrid`, `Pause`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22, with every API change in their notes): `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 4–7, ambiguity 11, API asks 1, 2, 5, 7) and `groups.html` (workspace root). The generator `../gen/groups.py` names the parts:
  - `glist`, `rule_page`, `RROWS` (every row state and its words), `manual_page`, `add_people`, `anyfield`, `uses_card`, `mail_list_card`, `ghist`;
  - `keepout_dlg`, `end_dlg`, `DLGS` (each old `confirm()` as a dialog, with its title, text and button), `delete_dlg`;
  - `blocks`, `textmode`, `rule_sheet`, `convert_sheet`.

  `../gen/pdata.py` holds `GROUPS`. Their words are the copy.
- **The old UI:** `web/directory.js` 1414–1440 (`validRule`, `evalNew`), 1517–1870 (`COND_OPS`, the tree helpers, `RuleEditor`), 1994–2430 (groups, rows, picks, keep out, end), 2480–2605 (`usesHtml`, `deleteWhat`), 2606–2703 (rule save, convert), 3283–3350 (the group cases of `onClick`) and 3424–3437 (New group). Tests: `internal/httpapi/webui_anyfield_test.go`, `webui_pending_test.go`, `webui_mail_test.go` (`TestDirectoryMailSections`).
- **Go:** `internal/httpapi/directory.go` (the group routes), `people.go` (`ruleBody.parse`, `handleRulePreview`, `handleSetGroupRule`, convert, exceptions, expiry, `handleGroupUses`), `mail.go` (`handleSetGroupList`, `registerMailAdmin`), `internal/rules/parse.go` (`parseError`, `parseErrorFor`, `ErrorColumn`), `internal/rules/parse_test.go` (`TestParseErrorColumns`), `internal/httpapi/people_test.go` (`TestPeopleListenerHasNoAppRoutes`).
- **Contract:** §9.6 (fields, rules, any-field), §9.7 (the groups and rules API), §19.9 (`GET /api/mail/settings`, `PUT /api/directory/groups/{group}/mail-list`), §5.1 (the people listener's routes).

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
  - No fresh sign-in starts while impersonating. `usePeopleFresh()` refuses before any popup, and the Hub refuses an impersonated proof with kind `impersonating`.
  - Impersonation refusals are codes. The UI writes the reason inline from the code, never by parsing the text.
- **Secrets.** These are shown once and are never logged, cached or kept:
  - setup links;
  - passwords (reset, file-share, mail, browser-certificate);
  - VPN configs and private keys;
  - PEM bundles.

  They never appear on argv, in logs, in the audit, in error texts, in URLs, in `localStorage` / `sessionStorage`, in the TanStack cache (a mutation's result is read once, with `gcTime: 0`), or in CI output. They live only in the dialog's React state. Done, Esc, closing and `pagehide` drop them, and no DOM node holds one afterwards.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim. Never "enrol" or "enroll" in people-facing text: say "add" (`TestNoEnrollWording`).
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
  - The shipped font subsets include the Arrows block U+2190–21FF (notes ambiguity 6).
- **Forms open in sheets** (full screen below `md`). **Tables become stacked cards below `md`**, with every row action visible (no hover-only actions).
- **Hooks.** Every `data-*` hook and id of a ticked parity line stays on its equivalent element.
- **Server text is text.** Names, reasons, details, labels, history entries and errors are text nodes. A link from server data is drawn only for an `https:` URL (`http:` only on a plain-http page) or a path the app builds itself.
- **Parity.**
  - A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR.
  - Line refs are to `docs/superpowers/ui-parity.md` as of commit `ef572105`. Its people block is unchanged since `71597883`.
  - **Shared keys.** A parity key that has lines in more than one sub-plan (9.0's table) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

These lines are 9c's own:
- **Admins only for every group write.** The server already refuses delegates and others. The UI draws the writes only when `useRoles().admin`. Bob and dana see the list read-only, with "Admins manage groups. A group's page shows who is in it.", and on a group's page names only (`peopleRows`' non-admin rule: no tags, states or actions, and no Used by, History, Mail list or Add people).
- **Dates you type are in the Hub's zone.** The `datetime-local` inputs (Until, Ends at) are read and written in `session.time_zone` through `until.ts`, and their labels name it: "(optional, your time: Europe/Rome)". An empty Until sends `null` (no end).
- **No client-side guess decides membership.** The row states come from `GET /api/directory`'s `members`, `matches`, `exceptions` and `expiry`, as the old `ruleRows` / `manualRows` read them. The live preview's match list comes from `POST /api/directory/rules/preview`.

## Review Focus

1. **Picks left behind.** With `frank` staged on `users_nextcloud-family`, leaving through the sidebar, a breadcrumb, a person link, the browser's Back or another group's link asks "Leave without adding frank?" / "frank is picked but not added to users_nextcloud-family yet." with *Stay* focused. *Stay* keeps the page, the chip and the URL. *Leave without adding* drops the picks and goes. A reload or closing the tab triggers the browser's own prompt (`beforeunload`). Moving within the same group's page never asks. Pinned in Task 5.
2. **A parse error over multi-byte text.** For the rule `city is "Mílan" or team in ("family", "gue`, the API's byte `column` / `end` map to string indices (`byteColToIndex`). The underline covers exactly the unterminated string `"gue`. An `end` beyond the text clamps to its end, and a missing `end` underlines one character at `column`. Save stays off while the text has an error. Pinned in Tasks 1 and 7.
3. **The convert review goes stale.** A Make rule-based… whose apply answers 409 shows "The group or the people changed since you reviewed it: review again." inside the sheet. It re-runs the preview, and the ticks are kept for the people still listed. Nothing is applied until a new *Make rule-based* click. Pinned in Task 7.
4. **Hostile names and reasons.** A group `x"><img src=x>`, a user `<b>bob</b>`, a kept-out reason `</span><script>` and a mail-list address with markup render as text on the list, the page, the dialogs and the chips. `groupHref` encodes the name. Pinned in Tasks 4 and 5.
5. **A mail list the people listener can't read.** If `GET /api/mail/settings` answers 403 or 404, 503 or a network error, or says `mail` isn't `on` or `kubernetes: true`, the Mail list card isn't drawn and nothing else on the page changes. A 409 on save (an address conflict) shows the Hub's text inline in the card, never as an `alert()` or a toast. Pinned in Tasks 2 and 6.

---

### Task 1: The rule parse error's span: `end` next to `column` (Go)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §9.7. The rule error answer `{"error", "column", "end"}` documents `end`: the 1-based byte column just after the offending span, with `column < end ≤ len(text) + 1`. The docs repo and the Hub copy.
- Modify: `internal/rules/parse.go` (`parseError.end`, `ErrorSpan`), `internal/httpapi/people.go` (`ruleBody.parse`: both the text and the expr branches), `api/openapi.yaml` (`RuleParseError`, on `POST /api/directory/rules/preview`, `PUT …/rule`, `POST …/convert-preview` and `POST …/convert`), `ui/packages/api/src/{schema.d.ts,client.ts}` (`RuleParseError`).
- Test: `internal/rules/parse_test.go`, `internal/httpapi/people_rules_test.go` (new, or the existing rule-preview test file).

**Interfaces:**
- Produces:

```go
// parseError gains end: the 1-based byte column just after the span the error names.
//   an unexpected token: the token's end;
//   an unterminated string: len(text)+1 (from its opening quote to the end);
//   an invalid escape: the two bytes of the escape;
//   end of input: len(text)+1 (and col == end-1 is allowed to equal len(text)+1 only for an empty text: then end = 2).
// ErrorColumn is unchanged. ErrorSpan returns (0, 0) when err isn't a parse error.
func ErrorSpan(err error) (col, end int)
// ruleBody.parse's 400 bodies: {"error": err.Error(), "column": col, "end": end};
// the expr branch keeps {"column": 0} and sends "end": 0.
```

- **The client.** `RuleParseError = {error: string; column: number; end: number}`. Plan 1's `unwrap` already keeps JSON error bodies; `client.ts` exports `ruleErrorOf(err: unknown): {message: string; column: number; end: number} | null`. It returns `null` unless the error is an `ApiError` whose body has a numeric `column`.

- [ ] **Step 1: Write the failing tests.**
  - `TestParseErrorSpans` (`parse_test.go`): every `TestParseErrorColumns` case keeps its column, and gains its end:

    | Text | (col, end) |
    |---|---|
    | `city = "abc` | (8, 12) |
    | `city ~ "Milan"` | (6, 7) |
    | `city = "a\nb"` | (10, 12) |
    | `city = "x" and in = "y"` | (16, 18) |
    | `city = ` | (8, 8) |
    | `` (empty) | (1, 2) |

    Every case also holds `col < end || (col == end && col == len(text)+1)`.
  - `TestRuleErrorBodyHasEnd`:
    - `POST /api/directory/rules/preview` `{"rule": "city = \"abc"}` → 400 `{"error": "parse error at column 8: unterminated string", "column": 8, "end": 12}`;
    - the same through `PUT /api/directory/groups/users_nextcloud-family/rule` and `POST /api/directory/groups/family/convert-preview`;
    - `{"expr": {"op": "bogus"}}` → `"column": 0, "end": 0`.
  - `client.test.ts`, `ruleErrorOf reads column and end; anything else is null`.
  - `TestOpenAPIRuleParseError`: `checkSchema` for the 400 body of the four routes.
- [ ] **Step 2:** Run `go test ./internal/rules/ -run ParseErrorSpans ./internal/httpapi/ -run 'RuleErrorBodyHasEnd|OpenAPIRuleParseError'` and `cd ui && npx vitest run packages/api`. Expected: FAIL.
- [ ] **Step 3: Implement.** Keep every error text byte for byte (the old UI's caret and MCP's `preview_rule` read it). Run `cd ui && npm run gen:api`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm test -w packages/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): rule parse errors carry the span's end`.

### Task 2: The group mail list's two routes on the people listener (Go)

> **User ruling (2026-12-22): add them, administrators only.** Today the two routes the group's Mail list card uses are Hub-listener only: `GET /api/mail/settings` and `PUT /api/directory/groups/{group}/mail-list`, both registered by `registerMailAdmin`, which contract §19.9 lists as Hub routes. On people.<domain> they answer 404, so the old people page hid the section.
>
> Both routes are now also registered on the people listener, with exactly the same handlers (`handleMailSettings`, `handleSetGroupList`) and their `adminOnly` check (LLDAP `lldap_admin`). No other mail route moves. The server still enforces the rule: a non-admin, a delegate and an impersonated session are refused there.

**Files:**
- Modify (in this sub-plan's docs PR): contract §19.9 (both routes on the people listener too, administrators only) and §5.1 (the people listener's route list).
- Modify: `internal/httpapi/mail.go` (`registerGroupMailList(mux)` registers the two routes; both `registerMailAdmin` and `peopleMux()` call it, so there's one registration and the Hub keeps both). Also `internal/httpapi/server.go` (`peopleMux`), `internal/httpapi/people_test.go` (the allowlist gains the two routes; `peopleAppRoutes` and its count are unchanged), `api/openapi.yaml` (both operations `x-portcullis-listener: both`; the `MailSettingsView` and `GroupMailListBody` schemas, replacing their `todo`), `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Test: `internal/httpapi/mail_grouplist_test.go` (new).

**Interfaces:**
- Produces: no new route or type. On the people listener:
  - `GET /api/mail/settings` answers exactly what the Hub listener answers to an administrator (`MailSettingsView` plus `fresh_auth`). The card reads only `mail`, `kubernetes`, `domains[] {name, state}` and `lists[] {group, address, domain, posting}` (the old `loadGroupMail` / `groupMailHtml` rule).
  - `PUT …/mail-list` keeps its body, its 409 and its audit entry `mail.list`.
  - Anyone but an administrator gets 403 "not allowed: admins only", with the same text as on the Hub. While impersonating, Plan 6's middleware answers 403 `impersonating` before the handler runs. Because `adminOnly` reads the target's rights, an admin signed in as bob is refused even on the GET.

- [ ] **Step 1: Write the failing tests.**
  - `TestGroupMailRoutesOnPeople` (`mail_grouplist_test.go`), on the people listener:
    - alice (admin) `GET /api/mail/settings` → 200, the same body as the Hub listener's for the same fixture (`family` a list at `family@example.org`, anyone; two domains on);
    - bob (no rights) → 403, and dana (a delegate with every directory permission) → 403;
    - alice signed in as bob (the impersonation header) → 403 on the GET (the target's rights), and on the PUT 403 with `X-Portcullis-Error-Kind: impersonating`;
    - alice's `PUT /api/directory/groups/family/mail-list` `{enabled: true, domain: "example.org", posting: "members"}` → 204 and one audit entry `mail.list`;
    - bob's and dana's PUT → 403, with the Hub fake recording no change.
  - `TestGroupMailRoutesHubUnchanged`: on the Hub listener both routes answer as before.
  - `TestPeopleListenerHasNoAppRoutes`: passes with exactly these two routes added to the allowlist. `PUT /api/mail/settings` and every other `registerMailAdmin` route are still **not** on the people listener.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run 'GroupMailRoutes|PeopleListenerHasNoAppRoutes'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Register the existing handlers; don't copy their logic. Run `cd ui && npm run gen:api`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS, and the old UI's `webui_mail_test.go` is unchanged and green.
- [ ] **Step 5: Commit** `feat(api): the group mail list's routes on people.<domain>, administrators only`.

### Task 3: The group models: row states, picks, impact words, Hub-zone dates (pure)

**Files:**
- Create in `ui/apps/people/lib/groups/`: `rows.ts`, `picks.ts`, `impact.ts`, `until.ts`; tests `ui/apps/people/test/groups-rows.test.ts`, `groups-picks.test.ts`, `groups-impact.test.ts`, `groups-until.test.ts`.

**Interfaces:**
- **`rows.ts`** (the old `ruleRows` / `manualRows` / `peopleRows`, case for case):

```ts
type Mark = 'rule' | 'hand' | 'also_rule' | 'kept_out' | 'unexplained' | 'protected' | 'member' | 'not_in' | 'ending' | 'pending';
type RowAct = 'keepout' | 'end' | 'remove' | 'letin';
type GroupRow = { user: string; marks: Mark[]; state?: { until?: string; reason?: string }; notes: string[]; acts: RowAct[] };
function groupRows(g: DirGroup, dir: DirectoryView, admin: boolean): GroupRow[];
const MARK_WORDS: Record<Mark, { word: string; icon: LucideIcon; tone: 'info' | 'warn' | 'bad' | 'ok' | 'off' }>;
```

  - The mark words are "matches the rule", "added by hand", "also matches the rule", "kept out", "not explained by the rule", "protected account", "member", "not in the group", "ending" and "pending: press Add".
  - The note words are "keeps access if they stop matching", "not in the group yet", "still in until the next sync", "joins at the next sync", "leaves at the next sync", "the rules leave it as it is", and "<added-by-hand | kept-out> entry ended <date>".
  - `ending` is added to any row with an `until` (an entry's or `expiry`'s).
  - The acts are as before: lldap_admin rows have no `end`, and `memberLocked` rows (the service user, `admin`, yourself in `lldap_admin`) have none.
  - A non-admin gets rows with no marks, notes or acts.
  - `MARK_LEGEND` is the five legend entries in order: rule, added by hand, kept out, ending, pending.
- **`picks.ts`:**
  - `type Picks = {group: string; users: string[]; until: string; reason: string}`;
  - `pickCandidates(g, dir)` (not protected, and not already added: an active include entry on a rule group, a member on a manual one);
  - `addLabel(n)`: "Add" / "Add 1 person" / "Add 3 people";
  - `pendingNote(n)`: "1 person is picked but not added yet: press Add 1 person." / "<n> people are…";
  - `chipNote(g, u)`: "already matches the rule" / "doesn't match the rule" on rule groups, and none on manual ones;
  - `leaveWords(p)`: `{title: "Leave without adding <names>?", body: "<names> <is|are> picked but not added to <group> yet.", leave: "Leave without adding"}`;
  - `submitProblem(g, p)`: "Pick at least one person", or "<g> is rule-based: adding by hand needs a reason".
- **`impact.ts`:**
  - `deleteWhat(g, uses | null)`: the old words exactly ("Deleting <g> removes <n> memberships (they are signed out); the rule and its <n> entries; …");
  - `suspendRemovals(g, isProtected)`;
  - `anyFieldOnWords(g)` / `anyFieldOffWords(g, n)`: the mockup's `anyon` / `anyoff` titles, texts and buttons ("Turn off and remove 4"; "Turn off" when n is 0);
  - `ANY_FIELD_LABEL = "Allow any profile field in this group's rule"`.
- **`until.ts`:**
  - `isoToHubLocal(iso: string | null | undefined, zone: string): string` (`''` for none or `never`);
  - `hubLocalToISO(v: string, zone: string): string | null` (`''` → `null`; an invalid value or a past time throws `Error("Pick a time in the future.")`);
  - both through `Intl.DateTimeFormat(…, {timeZone})`, never the browser's offset.

- [ ] **Step 1: Write the failing tests.**
  - `groups-rows.test.ts`, `every RROWS state with its words` (the mockup's eight rows on `users_nextcloud-family`: alice and bob match; carol is added by hand until 31 Jan 2027 with her reason; erin is added by hand and also matches, with "keeps access if they stop matching"; frank is kept out, "still in until the next sync"; gina joins at the next sync; oldsam is "not explained by the rule" and "leaves at the next sync"; portcullis-hub is a protected account, "the rules leave it as it is"; the acts as drawn).
  - `groups-rows.test.ts`, `manual rows, locked members, non-admin names only`.
  - `groups-picks.test.ts`, `labels and the pending note` (`TestPendingPicksShownJS`: 0, 1 and 2 picks; the chip notes).
  - `groups-picks.test.ts`, `leave words and submit problems` (`TestLeaveWithPendingPicksJS`'s text).
  - `groups-impact.test.ts`, `any-field on and off words` (`TestAnyFieldJS`, `TestAnyFieldOffConfirmJS`: 4 removals with an active include entry and a protected member left out; 1 → "1 person").
  - `groups-impact.test.ts`, `delete impact words` (the mockup's sentence, and the uses-unknown variant).
  - `groups-until.test.ts`, `Hub zone both ways` (`TZ=Pacific/Auckland`, zone `Europe/Rome`: `2027-01-31T18:00` ⇄ `2027-01-31T17:00:00Z`; empty → null; the past → throws).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/groups-*.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): group row states, picks and impact words`.

### Task 4: The groups list: search, New group, table to cards

**Files:**
- Create: `ui/apps/people/components/groups/groups-list.tsx` and its test.
- Modify: `ui/apps/people/app/groups/page.tsx` (it renders `<div data-panel="groups">` with `<GroupsList>` or `<GroupPage>` from `?name=`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<GroupsList>`:**
  - The header is `<h1>Groups</h1>`, with the status line "<n> groups · <r> rule-based · <x> give extra rights" (`x` counts groups whose `used_by` names a permission or an admin app).
  - For admins only, there is `<form data-form="new-group">` with `<label class="sr-only" for="pd-ng-name">New group name</label>`, `<Input id="pd-ng-name" placeholder="e.g. users_myapp">` and *New group* (`<Button write type="submit">`). It POSTs `/api/directory/groups` `{name}`. On success it navigates to `groupHref(name)` and toasts "Group <name> created". A refusal shows under the field as `role="alert"`, with the field kept.
  - The toolbar has `<Input id="pd-gsearch" type="search" placeholder="Search groups or apps">` (`sr-only` label "Search groups") and the count "<k> of <n>". It filters on the name or any `used_by` entry, case-insensitively. The filter lives only in the component, as before.
  - The table has the columns Group, Kind, #People and Gives access to. Each row is `data-group="<name>"` and links with `groupHref`. Kind is a word tag ("rule-based" with `Zap`, "manual", "built-in"), and "administrators" shows on the admin group. For admins, the apps in "Gives access to" link to the Hub (`hubHref`, `hubLinkProps(false)`).
  - Below `md` each row is a card, with the same facts and the whole card a link.
  - With no match: "No group matches." With no groups: "No groups yet."
  - For non-admins, the note "Admins manage groups. A group's page shows who is in it." appears.

- [ ] **Step 1: Write the failing tests.**
  - `groups-list.test.tsx`, `rows, kinds, counts and the status line` (the eight `GROUPS` of `pdata.py`; "8 groups · 3 rule-based · 2 give extra rights").
  - `groups-list.test.tsx`, `search by group or app` (`#pd-gsearch` "nextcloud" → 1 of 8; "zz" → "No group matches.").
  - `groups-list.test.tsx`, `New group for admins: posts, opens its page; a refusal stays inline` (`data-form="new-group"`, `#pd-ng-name`; a 409 "group users_x exists" → alert under the field, no toast).
  - `groups-list.test.tsx`, `bob sees no form and the note` and `hostile names are text` (Review Focus 4).
  - It passes vitest-axe, and impersonation disables *New group* with `READ_ONLY_REASON`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/groups/groups-list.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `#pd-gsearch`, `data-form`, `data-form="new-group"` and `#pd-ng-name`.
- [ ] **Step 6: Commit** `feat(ui): groups list with search and New group`.

### Task 5: A group's page: header, rule line, People with marks, row dialogs, Add people with pending picks

**Files:**
- Create in `ui/apps/people/components/groups/`: `group-page.tsx`, `people-card.tsx`, `mark-legend.tsx`, `row-dialogs.tsx` (keep out, change end), `add-people.tsx`, `use-group-act.ts`, each with a test (`use-group-act.ts` through `group-page.test.tsx`).
- Modify: 3b's `components/instance/leave-guard.tsx`, only if `useLeaveGuard` has no way to pass its own words. In that case add an optional fourth parameter `words?: {title: string; body: string; leave: string}`; 3b's tests stay unchanged.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<GroupPage name>`:**
  - The breadcrumb is "Groups › <name>". The header shows the name (`<Mono>`), the kind tag and "administrator group" when `g.admin`. The status line reads "Gives access to <apps>" (with the Hub links for admins), or "people are added and removed here" on a manual group.
  - The admin actions:
    - a rule group has *Edit rule…* (`data-act="rule-open"`) and *Make manual…* (`data-act="make-manual"`);
    - a manual group with `rule_allowed` has *Make rule-based…* (`data-act="convert-open"`).
  - An unknown name shows "There is no group named <name>." with a link back to Groups.
  - The rule card holds `<code>` with the rule text and a "suspended" word tag with `Pause` when `rule_suspended`. Under it, the line reads "Its rule uses a field that isn't admin-only: only people added by hand are in." (the old tooltip, now on the page). Then comes Task 6's `<AnyFieldSwitch>`.
  - The notes:
    - `g.adds_blocked` as a warn note;
    - the last write's `appliedNote(res)` (9b), as a `role="status"` warn note that stays until the next write on this page.
  - The cards are People, then (admins only) Mail list, History and Used by, laid out as in `rule_page` / `manual_page` (`pgrid` at `lg`, stacked below).
- **`<PeopleCard g rows admin>`:**
  - `<h2 id="pd-gp-people">People (<members.length>)</h2>`, then `<MarkLegend>` (admins; the five marks, each an icon and its word, as a `<dl>`).
  - The rows are `<table class="pd-gp-people">` (cards below `md`), with `<tr data-user>`, the person link (`personHref`, `data-act="open-user"`), the marks as icon-plus-word tags, the state ("until <Hub date> · “<reason>”") and the notes.
  - The row actions are `<Button write>` with the old `data-act` values (`gp-keepout`, `gp-end`, `gp-remove`, `gp-letin`) and `data-group` / `data-user`:
    - *Keep out…* opens `<KeepOutDialog>`;
    - *Change end…* opens `<EndDialog>`;
    - *Remove…* is a `confirm()` with the mockup's `DLGS.remove` / `remove_m` words: on a rule group "Remove carol's added-by-hand entry?" / "carol stays in <g> only while she matches the rule." / *Remove the entry* (red); on a manual group "Remove erin from family?" / "erin loses <apps> at once." / *Remove*. It sends `DELETE …/members/{u}`.
    - *Let back in…* is a `confirm()` "Let frank back into <g>?" / "The kept-out entry goes and the rule decides again." / *Let back in*. It sends `DELETE …/exceptions/{u}`.
  - Empty: "Nobody matches yet." on a rule group, "No members." on a manual one.
- **`<KeepOutDialog g user>`** (`keepout_dlg`) has the text, `<Input id="pk-reason" maxLength={500}>` (required), `datetime-local` `#pk-until` in the Hub zone, Cancel (focused) and *Keep out* (`data-act="keepout-save"`). It sends `POST …/exceptions` `{user, include: false, reason, until}`. An empty reason shows "Keeping someone out needs a reason." under the field.
- **`<EndDialog g user>`** (`end_dlg`) has the text with "Now: <Hub date and time | no end>." and `#pe-until`. The buttons are Cancel (focused), *No end* (`data-act="end-clear"`, only with a current end) and *Set end* (`data-act="end-save"`). It sends `PUT …/members/{u}/expiry` `{until}`. An empty time on Set end shows "Pick a date and time first."
- **`useGroupAct(group)`** returns `run(fn, okWords)`. It awaits `fn()`, then:
  - `appliedNote(res)` → the page note, and no success toast;
  - otherwise the toast `okWords`, and the note is cleared;
  - `res.warnings` → warn toasts;
  - a refusal is returned to the caller, which shows it inline (the dialog, or the row's `role="alert"`).

  It then invalidates `['directory']`, `['group-uses', g]`, the group's history and `['mail-settings']`.
- **`<AddPeople g>`** (`add_people`, admins only, `role="group"` `aria-labelledby="pd-gp-add-h"`):
  - The heading is `<h3 id="pd-gp-add-h">Add people</h3>`.
  - The person field is `<PickInput kind="person" population id="pd-gp-pick" data-on="pick-input">`, over `pickCandidates`, with *+ person* (`data-act="pick-add"`). A typed name that isn't a candidate shows "<v> can't be added here (unknown, protected or already added)." under the field.
  - Until is `#pd-gp-until` (`data-on="pick-until"`), and isn't drawn on `lldap_admin`.
  - Reason is `#pd-gp-reason` (`data-on="pick-reason"`, required, max 500), on rule groups only.
  - The chips are `.pd-pick-pending`: the name, the amber "pending: press Add" tag (`Clock` icon and the word), `chipNote`, and ✕ (`data-act="pick-remove"`, `aria-label="Don't add <u>"`). Focus returns to the field.
  - The `role="status"` note is `pendingNote(n)`.
  - *Add* is `data-act="pick-submit"`, with `addLabel(n)` and the attention style when n > 0.
  - On a rule group, the muted line "People added here stay in whether or not they match the rule, until the entry ends or is removed." follows.
  - Submit:
    - a name still typed in the field is added to the picks first;
    - `submitProblem` shows inline;
    - on an admin group it first asks `confirm()` "Make frank an administrator (lldap_admin)?" / "Administrators can no longer be invited from people.example.org; they are recovered from the server." / *Make administrator* (red);
    - then it POSTs `…/members` `{username, until?, reason?}` one person at a time. Each success drops that chip.
    - A failure keeps its chip and lists "<u>: <text>" in the `role="alert"` under Add; the others still go. The summary toast says "Added <names> to <g>", or "Added <k> of <n>." when some failed.
  - **The leave guard:** while picks exist, `useLeaveGuard('group-picks', true, name, leaveWords(picks))` guards every navigation (Review Focus 1). A `beforeunload` listener is attached only while picks exist. The picks live in component state for this group only. Opening another group drops them after *Leave without adding*.

- [ ] **Step 1: Write the failing tests.**
  - `group-page.test.tsx`, `rule group: header, rule, suspended reason on the page, actions` (`rule-open`, `make-manual`; the suspended line is text, with no `title`).
  - `group-page.test.tsx`, `manual group offers Make rule-based; unknown name` (`convert-open`).
  - `group-page.test.tsx`, `bob sees names only` (no marks, actions, Add people, Used by, History or Mail list).
  - `group-page.test.tsx`, `a write not applied shows the note and no success toast` (a fake `{applied: false, why: "LLDAP didn't answer", why_code: "ldap_down"}` → "Saved, not applied yet: LLDAP can't be reached right now." followed by "LLDAP didn't answer", through 9b's `appliedNote`).
  - `people-card.test.tsx`, `marks as icon and word, legend, row actions` (every `RROWS` row; `#pd-gp-people`).
  - `people-card.test.tsx`, `Remove asks with Cancel focused; Let back in asks` (the two confirm lines: Cancel sends nothing; Remove sends `DELETE …/members/carol`; Let back in sends `DELETE …/exceptions/frank`).
  - `row-dialogs.test.tsx`, `keep out needs a reason; until in the Hub zone` (`#pk-reason`, `#pk-until`, `keepout-save`: the POST body `{user: "frank", include: false, reason: "on leave", until: "2027-01-31T23:00:00Z"}` with zone `Europe/Rome`).
  - `row-dialogs.test.tsx`, `change end: set, no end, empty` (`#pe-until`, `end-save`, `end-clear`).
  - `add-people.test.tsx`, `picks stay pending until Add, and the button counts them` (`TestPendingPicksShownJS`: `#pd-gp-add-h`, `#pd-gp-pick`, `pick-input`, `pick-add`, `#pd-gp-until`, `pick-until`, `#pd-gp-reason`, `pick-reason`, `pick-submit`, `pick-remove`; "Add 2 people"; the pending note).
  - `add-people.test.tsx`, `leaving with picks asks; Stay keeps everything` (`TestLeaveWithPendingPicksJS`, Review Focus 1: a sidebar link, Back and another group's link each open the dialog with Stay focused; `beforeunload` is set only while picks exist).
  - `add-people.test.tsx`, `admin group asks first; one failure keeps its chip` (the Make administrators line: Cancel sends nothing; carol's 409 keeps carol and adds frank).
  - `add-people.test.tsx`, `hostile names and reasons are text` (Review Focus 4).
  - Every component passes vitest-axe, and impersonation disables every write with `READ_ONLY_REASON`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/groups`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, People, row-dialog and Add-people lines, including `confirm q` (1620, a shared key: see 9.0's table).
- [ ] **Step 6: Commit** `feat(ui): group page with row states in words, row dialogs and pending picks`.

### Task 6: Any-field switch, Used by with Delete group, History, and the Mail list card

**Files:**
- Create in `ui/apps/people/components/groups/`: `any-field-switch.tsx`, `uses-card.tsx`, `mail-list-card.tsx`, each with a test.
- Modify: `group-page.tsx` (it mounts them, and 9b's `<DirHistory scope={{group}} headingId="pd-gp-hist-h">` in a card titled History), `ui/parity-ticks.json`.

**Interfaces:**
- **`<AnyFieldSwitch g>`** (`anyfield`, admins, only when `typeof g.allow_any_field === 'boolean'`):
  - the label `ANY_FIELD_LABEL` and the hint ("On: its rule may use any profile field." / "Off: its rule may use only admin-only fields." plus "A delegate who can edit those fields for others could then grant this group's rights.");
  - a `role="switch"` `<Button write>` with `data-act="any-field"`, `data-group` and `data-allow="<next>"`.
  - The click always asks `confirm()` (notes choice: the switch asks both ways). Turning on uses `anyFieldOnWords` with *Turn on* (red). Turning off uses `anyFieldOffWords(g, suspendRemovals(…).length)` with *Turn off and remove <n>* (red).
  - Then `useGroupAct` sends `PUT …/allow-any-field` `{allow}`, with the toast "Turned on|off “Allow any profile field in this group's rule” for <g>". The switch keeps its old state until the answer.
- **`<UsesCard g>`** (`uses_card`; `GET /api/directory/groups/{g}/uses`, key `['group-uses', g]`):
  - `<h2 id="pd-gp-uses-h">Used by</h2>` and the list:
    - each app (a Hub link, then "access group" / "admin group" / "privileged values");
    - each setting ("<app> › <label>: <value>" as a Hub link, then "per-person row" / "group record" / "app setting");
    - each permission (a button with `data-act="goto-setup"` that navigates to `/setup/`, then "delegated permission");
    - the SSH line `<li data-gp-ssh>SSH: <host groups></li>`.
  - Empty: "Nothing uses this group." A read error shows "Can't load what uses <g>: <text>" and the delete words then fall back to the uses-unknown variant.
  - For a group that isn't built-in, the `deleteWhat` line follows, then *Delete group…* (`data-act="gp-delete"`, red). It runs `typedConfirm()` with the title "Delete <g>?", the body `deleteWhat(g, uses) + " This can't be undone."`, the typed name `<g>` and the button *Delete group*. It sends `DELETE /api/directory/groups/{g}` `{confirm: g}`. On success it toasts "Deleted <g>" and replaces the URL with `/groups/`.
- **History** is 9b's `<DirHistory>` in a card with `<h2 id="pd-gp-hist-h">History</h2>`. Its entries use `historyWords(e, {group})`, and its Refresh is 9b's `gp-hist-reload`.
- **`<MailListCard g>`** (`mail_list_card`, admins; `GET /api/mail/settings` on the people listener from Task 2, key `['mail-settings']`). Its domains are `domains` in state `on`, and its current list is the `lists` entry whose `group` is `g`, as in the old `groupMailHtml`:
  - It isn't drawn on a 404, 403, 503 or network error, when `mail !== 'on'`, or when `kubernetes` is true (Review Focus 5).
  - It is `<section data-gp-mail="<g>">` with `<h2 id="pd-gp-mail-h">Mail list</h2>` and `<div data-gp-mail-body>`:
    - the current list: `<p data-gp-mail-current>`, "A list at <Mono>address</Mono> · <anyone may post | members only>";
    - or none: "A list delivers to every member's mailbox at <g lowercased>@<domain>.";
    - with no domain on: "Mail isn't on for any domain.", plus *Stop the list…* when there is a current list.
  - The fields:
    - Domain: `<select id="pd-gp-mail-dom" data-gp-mail-domain>` over `domains`, with the current one selected;
    - Who may post: `<select id="pd-gp-mail-post" data-gp-mail-posting>` (members only / anyone).
  - The buttons:
    - *Save the list* or *Make this group a list* (`data-act="mail-list-on"`) sends `PUT …/mail-list` `{enabled: true, domain, posting}`, with the toast "<g> is a list at <g lowercased>@<domain>.";
    - *Stop the list…* (`data-act="mail-list-off"`) asks `confirm()` "Stop the list of <g>?" / "Mail to <address> bounces from now on." / *Stop the list* (red), then sends `{enabled: false, domain: "", posting: ""}`, with the toast "The list of <g> is stopped."
  - A refusal (a 409 address conflict) shows inline in the card, never as an `alert()`.

- [ ] **Step 1: Write the failing tests.**
  - `any-field-switch.test.tsx`, `turning on asks with the warning` (`TestAnyFieldJS`: `data-allow`, `any-field`, the on dialog; Cancel sends nothing).
  - `any-field-switch.test.tsx`, `turning off names the removals` (`TestAnyFieldOffConfirmJS`: "Turn off and remove 4"; the PUT body `{allow: false}`).
  - `uses-card.test.tsx`, `apps, settings, permissions and SSH; the delete impact` (`#pd-gp-uses-h`, `goto-setup` → `/setup/`, `data-gp-ssh`).
  - `uses-card.test.tsx`, `Delete group is typed; wrong name keeps it off` (`gp-delete`: "users_next" keeps *Delete group* disabled; the full name sends `{confirm: "users_nextcloud-family"}` and lands on `/groups/`).
  - `mail-list-card.test.tsx`, `current list, domains, posting; make and save` (`TestDirectoryMailSections`' group half, case for case: one domain on and one off → only `example.org` offered; a current `team_b@b.example`, anyone, preselects `b.example` and anyone; every `data-gp-mail*` hook and id).
  - `mail-list-card.test.tsx`, `stop asks; a 409 stays inline; unreadable hides the card` (the Stop line; Review Focus 5).
  - `group-page.test.tsx`, `History reads the group's audit` (`#pd-gp-hist-h`; 9b's words for `group.exception`).
  - Every component passes vitest-axe, and impersonation disables the switch, *Delete group…* and the mail buttons.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/groups`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the any-field, uses, delete, mail-list and history-heading lines, and `TestDirectoryMailSections` (895), citing 9b's `person/mail-card.test.tsx::addresses, aliases for admins, rows by state, Revoke asks; only the person creates` and `mail-list-card.test.tsx::current list, domains, posting; make and save`.
- [ ] **Step 6: Commit** `feat(ui): any-field switch, Used by and Delete group, History, Mail list`.

### Task 7: The rule editor (blocks ⇄ text), Edit rule…, Make manual…, Make rule-based…

**Files:**
- Create in `ui/apps/people/lib/rules/`: `tree.ts`, `suggest.ts`, `span.ts`; tests `ui/apps/people/test/rules-tree.test.ts`, `rules-suggest.test.ts`, `rules-span.test.ts`.
- Create in `ui/apps/people/components/rule-editor/`: `rule-editor.tsx`, `rule-blocks.tsx`, `rule-text.tsx`, each with a test (the last two are tested through `rule-editor.test.tsx`).
- Create: `ui/apps/people/components/groups/rule-sheet.tsx`, `convert-sheet.tsx`, each with a test.
- Modify: `group-page.tsx` (it opens them, and Make manual's confirm), `ui/parity-ticks.json`.

**Interfaces:**
- **`tree.ts`** (the old helpers, case for case):
  - `type Expr = {op: 'all' | 'any'; not?: boolean; items: Expr[]} | {op: 'is' | 'is_not' | 'in' | 'empty' | 'reports_to'; not?: boolean; field: string; values: string[]}`;
  - `type Path = string` (`""`, `"1"`, `"1.0"`: the old `data-path`);
  - `COND_OPS` (`is` "is", `is_not` "is not", `in` "is one of", `empty` "is empty", `reports_to` "reports to"; `reports_to` only on a person field);
  - `rootTree(e)`, `serialize(tree)`, `clean(e)`, `incomplete(e): string` ('' when complete, else the old words), `nodeAt`, `parentOf`, and the pure edits `setGroupOp`, `toggleNot`, `setField`, `setOp`, `setValue`, `toggleInValue`, `addValue`, `delValue`, `addCond`, `addGroup`, `remove`.
- **`suggest.ts`:** `suggest(textBeforeCaret, fields, usernames): {from: string; text: string; label: string}[]`. These are the old `renderSuggest` rules: values after `field =|!=|in (…"|reports-to "` (at most 12), otherwise words (field names and `and`, `or`, `not`, `in (`, `is empty`, `reports-to`, `= "`, `!= "`, at most 14). `insert(text, caret, from, ins): {text, caret}`.
- **`span.ts`:** `byteColToIndex(text, col)` (the old function) and `errorRange(text, column, end?): {start: number; end: number}` (Review Focus 2's clamping).
- **`<RuleEditor initial onChange onState>`** (`.pd-re`):
  - **The bar:** "Rule blocks" / "Rule as text", and the toggle `data-re="toggle"` (`aria-pressed`) "Show as text" / "Show as blocks". A switch to text sends the blocks to `POST /api/directory/rules/preview` and takes its `text`; a switch to blocks takes its `expr`. A parse error keeps the text mode and shows it.
  - **Blocks** (`rule-blocks.tsx`):
    - a group is `data-path`, with `<select data-re="gop">` (any of / all of) and ✕ `data-re="remove"`;
    - a condition has `data-re="not"` (`aria-pressed`, title "Negate (NOT)" plus `sr-only` "not"), `<select data-re="field">` (`aria-label="Field"`) and `<select data-re="op">` (`aria-label="Comparison"`);
    - the values are `data-re="val"` inputs, or `data-re="inval"` checkboxes for a list field, with `data-re="del-val"` / `data-re="add-val"` on `in`;
    - ✕ is `data-re="remove"`; at the root there are *+ condition* (`data-re="add-cond"`) and *+ group* (`data-re="add-group"`).

    Every control is a 44 px target, and below `md` a condition wraps onto lines inside its block.
  - **Text** (`rule-text.tsx`):
    - `<textarea data-re="text" spellcheck="false">`;
    - the suggestion chips `data-re="sug"` with `data-from` / `data-text`, recomputed on input and keyup, and inserted at the caret;
    - the error `.pd-re-error role="alert"`, with the server's message and the span from `errorRange` drawn as an underlined `<mark>` copy of the line, plus "^ col <n>: <message>". The textarea itself isn't styled per character.
  - **The preview** `.pd-re-preview aria-live="polite"` runs 300 ms after the last change. "Checking…" shows while it is in flight, and older answers are dropped (a sequence number). The result reads "Matches **<n> people** (live): <names>", and an incomplete rule shows "Incomplete rule: <words>."
  - `onState({body: {rule} | {expr}, problem: string, hasError: boolean})` tells the sheet whether Save can run.
- **`<RuleSheet g>`** (`rule_sheet`, wide; full screen below `md`) is titled "Rule of <g>", with "Who is in the group: people who match, plus those added by hand, minus those kept out".
  - It holds the editor and the fields line: "Fields: <name (kind)…>. <This group grants no extra rights, so any field may be used. | Its rule may use only admin-only fields.>"
  - The buttons are Cancel and *Save rule* (`data-act="rule-save"`), disabled while `problem || hasError`. Save sends `PUT …/rule` with the body. A parse error goes back into the editor (`ruleErrorOf`), and the sheet stays open. Success closes it through `useGroupAct` ("Rule of <g> saved", or the not-applied note).
  - Closing with changes uses `useLeaveGuard('rule-sheet', dirty, 'the rule')`.
- **Make manual…** is a `confirm()` with the `DLGS.manual` words and *Make manual*. It sends `PUT …/rule` `{manual: true}`, with the toast "<g> is now manual".
- **`<ConvertSheet g>`** (`convert_sheet`) is titled "Make <g> rule-based", with "Write the rule, review who joins and who stays, then apply".
  - **Edit:** the editor, with Cancel and *Review changes* (`data-act="convert-review"`). This sends `POST …/convert-preview` with the body and keeps `{body, preview}`. Any edit afterwards clears the review.
  - **Review** (`.pd-convert-review`) shows the rule line with *Change the rule* and the sections:
    - "Matching the rule (<n>)";
    - "Current members who don't match (<n>)", with checkboxes `name="cv-keep"`, ticked by default, and "Ticked people stay, added by hand (reason: member before the rule). Untick whoever should go.";
    - "Joining (<n>)";
    - "Membership end dates dropped (<n>)", only when not empty.

    Each section shows names as `<Mono>` chips, or "Nobody." / "None." / "Nobody joins."
  - *Make rule-based* (`data-act="convert-apply"`) sends `POST …/convert` `{...body, keep, preview}`. A 409 runs the review again with the stale note (Review Focus 3) and keeps the ticks of people still listed. Success toasts "<g> is now rule-based", or shows the not-applied note.

- [ ] **Step 1: Write the failing tests.**
  - `rules-tree.test.ts`, `serialize, clean and incomplete as before` (the old helpers' cases: a single-item `all` collapses; `in` drops empty values; `empty` needs no value; an empty `any` reads "a group has no conditions").
  - `rules-tree.test.ts`, `edits by path` (`1.0` toggle `inval` "guests"; `remove` `1`; `addGroup` at `""`).
  - `rules-suggest.test.ts`, `values after an operator, words elsewhere, nothing inside a string word` (`team in ("family", "gue` → `guests"`; `ci` → `city `; `manager reports-to "b` → usernames).
  - `rules-span.test.ts`, `byte columns to indices, clamped` (Review Focus 2: `Mílan`; `end` past the text; no `end`).
  - `rule-editor.test.tsx`, `blocks: every control and its data-re` (`data-re` text, toggle, gop, remove, add-cond, add-group, not, field, op, val, inval, del-val, add-val; `data-path`).
  - `rule-editor.test.tsx`, `toggle converts through the preview route; a parse error stays in text`.
  - `rule-editor.test.tsx`, `text: suggestions insert at the caret` (`data-re="sug"`, `data-from`, `data-text`).
  - `rule-editor.test.tsx`, `the error underlines its span` (the mockup's `col 40: unterminated string`, with `end` 44).
  - `rule-editor.test.tsx`, `preview after 300 ms, stale answers dropped` (fake timers; two edits → one request; an older answer arriving last is ignored).
  - `rule-sheet.test.tsx`, `Save rule off while incomplete or in error; a 400 returns to the editor; success closes` (`rule-save`).
  - `group-page.test.tsx`, `Make manual asks, then sends manual: true` (the Make manual line).
  - `convert-sheet.test.tsx`, `review, untick, apply` (`convert-review`, `convert-apply`: the body echoes the preview and `keep: []` after unticking dana).
  - `convert-sheet.test.tsx`, `a 409 reviews again and keeps the ticks` (Review Focus 3).
  - Every component passes vitest-axe, and impersonation disables *Edit rule…*, *Make manual…*, *Make rule-based…*, *Save rule* and *Make rule-based*. The editor itself stays usable for reading, with its preview.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/rules-*.test.ts apps/people/components/rule-editor apps/people/components/groups`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the rule editor, Edit rule, Make manual and Convert lines.
- [ ] **Step 6: Commit** `feat(ui): rule editor with blocks and text, Edit rule, Make manual, Make rule-based`.

### Task 8: Playwright suite for Groups, and the parity check

**Files:**
- Create: `ui/e2e/people-groups.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (it adds the exported `routeGroups` only).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data:
  - `_api_directory_groups.json` (the eight `GROUPS`, `users_nextcloud-family` with every `RROWS` state, `family` manual with an end on erin, `admin_immich` with `allow_any_field: false`, `lldap_admin`);
  - `_api_directory_groups_users_nextcloud-family_uses.json`;
  - `_api_directory_audit_group.json` (the five `GAUD` entries, in 9b's structured shape);
  - `_api_mail_settings.json` (the people listener's copy: `family` a list at `family@example.org`, two domains on);
  - `_api_directory_rules_preview.json`;
  - `_api_directory_groups_family_convert-preview.json`.

**Interfaces:** `routeGroups(page, scenario: 'base' | 'suspended' | 'not-applied' | 'blocked' | 'mail-off' | 'convert-409' | 'impersonating')` follows 9.0's `routePeople` pattern.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `list`: `/groups/` as bob shows the eight groups read-only, with the note. As alice it shows *New group*, and creating `users_x` lands on its page. Search "nextcloud" → 1 of 8. At 390 the rows are cards.
  - `rule group as alice`: every row state reads as a word, the legend is there, and *Keep out…* on gina sends the POST with a Hub-zone `until`.
  - `pending picks` (Review Focus 1): pick frank, then click Groups in the sidebar → the leave dialog with Stay focused → Stay keeps the chip; Back → the dialog again; *Leave without adding* goes.
  - `rule editor`: *Edit rule…* → blocks → *Show as text* → type a broken rule → the underline and "^ col"; Save off; fix it → the preview "Matches 5 people"; Save.
  - `convert`: on `family`, write `team has "family"` → *Review changes* → untick dana → *Make rule-based*. The `convert-409` scenario shows the stale note.
  - `mail list`: alice on `family` sees the card; Stop asks; `mail-off` → no card.
  - `delete`: *Delete group…* needs the typed name.
  - `impersonating`: every write is disabled with the reason; the lists, the preview and History still read.
  - `bob on a group`: names only.
  - Every test asserts axe, no horizontal scroll at 390, and no console or CSP errors.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-groups.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and `routeGroups`.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's 75 lines ticked. `confirm q` waits for 9b and 9e when 9c isn't the last of the three to merge (9.0's shared-key rule).
- [ ] **Step 6: Commit** `test(ui): Groups Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (9c: 75 lines)

Keys are `people.<domain> (Plan 9) | <item>`, except 895, which is `Settings (Plan 7) | test TestDirectoryMailSections`, moved here by 7d. Paths are under `ui/apps/people/components/groups/` unless they say otherwise. "e2e" means `ui/e2e/people-groups.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestDirectoryMailSections` (moved in from Plan 7) | 6 | 9b's `person/mail-card.test.tsx::addresses, aliases for admins, rows by state, Revoke asks; only the person creates`, and `mail-list-card.test.tsx::current list, domains, posting; make and save` |
| tests `TestAnyFieldJS`, `TestAnyFieldOffConfirmJS` | 3, 6 | `groups-impact.test.ts::any-field on and off words`, `any-field-switch.test.tsx::turning on asks with the warning`, `::turning off names the removals` |
| test `TestPendingPicksShownJS` | 3, 5 | `add-people.test.tsx::picks stay pending until Add, and the button counts them` |
| test `TestLeaveWithPendingPicksJS`; confirm `p.join(', ') + … ' picked but not added to ' …` | 5 | `add-people.test.tsx::leaving with picks asks; Stay keeps everything` |
| hooks `data-re`, `data-path`; values `data-re="text"`, `"toggle"`, `"gop"`, `"remove"`, `"add-cond"`, `"add-group"`, `"not"`, `"field"`, `"op"`, `"val"`, `"inval"`, `"del-val"`, `"add-val"` | 7 | `rule-editor.test.tsx::blocks: every control and its data-re` |
| hooks `data-from`, `data-text`; value `data-re="sug"` | 7 | `rule-editor.test.tsx::text: suggestions insert at the caret` |
| hooks `data-gp-mail`, `data-gp-mail-body`, `data-gp-mail-current`, `data-gp-mail-domain`, `data-gp-mail-posting`; ids `#pd-gp-mail-dom`, `#pd-gp-mail-post`, `#pd-gp-mail-h`; values `data-act="mail-list-on"`, `data-act="mail-list-off"` | 6 | `mail-list-card.test.tsx::current list, domains, posting; make and save` |
| confirm `'Stop the list of ' + group + '? Mail to its address bounces from now on.'` | 6 | `mail-list-card.test.tsx::stop asks; a 409 stays inline; unreadable hides the card` |
| id `#pd-gsearch`; hook `data-form`; value `data-form="new-group"`; id `#pd-ng-name` | 4 | `groups-list.test.tsx::search by group or app`, `::New group for admins: posts, opens its page; a refusal stays inline` |
| values `data-act="rule-open"`, `data-act="convert-open"` | 5 | `group-page.test.tsx::rule group: header, rule, suspended reason on the page, actions`, `::manual group offers Make rule-based; unknown name` |
| value `data-act="make-manual"`; confirm `'Make ' + group + ' manual? …'` | 7 | `group-page.test.tsx::Make manual asks, then sends manual: true` |
| id `#pd-gp-people` | 5 | `people-card.test.tsx::marks as icon and word, legend, row actions` |
| id `#pd-gp-uses-h`; value `data-act="goto-setup"`; hook `data-gp-ssh` | 6 | `uses-card.test.tsx::apps, settings, permissions and SSH; the delete impact` |
| value `data-act="gp-delete"` | 6 | `uses-card.test.tsx::Delete group is typed; wrong name keeps it off` |
| id `#pd-gp-hist-h` | 6 | `group-page.test.tsx::History reads the group's audit` |
| hook `data-allow`; value `data-act="any-field"`; confirms `'Turn on “' + ANY_FIELD_LABEL + …`, `anyFieldOffText(group, n)` | 6 | `any-field-switch.test.tsx::turning on asks with the warning`, `::turning off names the removals` |
| ids `#pd-gp-add-h`, `#pd-gp-pick`, `#pd-gp-until`, `#pd-gp-reason`; values `data-on="pick-input"`, `"pick-until"`, `"pick-reason"`, `data-act="pick-add"`, `"pick-submit"`, `"pick-remove"` | 5 | `add-people.test.tsx::picks stay pending until Add, and the button counts them` |
| confirm `'Make ' + pick.users.join(', ') + ' administrators (' + name + ')? …'` | 5 | `add-people.test.tsx::admin group asks first; one failure keeps its chip` |
| ids `#pk-reason`, `#pk-until`; value `data-act="keepout-save"` | 5 | `row-dialogs.test.tsx::keep out needs a reason; until in the Hub zone` |
| id `#pe-until`; values `data-act="end-save"`, `data-act="end-clear"` | 5 | `row-dialogs.test.tsx::change end: set, no end, empty` |
| confirm `q` (directory.js:3297, remove from a group: a shared key) | 5 | `people-card.test.tsx::Remove asks with Cancel focused; Let back in asks` |
| confirm `'Let ' + user + ' back into ' + group + '? …'` | 5 | `people-card.test.tsx::Remove asks with Cancel focused; Let back in asks` |
| value `data-act="rule-save"` | 7 | `rule-sheet.test.tsx::Save rule off while incomplete or in error; a 400 returns to the editor; success closes` |
| values `data-act="convert-review"`, `data-act="convert-apply"` | 7 | `convert-sheet.test.tsx::review, untick, apply`, `::a 409 reviews again and keeps the ticks` |

**Lines (ui-parity.md @ `ef572105`):** 895, 1398–1399, 1433–1434, 1519–1536, 1540–1587, 1620–1621, 1623–1624.

## Done when

- Tasks 1–8 are merged in one reviewed Hub PR, after its docs PR, and CI is green.- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked (`confirm q` per the shared-key rule).
- `TestOpenAPISchemaTodoCount` logs no more `todo` operations than before. Task 2 adds no route; it registers two existing ones on the people listener too.
- With `HUB_DEV=1 HUB_UI=next`, `/groups/` and a group's page work end to end on the fixture Hub, for bob and alice, in three engines, two viewports and both themes.

## Not in this plan

- The person page's group rows, *Add to group…* and `values.from` as a list: 9b.
- Structured history and the `applied: false` reason codes themselves: 9b. This plan only renders them.
- Org chart, Setup, fields and permissions (where *goto-setup* lands): 9d.
- Settings → Mail and Plan 7d's quota rows: the Hub (Plan 7d).
- A mail list for every group in one place (an overview): not drawn, not asked.
