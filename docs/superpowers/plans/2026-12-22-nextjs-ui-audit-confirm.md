# Next.js UI — Plan 8: Audit and the confirm page — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build two things, so that every one of the 27 "Audit + confirm page (Plan 8)" lines of `docs/superpowers/ui-parity.md` is ticked and pinned by a test:
- **`/audit/`**, the Hub's audit log, with its three filters and the AI access log merged in;
- **the confirm page**, an AI action's confirmation, on both listeners, as a page in each app built from one shared component.

Move the client logic the approved notes list to the server:
- the confirmation as JSON (`GET /api/me/confirmations/{id}`), so no page depends on template values;
- `decided_at`, for the approved and "already used" words;
- the typed-check refusal's error kind;
- one audit page read with paging, the incomplete marker in the body, and the access-log fallback decided by the Hub.

**Starts after Plan 6 is merged** (it consumes Task 1's `X-Portcullis-Error-Kind` header and `ApiError.kind`), and after Hub PR #98 (Plan 2) and Plan 4. It consumes:
- **Plan 1:** `freshAuth` / `cancelFreshAuth` / `FreshAuthError`, `ImpersonationBanner`, `useSession`, `useCanWrite`, `READ_ONLY_REASON`, `useQueryParam`, the `ui` package's per-file CSP;
- **Plan 2:** `DataTable` `renderCard`, `useMediaQuery`, `parity-ticks.json`, the e2e `routeX` pattern;
- **Plan 4:** `useHubTime` / `formatHubDateTime` / `agoWords`, and `session.time_zone` on both listeners;
- **Plan 6:** `shortHubDateTime`, `personHref`.

This plan ships as one Hub PR, with its contract docs PR merged first.

**Architecture:**
- **Go:**
  - `GET /api/me/confirmations/{id}` on both listeners, under the page's rules;
  - with `HUB_UI=next`, `GET /confirm/{id}` answers `303` to `/confirm/?id=<id>`, which the export serves with the old page's strict headers;
  - a new `GET /api/audit` (Hub listener, admins) returns one page object. `GET /api/directory/audit` stays exactly as it is, because the MCP `audit` tool and Plan 9's person and group history read it.
- **UI:**
  - `<ConfirmPage>` lives in `ui/packages/ui/src/confirm/` and is rendered by `ui/apps/hub/app/confirm/page.tsx` and `ui/apps/people/app/confirm/page.tsx`, in a focused layout with no sidebar (as Plan 1 did for `ImpersonationStop`);
  - the Audit page is `ui/apps/hub/components/audit/`, with its model in `lib/audit/`.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Plans 1, 2, 4 and 6,** for their Interfaces.
- **Mockups** (approved as drawn on 2026-12-22, with every API change in notes §3 and the confirm-page placement of §4): `.superpowers/brainstorm/plan68-access-audit/content/audit.html`, `confirm-page.html` and `notes.md` §1.15–1.25, §2.5–2.6, §3.2, §3.7, §4, §5.1 (workspace root). Their words are the copy.
- **The old UI:** `web/confirm.html`, `web/confirm.js`, `web/directory.js` (`renderAudit`, `auditEntryRow`, `auditAccessRow`, `aiDecision`, `loadAudit`: 2847–2930 and 3570–3578), and `internal/httpapi/confirm_test.go`.
- **Contract:** §15.6, §15.8, §15.11, §9.5 "Audit log filtering", §5.1, §20.10.

**One change from notes §4 (my call, flagged in the PR).** §4 proposed serving the exported `confirm/index.html` for any `/confirm/<id>`. A Next App Router export hydrates with the tree and canonical URL of the path it was exported at (`/confirm/`), so a page served at another path risks the router rewriting or 404-ing the URL after load. Instead, the Hub answers `/confirm/{id}` with a `303` to `/confirm/?id=<id>`:
- the link format the gate and the MCP tools hand out is unchanged;
- core e2e follows the redirect;
- the page is an ordinary exported page with a query parameter, like every other new-UI route.

On people.<domain>, `/confirm/` is an ordinary `people`-template path, as `/confirm/<id>` is today, so group-gate needs no change.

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
- **The confirm page's headers stay strict** (today's `confirmCSP` rules), on both listeners:
  - `Cache-Control: no-store` and `X-Frame-Options: DENY`;
  - `frame-ancestors 'none'`, plus Plan 1's hash-only `script-src`;
  - `form-action 'none'` on the Hub listener, and on the people listener only the impersonation sign-out origins (the banner's Stop needs them; never `'self'`);
  - Referrer-Policy `no-referrer`.
- **The page's ids are core's e2e selectors.**
  - `#confirm` carries `data-state`, plus `data-id`, `data-typed`, `data-authorize-url`, `data-client-id`, `data-redirect-uri`, `data-pc-method` and `data-refusal`, filled from the JSON.
  - `#cf-args`, `#cf-decide`, `#cf-typed`, `#cf-approve`, `#cf-decline`, `#cf-state-text` and `#cf-status` sit on their equivalent elements.
  - Each id appears at most once per page. No `TypedConfirmDialog` is ever rendered on `/confirm/` (notes §5.1).
  - `data-state` becomes `approved` only after the Hub answered `approved`.
- **The typed check** is the old rule: the input, trimmed, equals `typed` exactly (case-sensitive), and an empty `typed` never matches. The server is still the judge.
- **The arguments are never reparsed.** The canonical JSON string is shown as text. Pretty-printing only inserts whitespace outside JSON strings, and copies every string token verbatim (see Review Focus 2).
- **No polling.** The confirm page reads once. The Audit page reads on load, on Refresh, on a filter change, and on Older. "read 4 s ago" ticks every 5 s while visible.
- **Hooks.** Every id and hook in the parity list stays on its equivalent element: `#tab-audit`, `#audit-root`, `#pd-audit-filter`, `#pd-audit-h`, `data-on="audit-filter"`, `data-act="audit-reload"`, `data-audit-incomplete`.
- **Impersonation.** The confirm page's Approve and Decline are disabled while impersonating (`useCanWrite()` false), with the drawn sentence. The Audit page has no writes.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **Approve only after the Hub said so.** `data-state="approved"` (which core e2e waits on) is set only from a 200 or 409 answer whose JSON `state` is `approved`. These all leave the decide card in place, re-enabled, with the message in `#cf-status`: a network failure, a 403 `fresh_auth_required`, a 409 `typed_mismatch` (text body), a 403 `impersonating`, or a 5xx HTML page. A proof that arrives after Decline was clicked is never posted: Decline calls `cancelFreshAuth()`, and the flow's resolution is ignored. Pinned in Task 7.
2. **Invisible characters stay visible.** The Hub sends `Arguments` with every hidden character already written as `\uXXXX` text (`VisibleText`). `JSON.parse` would turn `\u202E` back into a raw RLO, so the page never parses. `prettyJSONText` walks the text, leaves every string token byte for byte, and inserts only spaces and newlines outside strings. A test with `{"name":"repo\u202E1-txt.exe\u200D"}` (the six-character escapes) shows the escapes, and no raw U+202E / U+200D is in the DOM. Deleting every space and newline outside the strings gives the input back. Malformed input is shown verbatim. Pinned in Task 6.
3. **The page in the other listener's app, and someone else's id.** A people confirmation opened on hub.<domain>, an unknown id, and another person's id all show the same "No such confirmation" page. The JSON read's 404 is the only signal, and the page never says which case it is. An id outside `^[A-Za-z2-7-]{1,64}$` is a 404 without a request. Pinned in Tasks 1 and 6.
4. **The typed phrase holds an escape.** With `typed` = `graf\u200Dana` (as text), typing those eleven characters enables Approve, and typing `grafana` doesn't. Pinned in Task 7.
5. **The AI access log can't be read.** With the gate's data directory missing, `filter=access` answers 200 with `access.state: "unavailable"` and the via-AI changes. The page shows the drawn note, and never retries another URL itself. Pinned in Tasks 2 and 4.
6. **Impersonation on people.<domain>.** The banner comes first. Both buttons are disabled with "You're signed in as <user>. Confirmations can't be approved or declined while you're signed in as someone else: Stop first.", and no POST is ever sent. Pinned in Task 7.

---

### Task 1: The confirmation as JSON, `decided_at`, and the redirect (Go)

**Files:**
- Modify (first, as a separate docs PR, with Task 2's contract changes): contract §15.6 "The page" (the JSON read, the redirect, the typed-check kind) and §5.1 (the route table), plus the Hub copy.
- Modify: `internal/confirm/confirm.go` (`Confirmation.Decided`, set on approve, decline and consume), `internal/hub/confirm.go` (`ConfirmationView.Decided`, the typed-check site's `ErrTypedMismatch`), `internal/hub/hub.go` (`KindTypedMismatch` in `KindOf`), `internal/httpapi/confirm.go` (`handleConfirmJSON`, `handleConfirmRedirect`, `registerConfirm`), `internal/httpapi/server.go` (`nextUIPages`), `ui/serve.go` (the strict-page rule), `api/openapi.yaml`, `internal/httpapi/people_test.go` (the people allowlist).
- Test: `internal/confirm/confirm_test.go`, `internal/httpapi/confirm_next_test.go`, `ui/serve_test.go`.

**Interfaces:**
- Produces:

```go
// confirm: Confirmation gains  Decided time.Time  // when it was approved, declined or consumed; zero otherwise
// hub:     ConfirmationView gains  Decided time.Time
const KindTypedMismatch = "typed_mismatch" // ErrTypedMismatch: "type <check> to confirm" (409; text unchanged)

// GET /api/me/confirmations/{id} → 200 confirmationJSON (Cache-Control: no-store) | 404 | 401
type confirmationJSON struct {
	ID           string                   `json:"id"`
	State        string                   `json:"state"` // pending | approved | declined | consumed | expired
	Tool         string                   `json:"tool"`
	Target       string                   `json:"target"`
	Resource     string                   `json:"resource"`
	Client       string                   `json:"client"`
	Consequences []string                 `json:"consequences"`
	Arguments    string                   `json:"arguments"` // canonical JSON as VisibleText, never clipped
	Typed        string                   `json:"typed"`
	Created      time.Time                `json:"created"`
	Expires      time.Time                `json:"expires"`
	DecidedAt    *time.Time               `json:"decided_at,omitempty"`
	FreshAuth    *freshauth.AuthorizeInfo `json:"fresh_auth"` // with pc_method and refusal, as the page had
}
```

- **The read.** `handleConfirmJSON` uses `Hub.ConfirmationPage` (the same 404 rules: an unknown id, another person's, the other listener's), with `noStoreHeaders`. It is registered on both listeners by `registerConfirm`, whatever `NextUI` is. `GET` while impersonated passes `RefuseWhileImpersonated` (a read).
- **The redirect.** With `NextUI`, `registerConfirm` registers `GET /confirm/{id}` to `handleConfirmRedirect`, so `"GET /confirm/{id}"` leaves `nextUIPages`' skip list and maps to the redirect instead of the template. An id matching `^[A-Za-z2-7-]{1,64}$` gets `303 Location: /confirm/?id=<id>`, with `Cache-Control: no-store`. Anything else gets the JSON 404. No user gets 401. Without `NextUI`, the old page is unchanged.
- **The strict page** (`ui/serve.go`). `strictPages = {"confirm/index.html", "confirm/index.txt", "confirm/__next._tree.txt", "confirm/__next.confirm.__PAGE__.txt"}`. For these:
  - `Cache-Control: no-store` and `X-Frame-Options: DENY`;
  - the HTML's CSP has `form-action 'none'` (Hub) or `form-action <the sign-out origins>` (people) in place of `form-action 'self'…`.
  - Recheck the payload names on every Next upgrade, as Plan 1's note asks.
- **The typed check.** The 409 "type %s to confirm" wraps `ErrTypedMismatch`, so it carries `X-Portcullis-Error-Kind: typed_mismatch`. Its text is unchanged.

- [ ] **Step 1: Write the failing tests.**
  - `TestConfirmDecidedAt`: approve → `Decided` set; consume → updated; a pending one → zero.
  - `TestConfirmJSON` (the JSON twin of `TestConfirmPage` and `TestHubListenerConfirmRoutes`, case for case):
    - bob, a malformed id, the other listener, and no user → 404, 404, 404, 401;
    - alice on people → 200 with no-store, `tool: "delete_repo"`, the three consequence texts, the 3000-character argument unclipped, `typed: "AI App"`, `fresh_auth.redirect_uri: "https://people.example.org/"`;
    - the Hub's admin confirmation → `redirect_uri: "https://hub.example.org/"`;
    - each id spelling (lowercase, no dashes) → 200;
    - after a decline → `state: "declined"` and `decided_at` set.
  - `TestConfirmJSONShowsInvisibleCharacters` (the JSON twin of `TestConfirmPageShowsInvisibleCharacters`): no raw U+202E / U+200D / U+2066 / U+200B / U+FEFF / U+00A0 in the body bytes, and the `\u202E` escapes present.
  - `TestConfirmJSONFollowsGoverningTemplate`: `fresh_auth.pc_method` and `refusal`, as `TestConfirmFollowsGoverningTemplate` asserts them for the page.
  - `TestNextUIConfirmRedirect`: `GET /confirm/7Q2M-KDWX` on both listeners → 303 to `/confirm/?id=7Q2M-KDWX`, no-store; `GET /confirm/<script>` → 404 JSON; the people allowlist lists `GET /api/me/confirmations/{id}`.
  - `TestConfirmTypedMismatchKind`: a wrong typed check → 409, body `type AI App to confirm`, header `typed_mismatch`.
  - `ui/serve_test.go`, `TestStrictConfirmPage`: `confirm/index.html` gets `no-store`, `X-Frame-Options: DENY` and `form-action 'none'` (Hub) or exactly the sign-out origins (people), and the hash-only `script-src`; other pages are unchanged.
- [ ] **Step 2:** Run `go test ./internal/confirm/ ./internal/httpapi/ -run 'ConfirmJSON|NextUIConfirmRedirect|TypedMismatchKind' ./ui/ -run StrictConfirmPage`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add both routes to the OpenAPI route list and the recorder's expectations.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS, and the old-UI confirm tests unchanged.
- [ ] **Step 5: Commit** `feat(confirm): the confirmation as JSON, decided_at, typed_mismatch, and the new UI's redirect`.

### Task 2: `GET /api/audit`: one page with paging (Go)

**Files:**
- Modify (in Task 1's docs PR): contract §15.11 (the new route; `GET /api/directory/audit` unchanged), §9.5 "Audit log filtering", and the Hub copy.
- Modify: `internal/directory/audit.go` (`RecentMatchingBefore`), `internal/directory/service.go`, `internal/hub/ai_accesslog.go` (`AccessLogBefore`), `internal/httpapi/directory.go` (`handleAuditPage`, registered on the Hub mux only), `api/openapi.yaml`.
- Test: `internal/directory/audit_test.go`, `internal/hub/ai_accesslog_test.go`, `internal/httpapi/audit_page_test.go`.

**Interfaces:**
- Produces:

```go
// directory: up to n matching entries ending before byte offset end (-1 = the file's end), newest first,
// reading at most maxScan bytes back from end; next is the byte offset of the oldest
// line read (where the next page ends), or -1 when the scan reached the file's start.
func (l *AuditLog) RecentMatchingBefore(n int, maxScan, end int64, keep func(AuditEntry) bool) (out []AuditEntry, next int64, err error)
// hub: up to n access lines strictly older than before (zero = now), newest first; incomplete as AccessLog.
func (h *Hub) AccessLogBefore(filter func(AccessLine) bool, n int, before time.Time) (lines []AccessLine, incomplete bool, err error)

// GET /api/audit?filter=all|ai|access[&before=<cursor>] (Hub listener, admins; no MCP tool)
type auditPage struct {
	Items      []auditItem  `json:"items"`            // as today's merged items; for all/ai every item is source "audit"
	Next       string       `json:"next,omitempty"`   // the older page's cursor; absent = nothing older
	Incomplete bool         `json:"incomplete"`       // access lines may be missing (a gate replica unread, §20.10)
	Access     *auditAccess `json:"access,omitempty"` // filter=access only
}
type auditAccess struct {
	State string `json:"state"`         // ok | unavailable
	Why   string `json:"why,omitempty"` // the reason, e.g. "no gate data directory" (≤ 200 characters)
}
```

- **The rules:**
  - `filter` is required, and anything else is 400.
  - A page has at most 100 audit entries, plus (with `access`) at most 100 access lines, merged newest first with today's stable sort.
  - The cursor is opaque: base64url of `<audit offset>.<access unix-nano>`. A malformed cursor is 400.
  - The next page reads audit entries before that offset, and access lines strictly older than that time. Access lines with exactly the boundary nanosecond can be skipped; that is documented and accepted.
  - With `access` and an unreadable access log (`errAccessLog`), the answer is 200, with the via-AI entries and `access: {state: "unavailable", why}`. That is the old client fallback, moved here.
  - The log is append-only (no rotation), so offsets are stable.
  - `Cache-Control: no-store`.

- [ ] **Step 1: Write the failing tests.**
  - `TestRecentMatchingBefore`: on a 250-entry file, page 1 has 100 entries with `next` ≥ 0; page 2 continues with no gap or duplicate; page 3 has 50 entries and `next = -1`. A `keep` that matches every 10th entry returns pages of 10 and still reaches −1. `maxScan` bounds each page.
  - `TestAccessLogBefore`: strictly older; `incomplete` carried.
  - `TestAuditPage`:
    - `filter=all` → 100 items and a `next`; following `next` until it's absent covers every entry exactly once;
    - `filter=ai` → only `via: ai`;
    - `filter=access` merges by time, and `incomplete: true` when the tail is incomplete;
    - no gate data directory → 200 `access.state: "unavailable"` with the via-AI entries;
    - a bad filter or cursor → 400;
    - a non-admin → 403;
    - the people listener → 404.
  - `TestDirectoryAuditUnchanged`: `GET /api/directory/audit` answers byte for byte as before for `''`, `?via=ai` and `?via=ai&include=access` (including the `X-Portcullis-Incomplete` header).
- [ ] **Step 2:** Run `go test ./internal/directory/ -run RecentMatchingBefore ./internal/hub/ -run AccessLogBefore ./internal/httpapi/ -run 'AuditPage|DirectoryAuditUnchanged'`. Expected: FAIL.
- [ ] **Step 3: Implement.** `RecentMatchingScan` becomes `RecentMatchingBefore(n, maxScan, -1, keep)` underneath, so the existing callers are unchanged.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audit): GET /api/audit with paging, the incomplete marker and the access-log fallback in the body`.

### Task 3: OpenAPI schemas for the confirm page and Audit

**Files:**
- Modify: `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.

| Operation | Request → response (Go type) |
|---|---|
| `getMeConfirmationsById` | → `ConfirmationView` (`confirmationJSON`; `state` an enum) |
| `postMeConfirmationsById` | `{decision: approve\|decline, typed?, code?, code_verifier?, nonce?}` → `{state}`; 409 `{state}` |
| `getAudit` | → `AuditPage` (`AuditItem` with `AuditEntry` / `AccessLine`; `access.state` an enum) |

**Interfaces:** `client.ts` exports `ConfirmationView`, `ConfirmationState`, `AuditPage`, `AuditItem`, `AuditEntry` and `AccessLine`.

- [ ] **Step 1: Write the failing test** `TestOpenAPIAuditConfirmSchemas`: `checkSchema` for each row against its Go type.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run OpenAPIAuditConfirm`. Expected: FAIL.
- [ ] **Step 3:** Write the schemas, and remove their `x-portcullis-schema: todo`. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 4:** Run the same test and `cd ui && npm run typecheck`. Expected: PASS, and the todo count drops by 2 (`getAudit` and the GET are new routes with schemas from the start).
- [ ] **Step 5: Commit** `feat(api): OpenAPI schemas for the confirm page and the audit page`.

### Task 4: The Audit model and data hook

**Files:**
- Create in `ui/apps/hub/lib/audit/`: `model.ts`, `queries.ts` (tests `ui/apps/hub/test/audit-model.test.ts`, `audit-queries.test.ts`).

**Interfaces:**
- **`model.ts`:**
  - `FILTERS = [['all','All changes'], ['ai','Changes made via AI'], ['access','Via AI, with the AI requests (access log)']]`. The API value `all` stands for the old `''`.
  - `heading(filter, loaded)`: the old texts — "Audit log (last 100 changes)", "Audit log: changes made via AI (last 100)", "Audit log via AI and AI requests (last 100 of each)" — with 100 replaced by the loaded count once Older has added pages.
  - `RESULT`: `ok` → {word:'ok', variant:'success'}, `refused` → {'refused','warn'}, `error` → {'error','danger'}. An unknown result shows its own text with `secondary`.
  - `decisionWords(d)`: the old `aiDecision`, as `{word, variant}`:
    - `allow` → "allowed" (`success`);
    - `rate_limited` → "rate limited" (`warn`);
    - `confirm:…` → "waiting for confirmation" (`info`);
    - `deny:<x>` → "denied: <x>" (`danger`);
    - anything else its own text (`secondary`).
    - No `✓ ✗ ⏸` glyphs: the badge carries the word.
  - `accessWhat(l)`: `<instance>__<tool>`, or the tool, or the method (the old rule).
  - `columns(filter, accessState)`: the access set "Time, Who (client), Action or AI request, Target or resource, Result or decision" only when `filter === 'access'` and the state isn't `unavailable`, otherwise "Time, Who, Action, Target, Result".
  - `emptyWords(filter)`: "No changes yet." / "Nothing made via AI yet" with "Changes made through the Portcullis MCP show here, with the AI client's name.".
- **`queries.ts`:**
  - `useAudit(filter)` is an infinite query (`['audit', filter]`) over `GET /api/audit?filter=…&before=<next>`. It never polls.
  - `refresh()` resets to the first page.
  - `readAgo` comes from `dataUpdatedAt` through `agoWords`.

- [ ] **Step 1: Write the failing tests.**
  - `audit-model.test.ts`, `headings per filter and after Older`.
  - `audit-model.test.ts`, `results and decisions in words`: `deny:read-only tools` → "denied: read-only tools"; `confirm:abc` → "waiting for confirmation".
  - `audit-model.test.ts`, `columns follow the filter and the access state`.
  - `audit-queries.test.ts`, `filter and cursor build the URL; Older appends`.
  - `audit-queries.test.ts`, `the fallback comes from the server` (Review Focus 5): an `access.state: "unavailable"` answer makes no second request.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/audit-model.test.ts apps/hub/test/audit-queries.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Audit model and data hook`.

### Task 5: The Audit page

**Files:**
- Create in `ui/apps/hub/components/audit/`: `audit-page.tsx`, `audit-filter.tsx`, `audit-table.tsx`, each with a test.
- Modify: `ui/apps/hub/app/audit/page.tsx` (it renders `<div id="tab-audit"><div id="audit-root"><AuditPage /></div></div>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<AuditPage>`:**
  - **The header:** the title "Audit". The status line is `<span id="pd-audit-h">{heading}</span> · newest first · read <ago>`. The header action is Refresh (`data-act="audit-reload"`).
  - **The intro:** "Every change made on the Hub and on the people page (people, groups, app settings, AI). Pick "via AI" to see only the changes made through the Portcullis MCP, or add the AI requests from the access log."
  - **Then, in order:**
    - `<AuditFilter>`;
    - the `access.state: unavailable` note, "The AI access log can't be read right now (<why>): showing the changes made via AI only.";
    - `data-audit-incomplete`, "Some AI requests may be missing: a gate replica's access log couldn't all be read right now." (from `incomplete`);
    - `<AuditTable>`;
    - *Older* while `next` is set, otherwise "That's the whole audit log.".
  - A failed load shows "Failed to load the audit log: <status> <message>." with *Try again*, `role="alert"`.
- **`<AuditFilter>`:** a segmented radio group (`role="radiogroup"`). Its container is `#pd-audit-filter` with `data-on="audit-filter"` and an accessible name "Show". Each option is a radio with its `FILTERS` word, and changing it resets the pages. Below `md`, it's a stacked list with 44 px rows.
- **`<AuditTable items filter>`:**
  - **An audit entry:** Time (`shortHubDateTime`); Who (the actor, a link to `personHref` when it is a username, plus the blue "via AI" tag with a bot icon and the client in `<Mono>`); Action (`<Mono>` key with the detail under it); Target; Result (a badge with the error under it).
  - **An access line:** the row is tinted, with a blue left border below `md`. Who is the user, or "(no valid token)", plus the grey "AI request" tag and the client. Then `accessWhat` in `<Mono>` with "<via> · <method>" under it, the resource, and the decision badge with "app answered <status>" under it when `upstream_status` is set.
  - There are no row actions. Below `md`, the rows are cards, as drawn ("instance.enable · ok / 22 Dec, 11:44 · admin / immich · immich enabled").
  - Every value is text.

- [ ] **Step 1: Write the failing tests.**
  - `audit-page.test.tsx`, `mounts in #tab-audit #audit-root with the heading in #pd-audit-h` (the `#tab-audit`, `#audit-root` and `#pd-audit-h` lines).
  - `audit-page.test.tsx`, `Refresh refetches the first page` (`data-act="audit-reload"`).
  - `audit-page.test.tsx`, `incomplete and unavailable notes` (`data-audit-incomplete`).
  - `audit-page.test.tsx`, `Older appends; the end says so`.
  - `audit-page.test.tsx`, `a failed load shows Try again`.
  - `audit-filter.test.tsx`, `three choices change the filter` (`#pd-audit-filter`, `data-on="audit-filter"`): the old `<select>` becomes a radio group, and keyboard arrows move between choices.
  - `audit-table.test.tsx`, `entries and AI requests as text`: an access line whose `tool` is `<img src=x>` renders literally; "via AI" tag and client; "app answered 502"; `(no valid token)`.
  - `audit-table.test.tsx`, `phone cards`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/audit`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the Audit lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Audit page with filters, AI requests, paging and the incomplete note`.

### Task 6: The confirm page: focused layout, the read, the request card and the final states

**Files:**
- Create in `ui/packages/ui/src/confirm/`: `confirm-page.tsx`, `pretty-json.ts`, `confirm-model.ts`, each with a test.
- Create: `ui/apps/hub/app/confirm/page.tsx` and `ui/apps/people/app/confirm/page.tsx` (each renders `<ConfirmPage />`).
- Modify: `ui/packages/ui/src/shell/app-shell.tsx` (`FOCUSED_PATHS`), `ui/packages/ui/src/index.ts`, both apps' shells, `ui/parity-ticks.json`.

**Interfaces:**
- **The focused layout.**
  - `AppShell` renders no sidebar, drawer or nav for a path in `FOCUSED_PATHS = ['/confirm/']`. It shows only the small header (logo, the portal name, the user truncated with a `title`, and the theme toggle).
  - The people shell's `<ImpersonationBanner>` still comes first.
- **`pretty-json.ts`:** `prettyJSONText(s: string): string` (Review Focus 2).
  - It tokenizes JSON text without decoding. A string token runs from `"` to the next unescaped `"` and is copied as is. Outside strings, it adds a newline and two spaces per depth after `{`, `[` and `,`, a newline before `}` and `]`, and `": "` after a key's colon. Empty `{}` and `[]` stay on one line.
  - Any tokenizer error returns `s` unchanged.
- **`confirm-model.ts`:**
  - `ID_RE = /^[A-Za-z2-7-]{1,64}$/`;
  - `matches(input, typed)`: `typed !== '' && input.trim() === typed`;
  - `relativeIn(expires, nowMs)`: "(in 9 min)" or "(in 40 s)", computed once at load;
  - `FINAL`, the final words per state:
    - **approved:** "Approved. Go back to your AI client and ask it to try again." plus "This approval works once, for exactly these arguments, until <hh:mm>." (`expires`, Hub zone);
    - **declined:** "Declined. Nothing was done.";
    - **expired:** "This confirmation expired at <hh:mm>. Nothing was done." plus "Ask your AI client to try again: it gets a new link.";
    - **consumed:** "This approval was already used." plus "The AI client ran the action at <hh:mm of decided_at>. There's nothing to do here.", or without the time when `decided_at` is absent;
    - **any other state:** "This confirmation is <state>. There is nothing to do here." (the old text).
- **`<ConfirmPage>`:**
  - It reads `id` with `useQueryParam('id')`. An id failing `ID_RE`, or a 404 from `GET /api/me/confirmations/{id}`, renders the "No such confirmation" page: "It doesn't exist, it's someone else's, or it was made on the other address (<people host> and <hub host> each show only their own)." There's no other detail.
  - **The layout:** `<div id="confirm">`, with all eight data attributes set from the JSON:
    - a pill naming the listener's host (from `useSession()`);
    - the title "Confirm an AI action";
    - the lead "An AI client asked to do this as you. Nothing happens unless you approve it here.";
    - a `<dl>`: Action (`<Mono>` tool), Target, Requested by ("<Mono client> at <date with seconds>"), Valid until ("<date with seconds> <relativeIn>"), Resource (`<Mono>`);
    - "What happens", the consequences as a list (when there are any);
    - "Arguments", a `<pre id="cf-args">` holding `prettyJSONText(arguments)` as one text node, in a scroll box (max 24 rem high, wrapping);
    - the decide card `<div id="cf-decide">` (Task 7), or, when `state !== 'pending'`, `<p id="cf-state-text">` with `FINAL[state]`;
    - `<div id="cf-status" role="status">` inside `#cf-decide`, always present.
  - Times use the Hub zone (`session.time_zone`).

- [ ] **Step 1: Write the failing tests.**
  - `pretty-json.test.ts`, `escapes stay text; whitespace only` (Review Focus 2): the input `{"name":"repo\\u202E1-txt.exe\\u200D","n":[1,{}]}` (the backslash sequences as characters) gives an output with the same escapes, no raw U+202E / U+200D, and `removeWhitespaceOutsideStrings(out) === input`. A string holding `{` or `,`, or an escaped `\"`, is untouched. `not json {` comes back verbatim.
  - `confirm-model.test.ts`, `typed check trims and is exact` (Review Focus 4): `" AI App "` matches `AI App`; `ai app` doesn't; an empty `typed` never matches; `graf\u200Dana` as text matches only itself.
  - `confirm-model.test.ts`, `final words per state` (the `#cf-state-text` line).
  - `confirm-page.test.tsx`, `renders the request with every id and data attribute` (the `#confirm`, `data-id`, `data-state`, `data-typed`, `data-authorize-url`, `data-client-id`, `data-redirect-uri`, `data-pc-method`, `data-refusal` and `#cf-args` lines): a `<script>alert(1)</script>` argument is literal text, and the 3000-character argument is whole.
  - `confirm-page.test.tsx`, `not found for 404, a bad id and the other listener` (Review Focus 3): a bad id sends no request.
  - `confirm-page.test.tsx`, `a decided confirmation shows its final state and no decide controls`: no `#cf-typed`, `#cf-approve` or `#cf-decline`.
  - `app-shell.test.tsx`, `/confirm/ has no sidebar or drawer`.
  - `confirm-page.test.tsx`, `one #cf-typed per page`: no `TypedConfirmDialog` mounts on `/confirm/`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/confirm packages/ui/src/shell`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command and `make ui`. Expected: PASS. Both exports contain `confirm/index.html`, and `csp.json` has its entry.
- [ ] **Step 5: Tick** the page and attribute lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): the confirm page in both apps, focused layout, request card and final states`.

### Task 7: The decision: typed check, fresh sign-in, decline, refusal and impersonation

**Files:**
- Create: `ui/packages/ui/src/confirm/decide-card.tsx` and its test.
- Modify: `ui/packages/ui/src/confirm/confirm-page.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **`<DecideCard view onDone>`** (inside `#cf-decide`, for `state === 'pending'`):
  - the label "Type <strong>{typed}</strong> to confirm, then approve by signing in again." for `<input id="cf-typed" autocomplete="off" spellcheck="false">`;
  - a red `<button id="cf-approve">` "Approve and sign in again", enabled only when `matches()` and nothing is busy;
  - `<button id="cf-decline">` "Decline".
  - **Approve** (the click, or Enter in the field when it matches) is `startApprove()`:
    - it calls `freshAuth(view.fresh_auth, {pcMethod, refusal, onStatus: say})` first thing in the handler, with no await before it;
    - while it runs, the field and Approve are disabled, and Decline reads "Decline (cancels the sign-in)";
    - with the proof, it says "Recording your approval…" and POSTs `{decision:'approve', typed: input.trim(), code, code_verifier, nonce}`.
  - **Decline:**
    - during the flow, it calls `cancelFreshAuth()` and marks the flow abandoned, so a late proof is dropped;
    - it then says "Recording your decision…" and POSTs `{decision:'decline'}`.
  - **The answers:**
    - 200 `{state}`, or 409 with a JSON `{state}` → `onDone(state)`, which sets `#confirm[data-state]` and swaps in `#cf-state-text`;
    - anything else → re-enable, and put the message in `#cf-status` (`warn`): an `ApiError`'s text capped at 300 characters, a `FreshAuthError`'s message (none for `cancelled`), or "HTTP <status>";
    - the kinds `typed_mismatch`, `fresh_auth_required` and `impersonating` keep the form.
  - Every message is the old one, through Plan 1's opener: "Sign in again in the sign-in window to continue…", the TOTP variant, "Allow pop-ups for this page: the fresh sign-in opens in a small window.", "The sign-in didn't complete (<error>): nothing changed.".
  - **The refusal up front:** when `view.fresh_auth.refusal` is set, the card shows it at once as a `warn` note, before any click ("This needs a stronger sign-in: … then reload this page."), and Approve stays disabled. Decline still works.
  - **Impersonating** (`!useCanWrite()`): both buttons and the field are disabled, with the drawn sentence under them (Review Focus 6).

- [ ] **Step 1: Write the failing tests.**
  - `decide-card.test.tsx`, `approve is off until the typed check matches` (the `#cf-typed` and `#cf-approve` lines).
  - `decide-card.test.tsx`, `approve opens the popup inside the click and posts the proof with the typed text` (the `PortcullisFreshAuth.start` and `startApprove()` lines): `window.open` is called before the handler returns; the body is `{decision:'approve', typed:'AI App', code, code_verifier, nonce}`; `data-state` becomes `approved` only after the 200.
  - `decide-card.test.tsx`, `decline during the flow cancels it and never posts the proof` (the `#cf-decline` and `PortcullisFreshAuth.cancel` lines; Review Focus 1).
  - `decide-card.test.tsx`, `a 409 with a state lands on that state; other failures keep the form` (`#cf-status`; Review Focus 1): 409 `{state:'expired'}` → the expired words; 409 text `type AI App to confirm` with kind `typed_mismatch` → the message, form re-enabled; a network error; an HTML 502.
  - `decide-card.test.tsx`, `refusal shown before any click`.
  - `decide-card.test.tsx`, `impersonating disables both buttons with the reason` (Review Focus 6): no request on any click.
  - `decide-card.test.tsx`, `typed phrase with an escape` (Review Focus 4).
  - The card passes vitest-axe in each state.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/confirm`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the decision and fresh-auth lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): the confirm page's decision with the typed check, fresh sign-in and refusals`.

### Task 8: Playwright for Audit and the confirm page, core's selectors, and the parity check

**Files:**
- Create: `ui/e2e/audit.spec.ts`, `ui/e2e/confirm.spec.ts`, `ui/e2e/core-selectors.spec.ts`, `ui/e2e/audit-confirm-fixtures.ts`.
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/hub/`:
  - `_api_audit_all.json`, `_api_audit_ai.json`, `_api_audit_access.json` (with `incomplete: true`), `_api_audit_access_unavailable.json`;
  - `_api_me_confirmations_<id>.json`: pending, approved, consumed and expired, with the mockup's delete-instance request.
- Create, under the people fixtures: a pending companion confirmation, and an impersonating session.
- Modify: `ui/parity-ticks.json`.

**Interfaces:** `routeAuditConfirm(page, scenario: 'audit' | 'audit-access' | 'audit-unavailable' | 'audit-500' | 'pending' | 'refusal' | 'decided' | 'not-found' | 'popup-blocked' | 'impersonating')` follows Plan 2's pattern. The fresh-auth popup is Plan 1's fake authorize page. Each test loops over the two themes.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `audit page`: `/audit/` shows 8 rows (or cards), `#pd-audit-h` reads "Audit log (last 100 changes)", and no horizontal scroll. The `#audit` hash → `/audit/` (the route line).
  - `audit filters`: the access choice shows the tinted AI request rows and the incomplete note; the unavailable fixture shows its note; Older appends; Refresh refetches.
  - `confirm redirect and page` (Hub fixture): `/confirm/7Q2M-KDWX` → 303 → `/confirm/?id=7Q2M-KDWX`; the page has no sidebar; the response headers carry no-store, `X-Frame-Options: DENY` and `form-action 'none'`.
  - `approve` (core e2e's path): fill `#cf-typed` → `#cf-approve` → the popup → `[data-state="approved"]` appears.
  - `decline during the flow`: `#cf-approve` → the popup opens → `#cf-decline` → declined, with no approve POST in the request log.
  - `refusal up front`, `decided states`, `not found`, `pop-ups blocked`.
  - `impersonating on people`: `#pc-imp-banner` first; `#cf-approve` and `#cf-decline` disabled with the reason.
  - `phone`: the arguments box and a 63-character target wrap, and `scrollWidth <= clientWidth` at 390 px.
- [ ] **Step 2: Core's selectors.** Create `ui/e2e/core-selectors.spec.ts`, with `confirm page keeps core's selectors`: `#cf-typed`, `#cf-approve` and `#confirm[data-state]` (then `[data-state="approved"]` after approving) on `/confirm/` in both apps, each exactly once. Later plans add their own core selectors (the spec's "Tests" list) to this file.
- [ ] **Step 3:** Run `make ui && cd ui/e2e && npx playwright test audit.spec.ts confirm.spec.ts core-selectors.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 4:** Add the fixtures and route helpers.
- [ ] **Step 5:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 6:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with `| Audit + confirm page (Plan 8) | 27 / 27 |`. Then run `grep -c '^- \[ \] Audit + confirm page (Plan 8)' docs/superpowers/ui-parity.md`. Expected: `0`.
- [ ] **Step 7: Commit** `test(ui): Audit and confirm page Playwright suites in three engines, two viewports and both themes`.

---

## Parity map (all 27 "Audit + confirm page (Plan 8)" lines)

Keys are `Audit + confirm page (Plan 8) | <item>`. Confirm paths are under `ui/packages/ui/src/confirm/`, and Audit paths under `ui/apps/hub/components/audit/`.

| Old item(s) | Task | New test |
|---|---|---|
| id `#confirm`; hooks `data-id`, `data-state`, `data-typed`, `data-authorize-url`, `data-client-id`, `data-pc-method`, `data-redirect-uri`, `data-refusal` | 6 | `confirm-page.test.tsx::renders the request with every id and data attribute` |
| id `#cf-args` | 6 | `pretty-json.test.ts::escapes stay text; whitespace only` and `confirm-page.test.tsx::renders the request with every id and data attribute` |
| id `#cf-state-text` | 6 | `confirm-model.test.ts::final words per state` |
| ids `#cf-decide`, `#cf-typed`, `#cf-approve` | 7 | `decide-card.test.tsx::approve is off until the typed check matches` |
| id `#cf-decline`; fresh-auth `PortcullisFreshAuth.cancel` | 7 | `decide-card.test.tsx::decline during the flow cancels it and never posts the proof` |
| id `#cf-status` | 7 | `decide-card.test.tsx::a 409 with a state lands on that state; other failures keep the form` |
| fresh-auth `PortcullisFreshAuth.start`; fresh-auth `startApprove()` | 7 | `decide-card.test.tsx::approve opens the popup inside the click and posts the proof with the typed text` |
| value `data-on="audit-filter"`; id `#pd-audit-filter` | 5 | `audit-filter.test.tsx::three choices change the filter` |
| value `data-act="audit-reload"` | 5 | `audit-page.test.tsx::Refresh refetches the first page` |
| ids `#pd-audit-h`, `#tab-audit`, `#audit-root` | 5 | `audit-page.test.tsx::mounts in #tab-audit #audit-root with the heading in #pd-audit-h` |
| hook `data-audit-incomplete` | 5 | `audit-page.test.tsx::incomplete and unavailable notes` |
| route `/^audit$/` | 8 | e2e `audit.spec.ts::audit page` |

## Done when

- Tasks 1–8 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with "Audit + confirm page (Plan 8)" at 27 / 27.
- With `HUB_DEV=1 HUB_UI=next`, `/audit/` and `/confirm/<id>` work end to end on the fixture Hub, on both listeners, in three engines, two viewports and both themes.
- The cutover note in contract §15.6 says: core e2e follows the `303`, and group-gate needs no path change for `/confirm/`.

## Not in this plan

- The person and group History cards on people.<domain> (`GET /api/directory/audit?user=` / `?group=`): Plan 9.
- Notes §3.7's optional `area` per entry and area chips: not drawn. It is parked.
- Switching to the expired view client-side at the deadline (notes §2.6's alternative): not taken. The Hub's 409 decides, and the page shows the relative time.
