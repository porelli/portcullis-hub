# Next.js UI — Plan 7.0: Settings shell (tabs, counts, cards, shared refusals) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/settings/`: the page header with its one-line status, the 8 tabs with their amber or red attention counts (summed into the sidebar's Settings count), each tab's jump links, the section frames with every old mount root, and the card kit every Settings card uses (Save / Discard with "No changes" / "N changes", the lock icon of a save that needs a fresh sign-in, the locked-with-reason pattern, the in-use note, plain switches that apply at once). On the Go side, give the refusals the shared kinds `fresh_auth_required`, `in_use` (with `by`) and `last_admin_method`, and extend Plan 4's one `GET /api/nav-counts` read with the Settings counts. Tick the shell's 50 "Settings (Plan 7)" lines.

**Starts after Hub PR #98 (Plan 2), Plan 3 (3a–3f), Plan 4, Plan 5 and Plan 6 are merged.** Plan 8 isn't needed. It is the first of eight sub-plans, each its own Hub PR. **7.0 comes first. After it, 7a–7g are independent of each other** and can run in parallel; each only replaces its own section's placeholder.

| Sub-plan | File |
|---|---|
| **7.0** | `2026-12-22-nextjs-ui-settings-shell.md` (this) |
| 7a | `2026-12-22-nextjs-ui-settings-signin.md` |
| 7b | `2026-12-22-nextjs-ui-settings-network.md` |
| 7c | `2026-12-22-nextjs-ui-settings-storage.md` |
| 7d | `2026-12-22-nextjs-ui-settings-mail.md` |
| 7e | `2026-12-22-nextjs-ui-settings-ai.md` |
| 7f | `2026-12-22-nextjs-ui-settings-servers.md` |
| 7g | `2026-12-22-nextjs-ui-settings-ssh-sources.md` |

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useFreshAuth` / `freshAuth` / `FreshAuthError`, `AppShell` / `NavItem`, `useQueryParam`, `toast` / `Toaster`, `EmptyState`, `Button write`, `useCanWrite`, `READ_ONLY_REASON`, `expectNoA11yViolations`, `expectNoHorizontalScroll`.
- **Plan 2:** `confirm` / `typedConfirm` (`onApprove` run inside the click, `cancelLabel`, `confirmLabel`, `danger`), `NavItem.badges` / `NavBadge`, `parity-ticks.json`, the e2e `routeX(page, scenario)` pattern.
- **Plan 3:** 3a's `ui/parity-moves.json` (7d and 7g add moves to it); 3b's `<LeaveGuardProvider>` / `useLeaveGuard(key, dirty, name)` (`components/instance/leave-guard.tsx`); 3c's `FieldError` (`{error, field, code}` JSON answers) and `ApiError.field` / `code`.
- **Plan 4:** `GET /api/nav-counts` (`navCounts`, `useNavCounts()`, key `['nav-counts']`), the `warn` badge tone, `useHubTime`, `session.time_zone`.
- **Plan 5:** `uiroute.Link` and the `ROUTE_PATHS.hub` rule.
- **Plan 6:** `X-Portcullis-Error-Kind`, `hub.KindOf`, `hub.ErrInUse`, `freshauth.ErrRequired`; `lib/access/fresh.ts` (`useFreshThen`, `useFreshRetry`), `components/ssh/fresh-note.tsx` (`<FreshNote>`); `<SSHSettingsForm>` (7g mounts it).

**Architecture:**
- **Go:**
  - one `setErrorHeaders(w, err)` writes `X-Portcullis-Error-Kind` and a new `X-Portcullis-Error-By` for every error writer. The text bodies don't change, so the frozen old UI, the CLI and the MCP tools see the same answers;
  - `hub.InUseError` carries `By []InUseRef`; the in-use refusals of templates, folders, domains, servers, model providers, host groups and sources use it;
  - `hub.ErrLastAdminMethod` marks the sign-in refusals that would lock every administrator out, and the sign-in methods view gains `off_blocked_code`;
  - `navCounts` gains `settings`, computed from cached state only (no network call), by `Hub.SettingsAttention`.
- **UI:**
  - pure models in `ui/apps/hub/lib/hub-settings/` (`sections.ts`, `attention.ts`, `draft.ts`, `refusal.ts`);
  - components in `ui/apps/hub/components/hub-settings/`. (3c's `components/settings/` and `lib/settings/` are the instance Settings tab's; this plan never touches them.)
  - The section registry `components/hub-settings/sections.tsx` maps each tab to a component. 7.0 registers an `<EmptyState title="Built in Plan 7x">` for each, inside its old mount roots. Each of 7a–7g replaces exactly its own entry.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Icons are lucide (`Lock`, `LogIn`, `Globe`, `Folder`, `Mail`, `Bot`, `Server`, `Terminal`, `GitBranch`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22, with every API change in their notes): `.superpowers/brainstorm/plan7-settings/content/notes.md` ("Design choices to check" 1–6, "API changes I'd want", "Splitting Plan 7") and the header, tabs, jump links and card footers of every `settings-*.html` page (workspace root). The generator `../gen/sbase.py` names the parts: `set_head`, `jump`, `card`, `cfoot`, `sw`, the `.lockt` line. Their words are the copy.
- **The old UI:** `web/settingsnav.js`, `web/index.html` 1005–1140 (the tab and its sections) and the `ROUTES` rows at 1335–1350; `internal/httpapi/webui_settingsnav_test.go`, `webui_uismoke_test.go`.
- **Contract:** §5.1 "Errors", §8.1 (sign-in methods), §11.7 (`nav-counts`).

## Global Constraints

These apply to the whole Plan 7 series and are repeated in every sub-plan.

- Plan 1's, Plan 2's and Plan 4's Global Constraints apply unchanged:
  - the static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes;
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; after Go changes `go vet ./... && go test -race ./... && gofmt -l .`; after UI changes `make ui && make ui-check`);
  - Hub time (`useHubTime`, `session.time_zone`; never the browser's zone).
- **Where the work lands.** One Hub PR on main per sub-plan, behind `HUB_UI=next` + `HUB_DEV=1`. Merge main into the branch before opening it.
- **The contract page first.** Every API change goes in `portcullis-docs/docs/guides/integration-contracts.md` and its Hub copy `web/docs/integration-contracts.md`, in one docs PR per sub-plan that merges before its Hub PR. The plan's first task names it.
- **API changes.** Each one ships in the sub-plan whose UI uses it, with its Go handler and tests, the OpenAPI update (request and response schemas checked by `checkSchema`, `x-portcullis-schema: todo` removed) and the regenerated client (`cd ui && npm run gen:api`, plus the `client.ts` aliases). No back-compat shims and no migrations until a release: a field the new UI replaces may stay for the old UI, the CLI or MCP, but nothing reads both.
- **The old UI is frozen.** `web/` is not edited, except where an API change forces a shared Go handler change; then the old UI must keep working (its `webui_*` tests stay green). Response bodies and status codes the old UI reads don't change: new facts are added fields or headers.
- **Never weaken access control; fail closed.** Every route keeps its listener and its admin check. A fresh-sign-in gate stays on the server: the UI's lock icon is a hint, and the Hub still refuses a save without a proof. An unknown state, kind or enum value never enables a write.
- **Secrets.** Token, password, key and credential fields are write-only. The API never echoes them, and they never appear on argv, in logs, in the audit, in error texts, in URLs, in `localStorage` / `sessionStorage`, in the TanStack cache, or in CI output. A secret input holds only what the admin types, and Discard, a save, closing the sheet or `pagehide` empties it.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim.
- **Confirms:**
  - only Plan 2's `confirm()` / `typedConfirm()`, never `window.confirm` or `prompt`;
  - the safe choice (Cancel, Stay, Keep) has the initial focus, and the destructive button is red;
  - a typed confirm is kept only where the old UI typed one (notes, choice 5);
  - a fresh sign-in starts inside the click (`onApprove`, or the Save click itself), with no `await` before `freshAuth()`.
- **Refusals** show as an inline `role="alert"` next to what they concern (the field, row, card or dialog), never as a toast. Toasts are for successes only. The UI branches only on `ApiError.kind` / `code` / `by`, never on message text.
- **Never colour or a `title` alone.** Every badge, count and state carries its word or an `sr-only` label. A reason the old UI kept in a tooltip is on the page (the locked-with-reason line).
- **Sizes and tokens:** touch targets are at least 44 px (`var(--pc-touch)`); warn and danger text use `--pc-warn-text` / `--pc-danger-text`; `<Mono>` for ids, hostnames, paths, versions, fingerprints, CIDRs and commands.
- **Forms open in sheets** (full screen below `md`). **Tables become stacked cards below `md`**, with every row action visible (no hover-only actions).
- **Hooks.** Every `data-*` hook and id of a ticked parity line stays on its equivalent element.
- **Impersonation.** Every write is a `<Button write>` (or a switch built on it), disabled with `READ_ONLY_REASON` while impersonating. Reads still work.
- **Parity.** A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR. Line refs in the Parity maps are to `docs/superpowers/ui-parity.md` as of commit `71597883` (before 3a's moves).
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}, and asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **A tab switch with unsaved changes.** A dirty card (say Sign-in limits with "2 changes") and a click on the Network tab, an arrow key on the tablist, the sidebar or the browser's Back all ask "Leave Sign-in?" / "Its unsaved changes are lost." with Stay focused. Stay keeps the tab, the draft and the URL. Pinned in Task 4.
2. **No counts to show.** `settings` is `null` in `/api/nav-counts` (a read error, or a caller who can't read it), or every tab's count is 0: no tab and no sidebar item shows a badge, nothing reads "0", and the page works. A count read that fails never blocks the page. Pinned in Task 3.
3. **Hostile or oversized `X-Portcullis-Error-By`.** `instance:<img src=x>`, `a b:c`, a 2 KiB value or 200 refs: invalid refs are dropped, at most 20 are kept, and every kept id renders as text. The Go side never writes a ref that fails the same pattern. Pinned in Tasks 1 and 5.
4. **A Save that needs a fresh sign-in.** The lock-icon Save opens the sign-in window before its click handler returns (no refetch, validation promise or dialog awaited first). A cancelled sign-in leaves the draft and "N changes" untouched and shows nothing. Pinned in Task 5.
5. **A phone at 390 px.** The 8 tabs and a tab's jump links scroll sideways inside their own strips; the page itself never scrolls sideways, and the current tab is scrolled into view on load. Pinned in Task 6.
6. **An old link to a section that isn't a section.** `#settings/updates`, `#settings/bogus` and `/settings/?section=x` land on Sign-in with `?section=signin` (replaced, not pushed) and no error; `/settings/` with no section shows the section shown last in this page load. Pinned in Task 4.

---

### Task 1: Shared refusal kinds: `in_use` with `by`, `last_admin_method` (Go and client)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §5.1 "Errors" (the `X-Portcullis-Error-By` header and the `last_admin_method` kind) and §8.1 (`off_blocked_code`), plus §11.7's `nav-counts` row (Task 2). Docs repo and the Hub copy.
- Create: `internal/httpapi/errheaders.go` (`setErrorHeaders`).
- Modify: `internal/hub/hub.go` (next to Plan 6's `KindOf` / `ErrInUse`: `KindLastAdminMethod`, `ErrLastAdminMethod`, `InUseRef`, `InUseError`, `InUse`, `InUseBy`), `internal/httpapi/ssh_admin.go` (`writeAnyErr`), `internal/httpapi/credentials.go` (`credentialErr`), the `writeAPIErr` helper, `internal/httpapi/server.go` (3c's `writeErr`): each calls `setErrorHeaders` instead of setting the kind header itself.
- Modify the in-use sites (text unchanged, each now `hub.InUse(…)`): `internal/hub/signin.go` (the two "%q is in use by %s" refusals), `folders.go` (the two "shared folder %s is used by %s" refusals), `domains.go` ("%s is used by instance(s) %s"), `servers_revoke.go` (the two "still has %d instance(s)" refusals), `ai_providers.go` ("model provider %s is selected by %s"), `ssh_admin.go` (`DeleteHostGroup`'s grant and host refusals), `sources.go` ("%s is this server's mail provider").
- Modify the lockout sites: `internal/hub/signin.go` (`SetMethod`'s "can't be switched off" refusal when the reason is the administrators', and `addOffHints`), `internal/hub/signin_guard.go` (the "would leave no administrator able to sign in" refusal), `SignInMethodView` (`OffBlockedCode`).
- Modify: `api/openapi.yaml` (`SignInMethodView.off_blocked_code`; the two headers on the shared error responses), `ui/packages/api/src/client.ts` and `client.test.ts`.
- Test: `internal/hub/inuse_test.go`, `internal/hub/signin_guard_test.go`, `internal/httpapi/errheaders_test.go`.

**Interfaces:**
- Produces:

```go
// hub (with Plan 6's KindFreshAuthRequired, KindInUse, KindImpersonating):
const KindLastAdminMethod = "last_admin_method"
var ErrLastAdminMethod = errors.New("last administrator method")

type InUseRef struct {
	Kind string `json:"kind"` // instance | core_page | template | grant | host | folder | domain | provider | server
	ID   string `json:"id"`
}
type InUseError struct {
	Msg string
	By  []InUseRef
}
func (e *InUseError) Error() string      // Msg, today's text exactly
func (e *InUseError) Is(t error) bool     // t == ErrInUse
// InUse is a refusal with its users: &StatusError{Status: status, Err: &InUseError{…}}.
func InUse(status int, by []InUseRef, format string, a ...any) error
func InUseBy(err error) []InUseRef        // errors.As; nil when none
// KindOf (Plan 6) also maps errors.Is(err, ErrLastAdminMethod) → "last_admin_method".

// SignInMethodView gains:
//   OffBlockedCode string `json:"off_blocked_code,omitempty"` // last_admin_method | needed_by_template; set with OffBlocked
```

```go
// httpapi: the one place the refusal headers are written.
// X-Portcullis-Error-Kind: KindOf(err), when not "".
// X-Portcullis-Error-By:   "kind:id,kind:id" from InUseBy(err): refs whose kind matches
//   ^[a-z_]{1,20}$ and id ^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$, at most 20, others dropped.
func setErrorHeaders(w http.ResponseWriter, err error)
```

- **The client.** `ApiError` gains `by?: InUseRef[]` (`{kind: string; id: string}`). `unwrap` reads `X-Portcullis-Error-By` on every error answer (text and JSON), applies the same two patterns and the cap of 20, and drops the header when it is longer than 1600 characters. `X-Portcullis-Error-Kind` is read on JSON answers too, when the body has no `error_kind`.
- **The lockout sites.** A refusal whose reason is that no administrator could sign in to the Hub afterwards wraps `ErrLastAdminMethod` (status 409, text unchanged). `addOffHints` sets `OffBlockedCode: "last_admin_method"` with that reason, and `"needed_by_template"` with `methodNeedersLocked`'s. `SetMethod`'s refusal for a method an enabled template needs is `InUse(409, <the templates as kind template>, …)`.

- [ ] **Step 1: Write the failing tests.**
  - `TestInUseKeepsText`: for each converted site (template, folder ×2, domain, server ×2, provider, host group ×2, source), the refusal's `Error()` equals today's text, `errors.Is(err, ErrInUse)`, `KindOf` is `in_use`, and `InUseBy` lists the users, e.g. the domain case → `[{instance nextcloud-family} {instance immich}]`, the template case → `[{core_page hub} {instance jellyfin}]`.
  - `TestLastAdminMethodKind` (in `signin_guard_test.go`): switching off the last administrators' method → 409, its text unchanged, `KindOf` = `last_admin_method`; the methods view's row has `off_blocked_code: "last_admin_method"`; a method an enabled template needs → `in_use` with `by` the template and `off_blocked_code: "needed_by_template"`.
  - `TestErrorHeaders`:
    - `DELETE /api/domains/team-b.example.org` while two instances use it → 409, the body unchanged, `X-Portcullis-Error-Kind: in_use`, `X-Portcullis-Error-By: instance:immich,instance:nextcloud-family`;
    - a 3c `FieldError` with `code: in_use` answers JSON with both headers too;
    - a ref `instance:<b>` built by a test fake, and 25 refs → the header has the 20 valid ones only;
    - a 400 → neither header.
  - `client.test.ts`, `by refs from the header, filtered and capped`: `instance:a,bad ref,instance:<b>` → `[{kind:'instance',id:'a'}]`; 25 refs → 20; a 2000-character header → `undefined`.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'InUseKeepsText|LastAdminMethodKind' ./internal/httpapi/ -run ErrorHeaders` and `cd ui && npx vitest run packages/api`. Expected: FAIL.
- [ ] **Step 3: Implement.** Convert each site, keeping its text byte for byte. The old UI's `webui_*` tests and MCP tool tests must stay green unchanged.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm test -w packages/api`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): in_use refusals name their users; last_admin_method; one refusal-header writer`.

### Task 2: Settings attention counts in `GET /api/nav-counts` (Go)

**Files:**
- Create: `internal/hub/settings_attention.go`.
- Modify: `internal/httpapi/backups_tab.go` (`handleNavCounts`, `navCounts`), `api/openapi.yaml` (`NavCounts.settings`), `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Test: `internal/hub/settings_attention_test.go`, `internal/httpapi/backups_tab_test.go`.

**Interfaces:**
- Produces:

```go
// One Settings tab's attention (contract §11.7).
type SettingsTabAttention struct {
	Count   int      `json:"count"`
	Tone    string   `json:"tone"`    // "" (count 0) | warn | danger
	Reasons []string `json:"reasons"` // [] when count is 0; plain text, the Hub's own words
}
type SettingsAttention struct {
	// Tabs has every key of SettingsSections, always.
	Tabs  map[string]SettingsTabAttention `json:"tabs"`
	Count int    `json:"count"` // the sum of the tabs' counts
	Tone  string `json:"tone"`  // danger when any tab is danger, else warn when Count > 0, else ""
}
var SettingsSections = []string{"signin", "network", "storage", "mail", "ai", "servers", "ssh", "sources"}
// SettingsAttention reads cached state only: no call to core, Keycloak, a provider or an agent.
func (h *Hub) SettingsAttention(ctx context.Context) SettingsAttention
// navCounts gains:
//   Settings      *hub.SettingsAttention `json:"settings"`        // nil when it can't be read
//   SettingsError string                 `json:"settings_error,omitempty"`
```

- **The rules** (each a count and a reason; a tab's tone is `danger` when any of its reasons is):

| Tab | Counts | Reason (exact words) | Tone |
|---|---|---|---|
| signin | each `core_warnings` key | "<n> core page(s) open with a weak sign-in" | warn |
| signin | `mds_warning` set | "the FIDO list is stale" | warn |
| network | each enrolled domain in `KnownDomains()` whose state isn't `ready` | "<n> domain(s) need attention" | warn |
| storage | each shared folder whose `last_op` ended in an error | "<n> shared folder(s) with a failed apply" | warn |
| mail | a void owed (`VoidOwed`) | "a void of the mail passwords is owed" | warn |
| mail | a mass removal waiting for confirmation | "a mailbox removal waits for your confirmation" | warn |
| mail | the provider held | "the mail server's template change waits for confirmation" | warn |
| ai | AI support on without core's mcp-gate (`Enabled && !GatePresent`) | "AI support is on, but core's mcp-gate isn't installed" | warn |
| servers | each server in state `offline` | "<n> server(s) offline" | danger |
| ssh | each `SSHSettings().Problems` entry | "<n> SSH problem(s)" | warn |
| sources | the last sync not `ok` | "the last template source sync failed" | warn |
| sources | each `missing_templates` instance | "<n> app(s) have no template" | danger |

  A sub-plan that needs another rule adds a row here and to the contract in its own docs PR.
- The handler fills `settings` with the same admin rule as the rest of `navCounts`. It never fails the answer.

- [ ] **Step 1: Write the failing tests.**
  - `TestSettingsAttention`, one case per row: the fixture's two (a domain `team-b.example.org` in state `dns_pending`, and a void owed) give `network {1, warn, ["1 domain needs attention"]}` and `mail {1 warn ["a void of the mail passwords is owed"]}`, `count: 2`, `tone: warn`; an offline server makes `tone: danger`; an empty Hub → every tab `{0, "", []}`.
  - `TestSettingsAttentionNoNetwork`: with fakes that fail the test when called (domains service, Keycloak, the mail provider, agents), `SettingsAttention` still answers.
  - `TestNavCounts` (Plan 4's) gains: `settings` present with all 8 keys; a failing source of one tab gives that tab 0 with nothing else changed.
  - `TestOpenAPINavCountsSettings`: `checkSchema` for `NavCounts`.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run SettingsAttention ./internal/httpapi/ -run 'NavCounts|OpenAPINavCountsSettings'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Pluralise in Go ("1 domain needs attention", "2 domains need attention"). Run `cd ui && npm run gen:api` and export `SettingsAttention`, `SettingsTabAttention`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): Settings attention counts in /api/nav-counts`.

### Task 3: The Settings model, the sidebar count and the tab counts

**Files:**
- Create in `ui/apps/hub/lib/hub-settings/`: `sections.ts`, `attention.ts`, `refusal.ts` (tests `ui/apps/hub/test/hub-settings-sections.test.ts`, `hub-settings-attention.test.ts`, `hub-settings-refusal.test.ts`).
- Modify: `ui/apps/hub/app/hub-shell.tsx` (the Settings item gets `id: 'settings-tab'` and `badges`), `ui/apps/hub/test/layout.test.tsx`.

**Interfaces:**
- **`sections.ts`:**
  - `SECTIONS = [['signin','Sign-in',LogIn], ['network','Network',Globe], ['storage','Storage',Folder], ['mail','Mail',Mail], ['ai','AI',Bot], ['servers','Servers',Server], ['ssh','SSH',Terminal], ['sources','Template sources',GitBranch]] as const`; `type SectionId`.
  - `sectionOf(q: string | null, last: SectionId | null): {section: SectionId; replace: boolean}`: `null` or `''` → `last ?? 'signin'`; a known id → itself; anything else → `signin` with `replace: true`.
  - `rememberSection(s)` / `lastSection()`: module-level, for this page load only (no storage).
  - `sectionHref(s, extra?: Record<string,string>)`: `/settings/?section=<s>[&…]`.
- **`attention.ts`:**
  - `settingsNavBadges(n?: NavCounts): NavBadge[] | undefined`: undefined when `n?.settings` is null or its count is 0; else `[{key:'settings', tone, count, label}]`, `tone` `danger` or `warn`, and the label "<n> setting(s) need attention: <the reasons of every tab joined with ', '>" (the mockup's title: "2 settings need attention: 1 domain needs attention, a void of the mail passwords is owed").
  - `tabBadge(n: NavCounts | undefined, s: SectionId): {count; tone; label} | undefined`: undefined when the count is 0 or unknown; `label` is the tab's reasons joined with "; ".
  - `invalidateSettingsCounts(qc)`: invalidates `['nav-counts']`. Every Settings write calls it when it ends.
- **`refusal.ts`:**
  - `type Refusal = {kind?: string; code?: string; field?: string; by: InUseRef[]; text: string; status: number}`;
  - `refusalOf(err: unknown): Refusal` (an `ApiError` → its parts; anything else → `{by: [], text: String(err), status: 0}`);
  - `isFreshNeeded(r)` (`kind === 'fresh_auth_required'`), `isInUse(r)` (`kind === 'in_use' || code === 'in_use'`), `isLastAdminMethod(r)`;
  - `refHref(ref: InUseRef): string | undefined`: `instance` → `/apps/instance/?id=<id>`; `template` → `/settings/?section=signin&template=<id>`; `folder` → `/settings/?section=storage&folder=<id>`; `domain` → `/settings/?section=network&domain=<id>`; `server` → `/settings/?section=servers&server=<id>`; `provider` → `/settings/?section=ai&provider=<id>`; `grant` / `host` → the Access page's sub-section; `core_page` → `/settings/?section=signin#core-pages`. Every id is `encodeURIComponent`-ed.

- [ ] **Step 1: Write the failing tests.**
  - `hub-settings-sections.test.ts`, `order, labels and fallbacks` (the `TestSettingsSectionsOrder` labels "Sign-in, Network, Storage, Mail, AI, Servers, SSH, Template sources"; `updates`, `bogus` → signin with `replace`; `''` → the last one; `null` with none → signin).
  - `hub-settings-attention.test.ts`, `sidebar sum and label` (the mockup's two reasons → count 2, `warn`, the label above), `danger wins`, and `no badge for null or 0` (Review Focus 2).
  - `hub-settings-refusal.test.ts`, `kind, code and by` and `refs become safe links` (`instance:a b` can't occur after the client filter; `instance:nextcloud-family` → `/apps/instance/?id=nextcloud-family`).
  - `layout.test.tsx`, `nav: #settings-tab [data-badge=settings] is amber with its label`, and red with an offline server.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/hub-settings-sections.test.ts apps/hub/test/hub-settings-attention.test.ts apps/hub/test/hub-settings-refusal.test.ts apps/hub/test/layout.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Settings sections, attention counts in the sidebar, refusal parts`.

### Task 4: The Settings page: header, tabs, section frames, lazy mounts, deep links

**Files:**
- Create in `ui/apps/hub/components/hub-settings/`: `settings-page.tsx`, `settings-tabs.tsx`, `section-frame.tsx`, `sections.tsx`, `section-status.tsx`, each with a test (`sections.tsx` is tested through `settings-page.test.tsx`).
- Modify: `ui/apps/hub/app/settings/page.tsx` (it renders `<div id="tab-settings"><SettingsPage /></div>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<SettingsPage>`:**
  - reads `?section=` through `sectionOf(q, lastSection())`, replacing the URL (`history.replaceState`) when `replace`, and `rememberSection`s it;
  - renders the header: `<h1>Settings</h1>` and the status line (`data-settings-status`) from `<SectionStatusProvider>`, "Loading…" until the section sets it;
  - then `<SettingsTabs>`, then **only the current section's** `<SectionFrame>`. A hidden section isn't mounted, and each visit mounts it fresh, so its queries refetch (`TestSettingsLazyLoadNode`);
  - mounts 3b's `<LeaveGuardProvider>` if the shell hasn't already. Picking another tab while a source is dirty asks first (Review Focus 1).
- **`<SettingsTabs current onPick>`:**
  - `role="tablist"` `aria-label="Settings sections"`; one `<button role="tab">` per section with `id="settings-tab-<id>"`, `data-settings-tab="<id>"`, `aria-controls="settings-<id>"`, `aria-selected`, and `tabIndex` 0 on the current one, -1 on the rest;
  - each shows its lucide icon (`aria-hidden`), its label and, when `tabBadge` gives one, `<span data-settings-count="<id>">` with the count (`aria-hidden`) and an `sr-only` label, amber or red;
  - ArrowRight / ArrowLeft wrap, Home / End jump; each moves the selection and the focus and calls `onPick` (`TestSettingsKeyboardNode`); any other key does nothing and isn't prevented;
  - a pick replaces the URL with `sectionHref(id)` (never a push) and drops the other parameters;
  - below `md` the strip scrolls sideways inside itself (`overflow-x: auto`, `scroll-snap`), and the current tab is scrolled into view on mount.
- **`<SectionFrame id>`:** `<section data-settings-section="<id>" id="settings-<id>" role="tabpanel" aria-labelledby="settings-tab-<id>">` holding the registry's component. 7.0's registry entries render, inside the old mount roots and in the old order:
  - signin: `<div id="signin-root">`;
  - network: `<div id="domains-root">`, `<div id="localnets-root">`, `<div id="vpn-settings-root">`;
  - storage: `<div id="folders-root">`; mail: `<div id="mail-settings-root">`; ai: `<div id="ai-root">`; servers: `<div id="servers-root">`; ssh: `<div id="ssh-settings-root">`; sources: `<div data-sources-root>`;
  - each with `<EmptyState title="Built in Plan 7x">`. A sub-plan replaces its entry and keeps its roots.
- **`sections.tsx`:** `SECTION_COMPONENTS: Record<SectionId, ComponentType<{query: URLSearchParams}>>`. The section gets the page's query, so it can act on its deep links (`?add=` / `?provider=` / `?token=` for Network, `?provider=&field=` for AI): the registry contract is that a section reads them once on mount and then replaces the URL with `sectionHref(id)`.
- **`useSectionStatus(text: string | undefined)`** (`section-status.tsx`): the section sets the header's status line (the mockups' `STATUS` lines, e.g. "7 methods, 5 on · 6 templates, the default is Strong (4.0 / 5) · root is signed in as alice (26 min left)"). `undefined` keeps "Loading…".

- [ ] **Step 1: Write the failing tests.**
  - `settings-tabs.test.tsx`, `eight tabs in order with ids and aria` (`TestSettingsSectionsOrder`: `#settings-tab-signin` … `#settings-tab-sources`, each `data-settings-tab` value, `aria-controls`, the labels).
  - `settings-tabs.test.tsx`, `arrow keys wrap, Home and End jump, other keys pass` (`TestSettingsKeyboardNode`, case for case: ArrowRight from signin → network; ArrowLeft from signin → sources; Home from ssh → signin; End from mail → sources; `x` → not prevented; a click on storage → `/settings/?section=storage` replaced).
  - `settings-tabs.test.tsx`, `tab counts with words` (the mockup: network 1 and mail 1, amber, each with its sr-only label; no badge on the others).
  - `settings-page.test.tsx`, `only the shown section mounts, and each visit mounts it fresh` (`TestSettingsLazyLoadNode`: a spy registry; `mail` mounts mail only; mail again mounts it again; `updates`, `bogus` and `''` with none shown → signin; `''` after mail → mail).
  - `settings-page.test.tsx`, `frames hold the old roots in order` (`TestSettingsNetworkHolds`: `#tab-settings`, every `#settings-<id>` with its `data-settings-section` value and `role="tabpanel"`, and the roots above, in order, inside their frames).
  - `settings-page.test.tsx`, `deep links reach the section once` (`TestSettingsDeepLinksNode`: `?section=network&add=example.org&provider=hetzner` → the network stub gets `add` and `provider`, then the URL is `/settings/?section=network`; `?section=ai&provider=openai&field=api_key` → the ai stub gets both; `?section=bogus` → signin; `?section=ssh` → ssh).
  - `settings-page.test.tsx`, `a dirty card guards the tab switch` (Review Focus 1: a stub registers `useLeaveGuard('limits', true, 'Sign-in')`; clicking Network opens the dialog with Stay focused; Stay keeps Sign-in and the URL; Leave switches).
  - `section-status.test.tsx`, `status line set by the section, Loading… before`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/hub-settings`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, tab, frame, root and settingsnav lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Settings page with 8 tabs, counts, lazy section frames and deep links`.

### Task 5: The card kit: Save / Discard, the lock icon, locked-with-reason, in use, switches that apply at once

**Files:**
- Create in `ui/apps/hub/components/hub-settings/`: `settings-card.tsx`, `card-footer.tsx`, `jump-links.tsx`, `locked-reason.tsx`, `in-use-note.tsx`, `apply-switch.tsx`, each with a test.
- Create: `ui/apps/hub/lib/hub-settings/draft.ts` (test `ui/apps/hub/test/hub-settings-draft.test.ts`).
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`draft.ts`:**

```ts
type CardDraft<T> = {
  draft: T; set: (patch: Partial<T>) => void; changes: number;
  /** true when the server's value changed while the card was dirty. */
  stale: boolean; discard: () => void; saved: (fresh: T) => void;
};
/** changes counts the top-level keys whose values differ (deep-equal), or count(server, draft). */
function useCardDraft<T extends object>(server: T | undefined, opts: {
  guardKey: string; guardName: string; count?: (a: T, b: T) => number;
}): CardDraft<T>;
function changesWords(n: number): string; // 0 → "No changes", 1 → "1 change", n → "<n> changes"
```

  - While `changes > 0` it registers `useLeaveGuard(guardKey, true, guardName)`. A clean card adopts each refetched server value; a dirty one keeps its draft and sets `stale`.
- **`<SettingsCard id title sub? tag? actions? footer? children>`:** `<section class="card" id={id} aria-labelledby>` with an `<h2>`, the sub line, the body and the footer. `id` is the jump-link target.
- **`<CardFooter changes onSave onDiscard saving? fresh? error? saveLabel? extra? words?>`:**
  - the words `words ?? changesWords(changes)` (`data-card-changes`, with the dot icon when dirty; `words` lets a card say what just happened, e.g. 7g's "SSH access switched on"), then `extra`, *Discard* (outline) and *Save* (`saveLabel`, default "Save"), both disabled at 0 changes or while saving;
  - `fresh` puts the lucide `Lock` (`aria-hidden`) before the Save label, and an `sr-only` " (needs a fresh sign-in)"; the click then runs `onSave` synchronously, and `onSave` is expected to start Plan 6's `useFreshThen()`;
  - `error` (a `Refusal`) shows under the footer as `role="alert"`: an `in_use` one renders `<InUseNote>`, a `fresh_auth_required` one renders Plan 6's `<FreshNote retry>`, anything else its text;
  - `stale` shows "Changed elsewhere since you started: Discard to load the new values." (amber).
  - Save and Discard are `<Button write>`.
- **`<JumpLinks items current?>`:** `<nav class="jump" aria-label="On this page">` with one `<a href="#<id>">` per `{id, label}`; a click scrolls to the card (`scrollIntoView({block:'start'})`) and sets `aria-current="true"`; an `IntersectionObserver` keeps `aria-current` on the card at the top. Below `md` it scrolls sideways inside itself.
- **`<LockedReason code? children>`:** `<p class="lockt" data-locked={code}>` with the lucide `Lock` and "Can't be switched off: <reason>." under the control, never a tooltip (notes, choice 4). The control it explains is `disabled` with `aria-describedby` pointing at it.
- **`<InUseNote refusal>`:** "<text>" then "Used by:" and one item per `by` ref: a link from `refHref` when the route exists in `ROUTE_PATHS.hub`, else `<Mono>` text. `role="alert"`.
- **`<ApplySwitch checked label onApply locked? lockedCode? describedBy?>`** (a plain on/off switch that applies at once, notes choice 3):
  - `role="switch"` with `aria-checked`, built on `<Button write>`;
  - the click calls `onApply(next)`; while it runs the switch is busy and keeps its old state; success shows a toast (the caller's words, e.g. "Password is switched on."); a refusal shows inline under it as `role="alert"` and the switch stays as it was;
  - `locked` disables it and renders `<LockedReason code={lockedCode}>{locked}</LockedReason>`.

- [ ] **Step 1: Write the failing tests.**
  - `hub-settings-draft.test.ts`, `changes words` ("No changes", "1 change", "2 changes"), `discard restores`, `a clean card adopts the refetch; a dirty one goes stale`, `the guard registers only while dirty`.
  - `card-footer.test.tsx`, `buttons off at no changes; on with 2 changes`.
  - `card-footer.test.tsx`, `a fresh Save opens the sign-in window inside the click` (Review Focus 4; the shared fresh-auth key): `onSave` wired to `useFreshThen()`; a `window.open` spy records a call before `fireEvent.click` returns; a cancelled sign-in keeps "2 changes" and shows nothing.
  - `card-footer.test.tsx`, `refusals: in use, fresh needed, plain text` (inline `role="alert"`, never a toast).
  - `in-use-note.test.tsx`, `refs as links or text, hostile ids as text` (Review Focus 3: an id `x"><img src=x>` arriving through a fake `ApiError` renders as text and gets no link).
  - `locked-reason.test.tsx`, `reason under the switch, not a tooltip` (the mockup's "Can't be switched off: the last administrators sign in with it, and Strong needs it."; no `title` attribute; the switch is disabled and described by it).
  - `apply-switch.test.tsx`, `applies at once with a toast; a refusal stays inline and the switch is unchanged` (this ticks `#toast`: the toast region is Plan 1's `<Toaster>`, carrying `id="toast"`).
  - `jump-links.test.tsx`, `links scroll to their card and mark the current one`.
  - Every component passes vitest-axe, and impersonation disables Save, Discard and the switch with `READ_ONLY_REASON`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/hub-settings apps/hub/test/hub-settings-draft.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Give Plan 1's `<Toaster>` `id="toast"` if it doesn't carry it yet.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `#toast` and `fresh-auth PortcullisFreshAuth.start`. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Settings card kit: save bar, lock icon, locked reasons, in-use notes, apply switches`.

### Task 6: Playwright suite for the shell, and the parity check

**Files:**
- Create: `ui/e2e/settings-shell.spec.ts`, `ui/e2e/settings-fixtures.ts` (shared by 7a–7g: `routeSettings(page, scenario)` and a `base` scenario every sub-plan extends).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/hub/`: `_api_nav-counts.json` gains `settings` (the mockup's two reasons); `_api_nav-counts_danger.json` (an offline server); `_api_nav-counts_none.json` (`settings: null`).
- Modify: `ui/parity-ticks.json`.

**Interfaces:** `routeSettings(page, scenario: 'base' | 'danger' | 'none' | 'impersonating')` follows Plan 2's pattern. 7a–7g add their scenarios to `settings-fixtures.ts`, each in its own exported `route<Section>` helper, so their PRs don't touch the same lines.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `settings page`: `/settings/` opens on Sign-in; the 8 tabs in order; the network and mail tabs show 1 each with their labels; the sidebar's Settings shows 2, amber; axe passes; no horizontal scroll; no console or CSP errors (`TestSettingsControlsStyled`: the tabs, cards and controls are styled in WebKit too).
  - `old hashes land` (the two route lines): `#settings` → `/settings/`; `#settings/network` → `?section=network`; `#settings/network?add=example.org&provider=porkbun` → `?section=network&add=example.org&provider=porkbun`; `#settings/network?token=example.org`; `#settings/ai?provider=openai&field=api_key`; `#settings/updates` and `#settings/bogus` → Sign-in (Review Focus 6).
  - `keyboard`: focus the Sign-in tab, ArrowLeft → Template sources, focused and shown.
  - `danger and none`: one offline server → the sidebar count is red; `settings: null` → no badges anywhere (Review Focus 2).
  - `phone strips` (Review Focus 5): at 390 px the tablist scrolls inside itself, Template sources can be reached by scrolling it, and `document.scrollingElement.scrollWidth <= clientWidth`.
  - `impersonating`: the tabs still switch; nothing in the shell is a write.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test settings-shell.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helper.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's 50 lines ticked (the Settings row reads at least `50 / 482` once 3a's four moves are in).
- [ ] **Step 6: Commit** `test(ui): Settings shell Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (7.0: 50 lines)

Keys are `Settings (Plan 7) | <item>`. Paths are under `ui/apps/hub/components/hub-settings/` unless they say otherwise. "e2e" means `ui/e2e/settings-shell.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestSettingsSectionsOrder`; ids `#settings-tab-signin`, `#settings-tab-network`, `#settings-tab-storage`, `#settings-tab-mail`, `#settings-tab-ai`, `#settings-tab-servers`, `#settings-tab-ssh`, `#settings-tab-sources`; hook `data-settings-tab` (index.html:1011 and settingsnav.js:11, one key); values `data-settings-tab="signin"`, `"network"`, `"storage"`, `"mail"`, `"ai"`, `"servers"`, `"ssh"`, `"sources"` | 4 | `settings-tabs.test.tsx::eight tabs in order with ids and aria` |
| test `TestSettingsKeyboardNode` | 4 | `settings-tabs.test.tsx::arrow keys wrap, Home and End jump, other keys pass` |
| test `TestSettingsLazyLoadNode` | 4 | `settings-page.test.tsx::only the shown section mounts, and each visit mounts it fresh` |
| test `TestSettingsNetworkHolds`; id `#tab-settings`; hook `data-settings-section` (index.html:1021 and settingsnav.js:12, one key); ids `#settings-signin`, `#settings-network`, `#settings-storage`, `#settings-mail`, `#settings-ai`, `#settings-servers`, `#settings-ssh`, `#settings-sources`; values `data-settings-section="signin"`, `"network"`, `"storage"`, `"mail"`, `"ai"`, `"servers"`, `"ssh"`, `"sources"` | 4 | `settings-page.test.tsx::frames hold the old roots in order` |
| test `TestSettingsDeepLinksNode` | 4 | `settings-page.test.tsx::deep links reach the section once` |
| routes `/^settings\/(network\|ai)\?(.+)$/`, `/^settings(?:\/([a-z]+))?$/` | 6 | e2e `old hashes land` |
| test `TestSettingsControlsStyled` | 6 | e2e `settings page` |
| id `#toast` | 5 | `apply-switch.test.tsx::applies at once with a toast; a refusal stays inline and the switch is unchanged` |
| fresh-auth `PortcullisFreshAuth.start` (ha.js:180, mail.js:257, mail.js:290, servers.js:305: one key) | 5 | `card-footer.test.tsx::a fresh Save opens the sign-in window inside the click` |

The mount roots (`#signin-root`, `#domains-root`, `#localnets-root`, `#vpn-settings-root`, `#folders-root`, `#mail-settings-root`, `#ai-root`, `#servers-root`, `#ssh-settings-root`) are rendered here but ticked by the sub-plan that fills them, with its own mount test. `#ha-section` / `#ha-root` are 7f's, and `#sources-list` is 7g's.

**Lines (ui-parity.md @ `71597883`):** 907–911, 928, 1017, 1019–1039, 1041–1042, 1046–1047, 1049–1050, 1052–1053, 1055–1056, 1060–1061, 1063–1064, 1071, 1074–1075, 1210–1211, 1257, 1287–1288.

## Done when

- Tasks 1–6 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked.
- `TestOpenAPISchemaTodoCount` logs no more `todo` operations than before (this plan adds no route).
- With `HUB_DEV=1 HUB_UI=next`, `/settings/` shows the 8 tabs, the counts and the placeholders on the fixture Hub in three engines, two viewports and both themes.

## Not in this plan

- Every section's content: 7a–7g.
- The update window (Plan 2's Updates page) and the Backups page (Plans 4/5): Settings links to them and doesn't redraw them.
- An Access count in the sidebar (Plan 6's parked §3.9).
