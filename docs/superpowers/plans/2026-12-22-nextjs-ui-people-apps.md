# Next.js UI — Plan 9f: My apps and Connect your AI — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build people.<domain>'s `/my-apps/` page. It has:
- the header with *Refresh*;
- the "Connect your AI" card, which has:
  - the client tabs and the "All my apps" URL with Copy;
  - "One app only" and the administrators' URL;
  - your AI connections, whose Disconnect keeps its in-place confirm;
  - the recent AI activity, with "Review on the confirm page" linking Plan 8's shared confirm page;
- one card per app, with:
  - its link and its tags in words (No access, No web page, VPN only, AI);
  - its values and where each comes from;
  - its entries with Save and Clear;
  - its file-share password, which Create and Regenerate make after a fresh sign-in. The password is shown once in a dialog. Regenerate and Revoke become dialogs.

Everything is read-only while impersonating, and the page says so. Give the seven `/api/me/apps` and `/api/me/ai` operations real OpenAPI schemas. Tick this sub-plan's 56 lines.

**Starts after Plan 9.0 is merged.** It is independent of 9a–9e and 9g. One Hub PR, with its contract docs PR merged first. The one contract change is additive: each AI activity line gains `decision_kind` and `deny_code` (coordinator ruling, 2026-12-22; Task 1). The routes, their other fields and their status codes don't change.

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useSession`, `useCanWrite`, `READ_ONLY_REASON`, `Button write`, `Dialog`, `Input`, `Mono`, `EmptyState`, `toast`, `FreshAuthError`, `cancelFreshAuth`, `expectNoA11yViolations`, `expectNoHorizontalScroll`.
- **Plan 2:** `confirm()` (`onApprove` run inside the click, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `parity-ticks.json`, the e2e `routeX` pattern.
- **Plan 4:** `useHubTime` (`zone`, `dateTime`, `ago`) and `session.time_zone`.
- **Plan 7.0:** `X-Portcullis-Error-Kind` on `credentialErr`'s answers, read into `ApiError.kind`.
- **Plan 8:** the people app's `/confirm/?id=<id>` route (`<ConfirmPage>`), linked only. Its id pattern is `^[A-Za-z2-7-]{1,64}$`.
- **Plan 9.0:**
  - `usePeopleFresh(fa)` (it refuses while impersonating, and passes `pcMethod` / `refusal` through);
  - the `ShownOnceSecret` rules (this page's password dialog follows them with its own hooks);
  - `routePeople` and `people-fixtures.ts`;
  - `PeopleShell`, the shared-key rule and the series' Global Constraints.

**Architecture:**
- **Go:** one additive field pair, no other handler change. `hub.AccessLine` gains `DecisionKind` (`json:"decision_kind"`: `allow | confirm | deny | rate_limited | other`) and `DenyCode` (`json:"deny_code,omitempty"`), derived once on the server from the gate's `decision` by `decisionKindOf` in `parseAccessLine`. The gate's wire format (`accessWire`, contract §15.8) is unchanged: these are Hub-side fields of the Hub's views, never read from the log. `api/openapi.yaml` replaces `x-portcullis-schema: todo` on `getMeApps`, `putMeAppsByInstanceValuesByKey`, `deleteMeAppsByInstanceValuesByKey`, `postMeAppsByInstanceCredentialsByKey`, `deleteMeAppsByInstanceCredentialsByKey`, `getMeAi` and `deleteMeAiConnectionsByClient` with schemas of what the handlers already answer (`internal/httpapi/people.go`, `credentials.go`, `internal/hub/ai_accesslog.go`'s `MyAIView` / `AccessLine`). `checkSchema` pins them.
- **UI:**
  - pure models in `ui/apps/people/lib/my-apps/` (`entry.ts`, `cred.ts`, `ai.ts`, `when.ts`);
  - components in `ui/apps/people/components/my-apps/`;
  - the page `ui/apps/people/app/my-apps/page.tsx` renders `<MyAppsPage />`.
  - Reads: `GET /api/me/apps` (`['me-apps']`) and `GET /api/me/ai` (`['me-ai']`), both `staleTime: 0`, with no polling (the old tab didn't poll). They are refetched on *Refresh* and after each write.
- **One new API field pair.** Every value the UI branches on is an enum or a code:
  - an entry's `input.type`, `applies` and `reason.source`;
  - a credential's `status` (`active | voided | unavailable | none`);
  - a connection's `client`;
  - an activity line's **`decision_kind`** and **`deny_code`** (new, Task 1) and its `confirmation_id`.

  Refusal texts (an entry's constraint, "already registered … by another person", a credential's failure) are shown as the Hub's text, never parsed. `decisionOf` reads `decision_kind` / `deny_code`. Only when `decision_kind` is absent (a fixture or Hub older than Task 1) does it fall back to splitting the gate's `decision` code at its first `:`, failing closed on anything else (coordinator ruling, 2026-12-22).

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Icons are lucide (`Bot`, `Copy`, `RefreshCw`, `Lock`, `Ban`, `Unplug`, `Globe`, `Clock`, `Folder`, `FileText`, `HardDrive`, `Wifi`, `Check`, `Pause`, `X`, `ExternalLink`, `Loader2`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22): `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 10 and 11) and `myapps.html` (workspace root). The generator `../gen/myapps.py` names the parts: `ai_card` (with `none`, `err` and `confirm`), `ai_tabs`, `cp`, the `app_card` kinds (`nextcloud`, `tm`, `mealie`, `samba`, `paperless`, `unavail`), `pw_dlg`, the Regenerate and Revoke dialogs, `imp_note`, and the states in `build()`. Their words are the copy.
- **The old UI:** `web/myapps.js` (all of it) and `web/myai.js` (all of it); `internal/httpapi/webui_myapps_test.go`, `webui_myai_test.go`, and `webui_filesharing_test.go`'s `TestMyAppsFreshAuthOpener`.
- **Go:** `internal/httpapi/people.go` (`registerPeopleApps`, `handleMyApps`, `handlePutMyValue`, `handleDeleteMyValue`, `handleMyAI`, `handleDisconnectAI`, `myAIErr`), `internal/httpapi/credentials.go` (`handleCreateCredential`, `handleRevokeOwnCredential`, `credentialErr`), `internal/hub/ai_accesslog.go` (`AccessLine`, `MyAIView`, `aiClientLabel`), and their `_test.go` files.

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
  - **Shared keys.** A parity key that has lines in more than one sub-plan (the table under 9.0's Parity map) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

Part-specific:
- **The URLs the AI card shows are https only.** The aggregate URL, each companion URL and the admin URL show only when they match `^https:\/\/[^\s"'<>]+$` (the old `httpsURL`). Otherwise the row isn't drawn. An app link is `https:` or `http:` (the old `safeURL`), and opens in a new tab with `rel="noopener noreferrer"`.
- **Copy buttons copy the exact string** with `navigator.clipboard.writeText`. Each one says "Copied" / "Copy failed" / "Select and copy" for 1.5 s in place (`aria-live="polite"`). Each is 44 px on a phone.
- **The file-share password.** It is the one secret on this page. It lives only in the `PasswordDialog`'s state, from the POST's answer (`gcTime: 0`, never put in the `['me-apps']` cache). Done ("I've saved it"), Esc, a reload of the cards (*Refresh* or a refetch after a write) and `pagehide` drop it, and a reload also cancels a fresh sign-in in progress (`cancelFreshAuth()`).

## Review Focus

1. **The password after the dialog closes.** After "I've saved it", Esc, *Refresh* or `pagehide`, no DOM node, TanStack cache entry, `sessionStorage` or `localStorage` key holds `kX4m-9pQr-Tz2w-Hv8n`. A refetch of `['me-apps']` while the dialog is open closes it first. Pinned in Task 4.
2. **The popup opens from the click.** For Create password…, and for Regenerate (inside its dialog's `onApprove`), a `window.open` spy records its call before the click handler returns. When the app has a `fresh_refusal` ("This needs a stronger sign-in: …"), nothing opens and the text shows inline under the row as `role="alert"`. Pinned in Task 4.
3. **A credential status or decision the UI doesn't know.** A credential `status: "frozen"` shows "Your file-share password's state can't be shown right now." with no Create, Regenerate or Revoke. An activity line with `decision_kind: "quarantine"` (or, with no `decision_kind`, `decision: "quarantine"`) shows the raw `decision` as text with no mark and no link. The UI branches on `decision_kind` / `deny_code`; splitting `decision` is only the fallback when `decision_kind` is absent. A `confirm:<id>` whose `confirmation_id` fails Plan 8's id pattern gets no "Review" link. Pinned in Tasks 2, 4 and 5.
4. **Impersonating.** With the banner up:
   - the read-only note is drawn above the AI card (`imp_note`'s words);
   - Save, Clear, Create password…, Regenerate…, Revoke…, Disconnect… and *Refresh*'s writes are disabled with `READ_ONLY_REASON`. *Refresh* is a read and still works;
   - Copy and the tabs still work;
   - no `window.open` and no write request is ever sent.

   Pinned in Tasks 3, 4, 5 and 6.
5. **Hostile and stale data.** These all render as text:
   - an app name `Wiki <b>`;
   - a value `"><img src=x>`;
   - an entry description with markup;
   - a companion label `Gitea <i>`;
   - a tool `__proto__`.

   An app `url` of `javascript:alert(1)` gives no link and "No web page". Overlapping Refreshes draw only the newest answer (the old T15 M3), and a Save racing a Refresh never leaves a stale status line. Pinned in Tasks 3 and 5.

---

### Task 1: The structured AI decision, and OpenAPI schemas for My apps and My AI (Go)

**Files:**
- Modify (first, as this sub-plan's docs PR), in `portcullis-docs/docs/guides/integration-contracts.md` and the Hub copy `web/docs/integration-contracts.md`: §15.8 "Access log" gains a paragraph on the Hub's views of a line (`GET /api/me/ai`, and every other Hub view that returns `AccessLine`). Each line carries `decision_kind` (`allow | confirm | deny | rate_limited | other`) and, for `deny`, `deny_code` (the `<reason>` after `deny:`, one of §15.8's fixed lowercase reasons; any other text gives `other`). Both are derived by the Hub from `decision`, which stays as it is. The log's own line format is unchanged.
- Modify: `internal/hub/ai_accesslog.go`: `AccessLine` gains `DecisionKind string \`json:"decision_kind"\`` and `DenyCode string \`json:"deny_code,omitempty"\``; `func decisionKindOf(decision string) (kind, denyCode string)`, called in `parseAccessLine`. `accessWire` is untouched, so `DisallowUnknownFields` still refuses a log line that carries either key. Test: `internal/hub/ai_accesslog_test.go`.
- Modify: `api/openapi.yaml` (the seven operations above, and the new schemas `MyAppsView`, `MyApp`, `MyAppValue`, `MyAppEntry`, `MyAppEntryInput`, `MyAppCredential`, `MyAppAI`, `MyAICompanion`, `MyAITop`, `MyValueBody`, `CredentialProofBody`, `CredentialCreated`, `MyAIView`, `MyAIConnection`, `AccessLine`), `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Test: `internal/httpapi/openapi_test.go`.

**Interfaces:**
- Produces, in `client.ts`, the aliases `MyAppsView`, `MyApp`, `MyAppEntry`, `MyAppCredential`, `MyAIView`, `MyAIConnection` and `AccessLine` (`components['schemas'][…]`).
- Each schema is exactly what the handler writes today. `MyAppCredential.status` is `enum: [active, voided, unavailable, none]`. `CredentialCreated` is `{password: string}` and is marked `x-portcullis-secret: true` (the same marker Plan 6 uses on the enrolment code), so nothing caches or logs it. `AccessLine.decision` is a `string` whose description lists the gate's forms. `AccessLine.decision_kind` is required, `enum: [allow, confirm, deny, rate_limited, other]`; `deny_code` is an optional `string` matching `^[a-z_]{1,32}$`.
- **`decisionKindOf`**, exactly:
  - `allow` → `("allow", "")`; `rate_limited` → `("rate_limited", "")`;
  - `confirm:<id>` with a non-empty `<id>` → `("confirm", "")`. The id stays in `confirmation_id`, as today;
  - `deny:<reason>` with `<reason>` matching `^[a-z_]{1,32}$` → `("deny", <reason>)`;
  - anything else (empty, `deny:` alone, `deny:Bad Reason`, `quarantine`, a case change like `Allow`) → `("other", "")`. It fails closed: `other` enables nothing.

- [ ] **Step 1: Write the failing tests.**
  - `TestDecisionKindOf` (`ai_accesslog_test.go`): the table above, row by row, and that a gate line holding a `decision_kind` key is refused by `parseAccessLine` (the wire format is unchanged).
  - `TestMyAIDecisionKind` (`people_test.go`): `GET /api/me/ai` over a log with one line of each form gives the matching `decision_kind` / `deny_code`, and `decision` is byte-identical to the log's.
  - `TestOpenAPIMyAppsAndAI`. For each of the seven operations, `checkSchema` validates a recorded answer from the existing handler tests' fixtures (`people_test.go`'s My apps fixture with an entry, a value, a credential in each status and an AI companion; `MyAI` with two connections, four lines and both flags). It asserts that no `x-portcullis-schema: todo` remains on them.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run DecisionKindOf ./internal/httpapi/ -run 'MyAIDecisionKind|OpenAPIMyAppsAndAI|OpenAPISchemaTodoCount'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add the two fields and `decisionKindOf`. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm run typecheck`. Expected: PASS. `TestOpenAPISchemaTodoCount` logs seven fewer `todo` operations.
- [ ] **Step 5: Commit** `feat(api): the AI activity decision as decision_kind and deny_code, and OpenAPI schemas for My apps and My AI`.

### Task 2: The pure models: entries, credentials, the AI card, dates

**Files:**
- Create in `ui/apps/people/lib/my-apps/`: `entry.ts`, `cred.ts`, `ai.ts`, `when.ts`, with tests `ui/apps/people/test/my-apps-entry.test.ts`, `my-apps-cred.test.ts`, `my-ai.test.ts`.

**Interfaces:**
- **`entry.ts`:**
  - `APPLIES` and `ENTRY_APPLIES`: the old maps, word for word (`live` → "a change applies at once", … ; entries: `live` → "the app picks it up within about a minute", …). An unknown key gives `''`.
  - `reasonText(r?: {source; group?; groups?}): string`: `group` → "from <group>" ("from one of your groups" without one); `combined` → "from <a, b>" ("from your groups"); `default` → "everyone with access"; `fail-closed` → "the most restrictive value: your groups' settings could not be combined safely"; anything else → `''`.
  - `entryStatus(e, when): string`: "Not set"; "Set by an administrator on <date>"; or "Saved <date> · <ENTRY_APPLIES>".
  - `htmlPattern(p: string): string`: the old rule (strip the outer `^` and the unescaped `$`, then wrap in `(?:…)`).
  - `readEntry(type: string, raw: string | boolean): {value: unknown} | {error: string}`: `bool` → the boolean; `int` → `^-?\d+$`, else "Enter a whole number, or Clear to remove your value."; anything else, empty → "Enter a value, or Clear to remove it.".
- **`cred.ts`:** `credLine(c, user, when): {text: string; warn: boolean; actions: ('create' | 'regen' | 'revoke')[]}`:

  | status | text | actions |
  |---|---|---|
  | `active` | "Password active since <day>" | `regen`, `revoke` |
  | `voided` | "Your password was reset by a restore on <day>; create a new one." (warn) | `create` |
  | `unavailable` | "File sharing isn't available for the username <user>; ask an administrator." (warn; `<user>` is `session.user`, in `<Mono>`) | — |
  | `none` | "No password yet" | `create` |
  | anything else | "Your file-share password's state can't be shown right now." (warn) | — |

  The last row is Review Focus 3, and fails closed.
- **`ai.ts`:**
  - `httpsURL(u)` and `domainOf(agg)`: the old ones;
  - `serverName(label)` and `serverNames(apps): Map<string, string>`, keyed `<instance>\u0000<companion>` (the old rules: never `portcullis-apps`; `-<instance id>` on a clash, then `-<companion>`);
  - `coverage(apps): {covered: string[]; separate: string[]}` (`aggregate === true` only), with `joinNames(names)` ("A, B and C");
  - `decisionOf(line: AccessLine): {kind: 'allow' | 'confirm' | 'deny' | 'rate_limited' | 'other'; words: string; confirmation?: string}`. It reads `line.decision_kind` and `line.deny_code` (Task 1):
    - `allow` → "allowed";
    - `confirm` → "waiting for your confirmation", with `confirmation` = `line.confirmation_id` only when it matches `^[A-Za-z2-7-]{1,64}$`;
    - `rate_limited` → "rate limited";
    - `deny` → "refused: <deny_code with _ as spaces>", or "refused" when `deny_code` is missing or fails `^[a-z_]{1,32}$`;
    - `other`, or any `decision_kind` not in the enum → `other` with the raw `decision` as text.
    - **Fallback only:** when `decision_kind` is absent, it splits `decision` at its first `:` with the same rules as Go's `decisionKindOf`, failing closed to `other`.
  - `lineName(l)`: `<instance>__<tool>`, the tool, or the method;
  - `RECENT = 3`.
- **`when.ts`:** days come from 9.0's `useDay()` ("3 Dec", or "3 Dec 2025" outside the current year; "—" for none), with no date helper of its own. `connWords(c, day, hub)` → "connected 2 Dec · last used 14 min ago · until 2 Jan". The year is left out in the current year, as the mockup draws, and the parts come from Plan 4's `ago`.

- [ ] **Step 1: Write the failing tests.**
  - `my-apps-entry.test.ts`, `applies, reasons, status, pattern and reading` (`htmlPattern('^a|b$')` → `(?:a|b)`; `^\$x$` keeps the escaped `$`; `readEntry('int', 'three')` → the whole-number error; `readEntry('int', '-3')` → `-3`).
  - `my-apps-cred.test.ts`, `each status, and unknown fails closed` (Review Focus 3).
  - `my-ai.test.ts`, `covers only aggregate companions, the rest separate` (`TestMyAICardCovers`: `Tokens` covered; `Wiki <b>` is "connected separately", kept as a plain string).
  - `my-ai.test.ts`, `server names unique, never portcullis-apps` (`TestMyAICardServerNames`, case for case: `gitea`, `gitea-gitea-b`, `grafana`, `portcullis-apps-pa`).
  - `my-ai.test.ts`, `decisions as words, links only for a valid id` (Review Focus 3: `decision_kind: "quarantine"` → `other`; `decision_kind: "deny"` with `deny_code: "<b>"` → "refused"; `confirm` with `confirmation_id: "<b>"` → no `confirmation`).
  - `my-ai.test.ts`, `the structured field wins; the split is only a fallback` (`decision: "allow"` with `decision_kind: "deny", deny_code: "scope"` → refused: scope; with no `decision_kind`, `deny:read_only` → refused: read only and `deny:Bad` → `other`).
  - `my-ai.test.ts`, `https only` (`http://mcp.example.org/mcp`, `https://a b` and `javascript:` → `''`).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/my-apps-entry.test.ts apps/people/test/my-apps-cred.test.ts apps/people/test/my-ai.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): My apps and AI card models`.

### Task 3: The page, the app cards, values and entries

**Files:**
- Create in `ui/apps/people/components/my-apps/`: `my-apps-page.tsx`, `app-card.tsx`, `entry-row.tsx`, `value-row.tsx`, each with a test.
- Modify: `ui/apps/people/app/my-apps/page.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **`<MyAppsPage>`:**
  - Its header is `<h1>My apps</h1>`, the status "The apps you can open, with your own settings in each and where each comes from", and *Refresh* (`data-ma-act="reload"`), which refetches both reads.
  - The intro is "Administrators set most values; the ones with an input are yours to enter."
  - Then come the read-only note while impersonating (Task 6), then `<div data-mai-box>` holding `<ConnectAICard view>` (Task 5), drawn only when `view.ai` has an `https` aggregate URL or any app has AI companions (the old `hasCard`).
  - Then comes `<div data-ma-list>` with one `<AppCard>` per app, in the answer's order.
  - **Empty:** `<EmptyState title="No apps yet" description="No apps are available to you yet.">`.
  - **Read error:** warn "Could not load your apps: <the Hub's text>. Try Refresh." (`role="alert"`).
  - **Loading:** Plan 1's skeleton.
  - Only the newest read draws (TanStack's own ordering; a write's refetch and *Refresh* share the one query).
- **`<AppCard app>`** (`<article data-ma-app="<id>">`):
  - the head: the icon, then the name as a link when `safeURL(app.url)` (new tab, `ExternalLink`), else text;
  - the tags in words: "No access" (warn) for `no_access`, else "No web page" without a URL; "VPN only" for `vpn_only`; "AI" when the app has companions;
  - with `no_access`, the line "You can't open this app now; your own entries stay yours to change.";
  - with no credentials, entries or values but AI companions, "No personal settings. You can use it from your AI assistant: see Connect your AI above.";
  - with nothing at all, the head only (`TestMyAppsCardJS`);
  - then, in a `<dl>`: each credential (`<CredRow>`, Task 4), each entry (`<EntryRow>`), each value (`<ValueRow>`).
- **`<ValueRow v>`** (`data-ma-key`): the label; **the value** (`<b>`); the "fail-closed" tag (warn, a word) when `reason.source === 'fail-closed'`; " · <reasonText>"; and the `APPLIES` line under it.
- **`<EntryRow appID e>`** (`data-ma-entry data-ma-app data-ma-key`):
  - the label `<label for="ma-in-<app>-<key>">`, then the description;
  - the control `data-ma-input data-ma-type="<type>"`: a checkbox for `bool`; a `<select>` with "— choose —" for `enum`; a number input with min, max and unit for `int`; otherwise a text input with `maxlength`, `minlength`, `pattern={htmlPattern(...)}`, `autocomplete="off"` and `spellcheck={false}`;
  - *Save* (`data-ma-act="save"`) and *Clear* (`data-ma-act="clear"`, disabled when unset), both `<Button write>`;
  - the status line `data-ma-status` (`role="status"`) with `entryStatus`, which reads "Saving…" / "Clearing…" while busy, and "Must be yours: no two people of this app can register the same value." for `unique`.
  - Save sends `PUT /api/me/apps/{app}/values/{key}` `{value}` after `readEntry`. A read error shows under the field as `role="alert"` (`.ferr`, with the icon and the words). The Hub's refusal shows its text the same way. Success redraws from the answer, and Clear (`DELETE`) redraws the entry unset. Each write then invalidates `['me-apps']`.
  - A second click while busy does nothing (a per-row sequence, the old `row.maSeq`).

- [ ] **Step 1: Write the failing tests.**
  - `app-card.test.tsx`, `bare card, VPN only, No access with no link` (`TestMyAppsCardJS`, case for case, and `data-ma-app`).
  - `app-card.test.tsx`, `hostile names, values and URLs are text` (Review Focus 5).
  - `value-row.test.tsx`, `value, where it comes from, when it applies, fail-closed in words`.
  - `entry-row.test.tsx`, `controls by type with their constraints` (`data-ma-input`, `data-ma-type`, `data-ma-key`, `data-ma-entry`).
  - `entry-row.test.tsx`, `Save and Clear: the bodies, the status, the inline refusal` (`save` → `PUT … {value: "@bob:example.org"}`; `three` in an `int` → the whole-number error, and no request; a 409 "already registered by another person" → that text as `role="alert"`; `clear` → `DELETE`).
  - `my-apps-page.test.tsx`, `header, Refresh, the list, empty and the read error` (`data-ma-list`, `data-ma-act="reload"`, `data-mai-box` present only with an AI card).
  - `my-apps-page.test.tsx`, `only the newest read draws` (Review Focus 5: two Refreshes, the first answered last).
  - Every component passes vitest-axe, and impersonation disables Save and Clear with `READ_ONLY_REASON`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/my-apps`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the card, entry and list lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): My apps page with app cards, values and entries`.

### Task 4: File-share passwords: Create and Regenerate after a fresh sign-in, shown once; Revoke

**Files:**
- Create in `ui/apps/people/components/my-apps/`: `cred-row.tsx`, `password-dialog.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<CredRow app c view>`** (`<div data-ma-cred data-ma-app data-ma-key data-ma-name data-ma-status-kind="<status>" data-ma-pc="<totp | ''>" data-ma-refusal="<fresh_refusal>">`):
  - The label is "File-share password". Then come `credLine`'s text and its actions:
    - *Create password…* (`data-ma-act="cred-create"`, with the `Lock` icon);
    - *Regenerate…* (`data-ma-act="cred-regen"`, with the `Lock` icon);
    - *Revoke…* (`data-ma-act="cred-revoke"`, outline danger).

    Each is a `<Button write>`.
  - Then `<div data-ma-cred-panel>` (kept, empty: the confirms are dialogs now), the status `data-ma-cred-status` (`role="status"`), and the `info` lines (Server `smb://files.example.org`, Username `bob`) in a `<dl>` with `<Mono>`.
  - **Create:** the click calls `fresh = usePeopleFresh(view.fresh_auth)` with `{pcMethod: app.fresh_pc_method === 'totp' ? 'totp' : undefined, refusal: app.fresh_refusal || undefined}` **first thing, synchronously** (`startFreshAuth`).
    - On a proof, the status reads "Creating your password…" (spinner), and the row sends `POST /api/me/apps/{app}/credentials/{key}` `{code, code_verifier, nonce}` through a `useMutation` with `gcTime: 0`.
    - On success it refetches `['me-apps']`, then opens `<PasswordDialog name password>` with the answer's `password`, and drops the answer.
  - **Regenerate:** Plan 2's `confirm()`:
    - title "Regenerate your file-share password for <name>?";
    - body "Your Mac will ask for the new password; running backups stop. The old password stops working at once." and the fresh line "A fresh sign-in follows.";
    - Cancel (`data-ma-act="cred-cancel"`, focused) and the confirm button "Regenerate" (`data-ma-act="cred-regen-go"`, with the lock icon).

    `onApprove` starts the same flow as Create, inside the click.
  - **Revoke:** Plan 2's `confirm()`:
    - title "Revoke your file-share password for <name>?";
    - body "Everything using it loses access at once; you can create a new one later.";
    - Cancel (`cred-cancel`, focused) and the red confirm button "Revoke" (`data-ma-act="cred-revoke-go"`).

    After it, the row's buttons are off and the status reads "Revoking… this can take up to 30 seconds." with a spinner, while it sends `DELETE …`. Then it refetches.
  - **Refusals:**
    - a `FreshAuthError` shows its message under the row as `role="alert"`; `cancelled` shows nothing; `impersonating` can't occur, because the buttons are disabled;
    - a failed POST or DELETE shows the Hub's text the same way, with the buttons back on. With kind `fresh_auth_required` (7.0's header) it shows "This needs a fresh sign-in." and a *Try again* button that restarts Create inside its own click;
    - the phone-drawn refusal "This needs a stronger sign-in: you don't have a method it accepts yet. Add a security key on your Sign-in page, then reload this page." is the Hub's `fresh_refusal` text, shown before any window opens.
  - A refetch of `['me-apps']`, or unmounting, cancels a flow in progress (`cancelFreshAuth()`).
- **`<PasswordDialog name password onClose>`** (`role="dialog"`, Plan 1's `Dialog`, not dismissible by an outside click), the mockup's `pw_dlg`:
  - the title "Your file-share password for <name>", with the lock icon;
  - `<code data-ma-pw>` with the password and *Copy* (`data-ma-pw-act="copy"`). The status `data-ma-pw-status` reads "Copied.", "Copy failed: select the password and copy it." or "Copy isn't available here: select the password and copy it.";
  - "**This is the only time it is shown.** Save it in your Mac's Keychain when <name> asks. It works only for <name> on this server.";
  - "I've saved it" (`data-ma-pw-act="done"`).

  "I've saved it", Esc, `pagehide`, and a change of the `['me-apps']` data while open all clear it: the state goes to `null`, the node is removed, then `onClose` runs. It follows `ShownOnceSecret`'s rules with this page's own hooks.

- [ ] **Step 1: Write the failing tests.**
  - `cred-row.test.tsx`, `rows by status with their hooks` (`data-ma-cred`, `data-ma-name`, `data-ma-pc`, `data-ma-refusal`, `data-ma-status-kind`, `data-ma-cred-panel`, `data-ma-cred-status`; the four statuses and an unknown one).
  - `cred-row.test.tsx`, `Create opens the sign-in from the click and posts only the proof` (`TestMyAppsFreshAuthOpener`, Review Focus 2):
    - a `window.open` spy is called before `fireEvent.click` returns;
    - the fake popup's proof gives exactly one POST with the body `{code, code_verifier, nonce}` and nothing else;
    - `pcMethod: 'totp'` passes only for `fresh_pc_method: "totp"`.
  - `cred-row.test.tsx`, `a refusal opens nothing and says why` (`fresh_refusal` → no `window.open`; the text inline).
  - `cred-row.test.tsx`, `Regenerate asks, then signs in from Approve; Cancel sends nothing` (`cred-regen`, `cred-regen-go`, `cred-cancel`; Cancel focused).
  - `cred-row.test.tsx`, `Revoke asks, then Revoking…, then reloads; a failure stays inline` (`cred-revoke`, `cred-revoke-go`; the red button).
  - `cred-row.test.tsx`, `a reload cancels the flow in progress` (`PortcullisFreshAuth.cancel`'s site: `cancelFreshAuth` is called once on refetch).
  - `password-dialog.test.tsx`, `shown once, Copy, and nothing kept after I've saved it, Esc, pagehide or a reload` (Review Focus 1: `data-ma-pw`, `data-ma-pw-act`, `data-ma-pw-status`; the query cache has no `password` key; storage is empty).
  - Impersonating: the three buttons are disabled with `READ_ONLY_REASON`, and a click opens nothing.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/my-apps/cred-row.test.tsx apps/people/components/my-apps/password-dialog.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the credential and password lines, `TestMyAppsFreshAuthOpener`, and `startFreshAuth(el, …)` (both lines). Line 1700 (`PortcullisFreshAuth.start`) and line 1712 (`PortcullisFreshAuth.cancel`) are shared keys: add this sub-plan's tests to their entries, and tick each key only if this is the last of its sub-plans to merge (9.0's shared-key table).
- [ ] **Step 6: Commit** `feat(ui): file-share passwords with a fresh sign-in, shown once; Regenerate and Revoke dialogs`.

### Task 5: Connect your AI

**Files:**
- Create in `ui/apps/people/components/my-apps/`: `connect-ai-card.tsx`, `ai-tabs.tsx`, `ai-connections.tsx`, `copy-button.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<ConnectAICard view>`** (`<section aria-labelledby="mai-title">`, `<h2 id="mai-title">` "Connect your AI") has, in order:
  - the intro "Use your apps from Claude or another AI assistant, as yourself. The AI can see and change only what you can. What it reads is sent to the AI provider you use. Deleting things always asks for your passkey in this browser.", and the `<details>` "What's this?" with the old text;
  - with no client offered (`view.ai.clients` empty): "No AI client is offered right now; ask an administrator." and nothing else;
  - **All my apps:** the aggregate URL in `<Mono>` with Copy, then "Covers <covered> (and anything added later)." (or "Covers your Portcullis account (and any app added later)."), plus "<separate> is / are connected separately (below).", then `<AITabs>`;
  - **One app only:** one row per non-aggregate companion: **<label>**, its URL in `<Mono>`, its access words ("read only", or "signs in with <app>" for `app_oauth`), the "community" tag where drawn, Copy, and a "Steps" `<details>`;
  - **Portcullis (administrators):** only when `view.ai.admin_url` is set and https. It shows the URL with Copy and "Manage Portcullis from Claude Code or another client your administrator enabled it for.";
  - **Your AI connections:** `<AIConnections>`.
- **`<AITabs top agg names>`** (`data-mai-tabs`) holds the tabs "Claude desktop / claude.ai", "Claude Code" and "Other MCP clients":
  - each is `role="tab"`, `data-mai-tab="claude" | "claude_code" | "generic"`, with a unique `id`, `aria-controls` and `aria-selected`. Its panel is `role="tabpanel"`, `data-mai-panel="<key>"` and `aria-labelledby`;
  - only the selected tab is in the tab order. ArrowRight and ArrowLeft wrap, and Home and End jump (`TestMyAICardTabs`);
  - the panels carry the mockup's steps word for word: the connector steps with OAuth Client ID `mcp-claude`; the `claude mcp add --transport http --scope user --client-id mcp-claude-code --callback-port 33418 <name> <url>` command, with `serverNames`' name; the generic server URL, the Streamable HTTP transport, Client ID `mcp-generic`, no secret, PKCE S256, redirect `http://127.0.0.1/callback` and scope `mcp:all`;
  - each id, command and URL has a `<CopyButton>` (`data-mai-copy="<value>"`, `aria-label="Copy <what>"`).
- **`<AIConnections>`** (`<div data-mai-mine>`) reads `['me-ai']`.
  - On a read failure: "Your AI connections can't be read right now. Try again later." (warn).
  - Otherwise there is one `<li data-mai-conn data-mai-client="<client>" data-mai-label="<label>">` per connection: **<label>**, `connWords`, and *Disconnect…* (`data-mai-act="disconnect"`, `<Button write>`, with the `Unplug` icon).
  - Each row also has `<div data-mai-conn-panel>` and `data-mai-conn-status` (`role="status"`).
  - With no connections: "No AI connections yet."
  - Then the note "Disconnect ends all your Claude connectors at once. It stops new sign-ins and token refreshes for that client at once; requests already signed in can keep working for up to 5 minutes."
  - **Disconnect keeps its in-place confirm** (notes choice 10). The panel shows "Disconnect <label>? It must ask for your passkey and your consent again to reconnect.", then the red *Disconnect* (`data-mai-act="disconnect-go"`) and *Cancel* (`data-mai-act="cancel"`, which gets the focus when the panel opens).
    - Go sends `DELETE /api/me/ai/connections/{client}`, with the status "Disconnecting…". A 204 refetches `['me-ai']`. A refusal (404, 429, 503) shows the Hub's text in the row as `role="alert"`.
  - **Recent AI activity** is an `<h3>` with ` · older activity isn't loaded` (`data-mai-older`) when `activity_older_not_loaded`, and "(some may be missing right now)" (`data-mai-incomplete`) when `activity_incomplete`.
    - With no lines: "none yet".
    - Otherwise the first `RECENT` lines show, then "All (<n>)" `<details>` with the rest. Each line is `<Mono>{lineName}</Mono>` and a tag of `decisionOf`'s word with its icon (allowed ✓, waiting ⏸, refused or rate limited ✗; never colour alone).
    - A `confirm` line with an id adds "Review on the confirm page ↗", linking `/confirm/?id=<id>` (the people app's route).
    - Times show as a visible `<time>` in Hub time, never only in a `title`.
- **`<CopyButton value label>`** is a `<button>` built on `Button` (not `write`: copying works while impersonating), as in the Part-specific rules.

- [ ] **Step 1: Write the failing tests.**
  - `connect-ai-card.test.tsx`, `covers, one app only, admin URL only for admins and https` (`TestMyAICardCovers` through the DOM; `#mai-title`; no admin row without `admin_url`).
  - `connect-ai-card.test.tsx`, `no client offered` and `no card without AI apps or the aggregate`.
  - `ai-tabs.test.tsx`, `tabs name their panels, one in the tab order, arrow keys, Home and End` (`TestMyAICardTabs`: unique ids, `aria-controls` equal to the panel ids, `data-mai-tabs`, `data-mai-tab`, `data-mai-panel`).
  - `ai-tabs.test.tsx`, `Claude Code commands use the unique server names` (`TestMyAICardServerNames`: each command once, in its `data-mai-copy`).
  - `copy-button.test.tsx`, `copies the exact string and says so` (`data-mai-copy`; a value with `"` and `<` is copied byte for byte).
  - `ai-connections.test.tsx`, `rows and hooks, Disconnect asks in place, Cancel focused` (`data-mai-mine`, `data-mai-conn`, `data-mai-client`, `data-mai-label`, `data-mai-act`, `disconnect`, `disconnect-go`, `cancel`, `data-mai-conn-panel`, `data-mai-conn-status`; Go → `DELETE /api/me/ai/connections/mcp-claude`).
  - `ai-connections.test.tsx`, `activity: three, All, older and incomplete, the confirm link only for a valid id` (`data-mai-older`, `data-mai-incomplete`; Review Focus 3).
  - `ai-connections.test.tsx`, `connections unreadable` (the warn text, and the rest of the card still drawn).
  - Every component passes vitest-axe. Impersonating disables *Disconnect…* and *Disconnect*; Copy and the tabs still work.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/my-apps/connect-ai-card.test.tsx apps/people/components/my-apps/ai-tabs.test.tsx apps/people/components/my-apps/ai-connections.test.tsx apps/people/components/my-apps/copy-button.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the `data-mai-*` lines, `#mai-title` and the three `TestMyAICard*` tests.
- [ ] **Step 6: Commit** `feat(ui): Connect your AI card: tabs, URLs, connections with in-place Disconnect, activity`.

### Task 6: Read-only while impersonating, the Playwright suite and the parity check

**Files:**
- Create: `ui/apps/people/components/my-apps/imp-note.tsx` and its test, `ui/e2e/people-my-apps.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (adds `routeMyApps` only), `ui/parity-ticks.json`.
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data:
  - `_api_me_apps.json`: Nextcloud · Family (quota from `family`, the Matrix id entry), Time Machine (active, `security_key`), Mealie (`no_access`, an `int` entry, a fail-closed value), Shared folders (voided on 18 Dec 2026), Paperless (AI only), and Family share (unavailable for `bob.rossi`). `ai` has the aggregate `https://mcp.example.org/mcp`, Immich (read only, community) and Gitea (`app_oauth`);
  - `_api_me_apps_admin.json`: the same, with `admin_url`;
  - `_api_me_apps_empty.json`;
  - `_api_me_ai.json`: Claude connected, and the four lines of the mockup, the second `confirm:7Q2M-KDWX` with `confirmation_id`;
  - `_api_me_ai_503.json`.

**Interfaces:**
- **`<ImpersonationNote>`** (drawn when `session.impersonation` is set, `role="note"`, with the lock icon) has the mockup's words: "Read-only while you are signed in as someone else: Disconnect, Save, Clear and the file-share passwords are off, and on the confirm page Approve and Decline are disabled (<admin> can't approve AI actions as <target>)." "confirm page" links `/confirm/` only when a confirmation is waiting; otherwise it is text.
- `routeMyApps(page, scenario: 'bob' | 'alice' | 'empty' | 'ai-503' | 'apps-503' | 'refused' | 'imp')` extends 9.0's `routePeople`. The fresh-auth popup is the Plan 1 fixture's fake authorize page.

- [ ] **Step 1: Write the failing tests.**
  - `imp-note.test.tsx`, `the note with the admin and the target, as text`.
  - `people-my-apps.spec.ts`, for each project and theme:
    - `page`: `/my-apps/` shows the AI card first, then the six cards in order, each tag in words; at 390 each card stacks, Copy buttons are 44 px, and there's no horizontal scroll.
    - `tabs and copy`: ArrowRight moves from Claude to Claude Code; Copy writes the exact command (a clipboard permission in chromium; a stubbed `navigator.clipboard` in webkit and firefox).
    - `entry`: `three` in Household size → the inline error and no request; `@bob:example.org` → Saved, with the line drawn.
    - `password`: Create password… on Shared folders → the fake popup → the dialog "Your file-share password for Shared folders" shows the fixture's password; "I've saved it" closes it, and afterwards `page.content()` doesn't contain it (Review Focus 1).
    - `regenerate and revoke`: both dialogs with Cancel focused; Revoke shows "Revoking… this can take up to 30 seconds."
    - `refused`: a `fresh_refusal` → the text inline, and no popup.
    - `disconnect`: in place, then the DELETE.
    - `alice`: the administrators' URL.
    - `empty`, `ai-503` and `apps-503`: the drawn states.
    - `imp` (Review Focus 4): the banner, the note, every write disabled with its reason, and no POST, PUT or DELETE sent (a route spy).
    - The suite visits `/confirm/?id=7Q2M-KDWX` from the "Review" link and finds Plan 8's page.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-my-apps.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and `routeMyApps`.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's lines ticked (the shared keys per Task 4 Step 5).
- [ ] **Step 6: Commit** `test(ui): My apps Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (9f: 56 lines)

Keys are `people.<domain> (Plan 9) | <item>`. Paths are under `ui/apps/people/components/my-apps/` unless they say otherwise. "e2e" means `ui/e2e/people-my-apps.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestMyAppsFreshAuthOpener`; fresh-auth `startFreshAuth(el, …)` (myapps.js:357 and 359, one key) | 4 | `cred-row.test.tsx::Create opens the sign-in from the click and posts only the proof` |
| fresh-auth `PortcullisFreshAuth.start` (myapps.js:230; shared key) | 4 | `cred-row.test.tsx::Create opens the sign-in from the click and posts only the proof` |
| fresh-auth `PortcullisFreshAuth.cancel` (myapps.js:407; shared key) | 4 | `cred-row.test.tsx::a reload cancels the flow in progress` |
| test `TestMyAICardCovers`; id `#mai-title` | 2, 5 | `my-ai.test.ts::covers only aggregate companions, the rest separate`, `connect-ai-card.test.tsx::covers, one app only, admin URL only for admins and https` |
| test `TestMyAICardServerNames` | 2, 5 | `my-ai.test.ts::server names unique, never portcullis-apps`, `ai-tabs.test.tsx::Claude Code commands use the unique server names` |
| test `TestMyAICardTabs`; hooks `data-mai-tabs`, `data-mai-tab`, `data-mai-panel` | 5 | `ai-tabs.test.tsx::tabs name their panels, one in the tab order, arrow keys, Home and End` |
| hook `data-mai-copy` | 5 | `copy-button.test.tsx::copies the exact string and says so` |
| hooks `data-mai-mine`, `data-mai-conn`, `data-mai-client`, `data-mai-label`, `data-mai-act`, `data-mai-conn-panel`, `data-mai-conn-status`; values `data-mai-act="disconnect"`, `"disconnect-go"`, `"cancel"` | 5 | `ai-connections.test.tsx::rows and hooks, Disconnect asks in place, Cancel focused` |
| hooks `data-mai-older`, `data-mai-incomplete` | 5 | `ai-connections.test.tsx::activity: three, All, older and incomplete, the confirm link only for a valid id` |
| hook `data-mai-box`; hook `data-ma-list`; value `data-ma-act="reload"` | 3 | `my-apps-page.test.tsx::header, Refresh, the list, empty and the read error` |
| test `TestMyAppsCardJS`; hook `data-ma-app` | 3 | `app-card.test.tsx::bare card, VPN only, No access with no link` |
| hooks `data-ma-input`, `data-ma-type`, `data-ma-entry`, `data-ma-key` | 3 | `entry-row.test.tsx::controls by type with their constraints` |
| hooks `data-ma-act`, `data-ma-status`; values `data-ma-act="save"`, `"clear"` | 3 | `entry-row.test.tsx::Save and Clear: the bodies, the status, the inline refusal` |
| hooks `data-ma-cred`, `data-ma-name`, `data-ma-pc`, `data-ma-refusal`, `data-ma-status-kind`, `data-ma-cred-panel`, `data-ma-cred-status`; value `data-ma-act="cred-create"` | 4 | `cred-row.test.tsx::rows by status with their hooks` |
| values `data-ma-act="cred-regen"`, `"cred-regen-go"`, `"cred-cancel"` | 4 | `cred-row.test.tsx::Regenerate asks, then signs in from Approve; Cancel sends nothing` |
| values `data-ma-act="cred-revoke"`, `"cred-revoke-go"` | 4 | `cred-row.test.tsx::Revoke asks, then Revoking…, then reloads; a failure stays inline` |
| hooks `data-ma-pw`, `data-ma-pw-act`, `data-ma-pw-status`; values `data-ma-pw-act="copy"`, `"done"` | 4 | `password-dialog.test.tsx::shown once, Copy, and nothing kept after I've saved it, Esc, pagehide or a reload` |

**Lines (ui-parity.md @ `ef572105`):** 1401, 1418–1421, 1664–1714.

## Done when

- Tasks 1–6 are merged in one reviewed Hub PR, after its docs PR (§15.8's `decision_kind` / `deny_code`), and CI is green.
- Every AI activity line the Hub returns carries `decision_kind`, and `decisionOf` reads it (`TestDecisionKindOf`, `TestMyAIDecisionKind`, `my-ai.test.ts`).
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked, the two shared keys per the rule.
- `TestOpenAPISchemaTodoCount` logs seven fewer `todo` operations.
- With `HUB_DEV=1 HUB_UI=next`, people.<domain>'s `/my-apps/` works end to end on the fixture Hub, in three engines, two viewports and both themes, for bob, alice and alice signed in as bob.

## Not in this plan

- The confirm page itself (Plan 8). This page only links to it, and Plan 8 already disables Approve and Decline while impersonating.
- The Hub's instance File sharing tab (Plan 3; `TestIndexFileSharingTab` moved there in 9.0).
- The mail passwords and the Sign-in page (9e). The VPN page (9g).

## Rulings (2026-12-22)

- **Activity decisions are structured (coordinator ruling).** The Hub adds `decision_kind` and `deny_code` to each line (Task 1, with the docs PR first). The UI reads them; splitting `decision` at its first `:` is kept only as a fail-closed fallback when `decision_kind` is absent.
