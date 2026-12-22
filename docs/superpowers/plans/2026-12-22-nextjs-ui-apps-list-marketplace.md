# Next.js UI — Plan 3a: Apps list and Marketplace — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/apps/` (the grouped Apps list, its alerts and the sidebar's attention count) and `/apps/marketplace/` (search, chips, cards, the drawer) so that every "Apps, Marketplace, instance pages (Plan 3)" parity line of this area is ticked and pinned by a test. Add the per-instance status summary to `GET /api/instances`, the OpenAPI schemas of every operation 3a calls, and method checks on the five read-only prefix handlers.

**Starts after Hub PR #98 (Plan 2, `feat/ui-updates`) is merged to main.** 3a is the first of six sub-plans. Each one ships as its own Hub PR:

| Sub-plan | File | Area |
|---|---|---|
| **3a** | `2026-12-22-nextjs-ui-apps-list-marketplace.md` (this) | Apps list, Marketplace, drawer, Apps nav count |
| 3b | `2026-12-22-nextjs-ui-apps-instance-shell.md` | instance header, tab bar, Overview, Groups, Access, Logs |
| 3c | `2026-12-22-nextjs-ui-apps-settings-expert.md` | Settings tab, records, editors, save bar, Expert tab |
| 3d | `2026-12-22-nextjs-ui-apps-setup-delete-ops.md` | setup form, delete dialog, op sheet for every op, op error dialog |
| 3e | `2026-12-22-nextjs-ui-apps-data-tabs.md` | Database, Backups, Usage, File sharing, Availability tabs |
| 3f | `2026-12-22-nextjs-ui-apps-mail-ai-vpn.md` | Mail tab and admin view, mail switch dialog, AI tab, VPN tab |

Order: 3a → 3b → 3c → 3d, then 3e and 3f in either order.

**Architecture:**
- On the Go side, `InstanceView` gains `status` (`{running, total, job}`), worked out in one engine call per list. Five prefix handlers get a GET-only check.
- On the UI side, pure model functions in `ui/apps/hub/lib/apps/` turn API data into words, rows and counts. TanStack Query hooks read and poll. Components in `ui/apps/hub/components/apps/` and `components/marketplace/` render.
- `useInstanceActions()` (Enable, Disable and the LAN-only check) is shared with 3b's instance header.
- Two launcher contexts, `SetupLauncher` and `DeleteLauncher`, are the seams that 3d fills in.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Plan 1:** `docs/superpowers/plans/2026-12-21-nextjs-ui-foundation.md` (Interfaces: `api`, `unwrap`, `ApiError`, `usePoll`, `AppShell`, `DataTable`, `Sheet`, `Mono`, `Badge`, `Button write`, `useCanWrite`, `useQueryParam`, `toast`, `NotFound`, `EmptyState`, `expectNoA11yViolations`, `expectNoHorizontalScroll`).
- **Plan 2:** `docs/superpowers/plans/2026-12-22-nextjs-ui-updates.md`, as merged. Consume what it built; don't redo it:
  - `NavItem.badges` / `NavBadge` and `id`;
  - `confirm` / `typedConfirm`, with `body: ReactNode`, `cancelLabel`, `confirmLabel: string | null` (null means a Close-only dialog), `onApprove`, `hooks`, `note`;
  - `useOpProgress().open(instance, opId?)`, `OpSteps`, `opWords`, `useOpRecord`, `useLastOpRecord`, `useStopOp`;
  - `DataTable`'s `rowProps` / `renderCard`;
  - `useMediaQuery`;
  - `ui/parity-ticks.json` and `parity.mjs --check`;
  - the `--pc-danger-text` / `--pc-warn-text` tokens;
  - the e2e `routeX(page, scenario)` fixture pattern;
  - `internal/httpapi/testdata/uismoke/next/hub/_api_*.json`.
- **Mockups** (approved as drawn on 2026-12-22): `.superpowers/brainstorm/plan3-apps/content/` (workspace root): `apps.html`, `marketplace.html`, `notes.md`.
- **The old UI:** `web/index.html` (Apps around lines 3040–4240, drift 3100–3170, missing groups 3175–3220, user sweep 3240–3270, LAN-only 3742–3780) and `web/marketplace.js`.

## Global Constraints

These apply to the whole Plan 3 series and are repeated in every sub-plan.

- Plan 1's and Plan 2's Global Constraints apply unchanged:
  - static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes;
  - the secret rules;
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the old-UI freeze;
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; the Go and UI check commands);
  - the contract page first: its docs PR merges before the Hub PR.
- **Where the work lands.** One Hub PR on main per sub-plan, behind `HUB_UI=next` + `HUB_DEV=1`. Merge main into the branch before opening it.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim.
- **No new dependency.** Forms use plain state with the regexes (Plan 2 ruling R12).
- **Confirms:**
  - only Plan 2's `confirm()` / `typedConfirm()`, never `window.confirm`;
  - the safe choice (Cancel, Stay, Keep going) has the initial focus;
  - the destructive button is red;
  - a fresh sign-in starts inside the approve click (`onApprove`, no `await` before `freshAuth()`).
- **Refusals** show as an inline `role="alert"` next to what they concern: the field, row, item or dialog. Never a toast; toasts are for successes only. An unknown `?filter=`, `?id=` or `?tab=` gets an inline note, never a toast.
- **Never colour or a `title` alone.** Every badge and state carries its word, and every reason the old UI kept in a tooltip is on the page.
- **Sizes and tokens:**
  - touch targets are at least 44 px (`var(--pc-touch)`);
  - danger- or warn-coloured text uses `--pc-danger-text` / `--pc-warn-text`;
  - `<Mono>` for instance and template ids, image refs, paths, env names, versions, archive names and uids.
- **Polling, at today's cadences:**
  - `GET /api/instances` every 15 s;
  - `/api/drift` every 15 s;
  - `/api/instances/missing-groups` and `/api/keycloak/user-sweep` every 60 s;
  - op records as in Plan 2;
  - a tab's own data only while that tab is shown.
- **Hooks.** Every `data-*` / id hook of a ticked parity line stays on the equivalent element. Core e2e's selectors stay: `#mkt-root [data-mkt-card]`, `[data-mkt-search]`, `#mkt-drawer`, `[data-mail-admin-view-open]`, `#cf-typed`, `#cf-approve`.
- **Impersonation.** Every write is a `<Button write>` (disabled, with `READ_ONLY_REASON`, while impersonating). Reads still work.
- **Parity.** A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR.
- **OpenAPI.** Every operation a sub-plan calls gets request and response schemas, checked by `checkSchema` against the Go type. Remove its `x-portcullis-schema: todo` and add the `client.ts` type aliases.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **An instance whose template left the catalog** (its source was removed). The Apps group row uses the template id as the name, with the initial-letter logo. Its row still has its status and actions. The Marketplace doesn't list it, and nothing throws. Pinned in Task 6.
2. **The engine can't be read for one instance** (a worker is unreachable). The new `status` is null with a `status_error`, and that row says "status unknown: <reason>" in muted text. The other rows show their counts, and the header count leaves it out of "running". Pinned in Tasks 2 and 6.
3. **A drift item resolved elsewhere between render and click.** The resolve answers 404 or 409. The message shows under that item, its buttons come back, and a re-check runs. No toast. Pinned in Task 7.
4. **A search with regex characters, capitals or accents** (`next(`, `NEXTCLOUD`, `Immich `). The match is a plain, case-insensitive substring (trimmed). A `?filter=` naming an unknown category shows the inline note "No category x: showing all". Pinned in Task 9.
5. **Impersonation.** Every write in the area is disabled and shows "Read-only while impersonating": Enable, Disable, Start, the drift actions, Create missing groups, Resume cleanup, Back up now, Install… and Add instance. Search, the drawer, Show in Apps, the bypass details and Show progress still work. Pinned in Task 11.

---

### Task 1: Parity moves for lines that belong to Settings

The generator files four lines from `web/index.html` under Plan 3 that are Settings features (Plan 7): the Settings deep-link hooks and source removal. They move rather than being ticked here.

**Files:**
- Create: `ui/parity-moves.json`.
- Modify: `ui/scripts/parity.mjs`, `ui/scripts/parity.test.mjs`, `docs/superpowers/ui-parity.md` (regenerated).

**Interfaces:**
- Produces `ui/parity-moves.json`: `{"<area> | <item>": {"to": "<area>", "why": "<one line>"}}`.
- A moved line is listed and counted under `to`, rendered as `- [ ] <to> | <item> | <at> | <tests> | moved from <area>: <why> | new test: —`. Ticks then use the `to` key.
- The four moves, each to `Settings (Plan 7)`:
  - `hook data-cred`, `hook data-domain-token`, `hook data-token-row`, with the why "Settings deep links (#settings/network?token=…)";
  - `hook data-src-remove`, with the why "Settings → Sources".

- [ ] **Step 1: Write the failing tests** in `parity.test.mjs`:
  - `a move lists the line under its new area`;
  - `a move to an unknown area fails` with `parity move <key>: no such area <to>`;
  - `a move of an unknown line fails`;
  - `the area table counts moved lines under their new area`: Plan 3 reads `| 0 / 511 |`.
- [ ] **Step 2:** Run `cd ui && npx vitest run scripts/parity.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Apply the moves after the area mapping and before the sort.
- [ ] **Step 4:** Run the same command, then `node ui/scripts/parity.mjs`. Expected: PASS. The table reads `Apps, Marketplace, instance pages (Plan 3) | 0 / 511`.
- [ ] **Step 5: Commit** `feat(ui): parity moves for lines filed under the wrong area`.

### Task 2: Per-instance status summary in `GET /api/instances` (Go)

**Files:**
- Modify (first, as a separate docs PR): contract §11.7 "GET /api/instances" in `portcullis-docs/docs/guides/integration-contracts.md`, and the Hub copy `web/docs/integration-contracts.md`.
- Modify: `internal/hub/instances.go` (`InstanceView`), `internal/hub/runtime.go` (a new `StatusSummaries`), `internal/httpapi/instances.go` (`handleInstances`).
- Test: `internal/hub/status_summary_test.go`, `internal/httpapi/instances_test.go`.

**Interfaces:**
- Produces:

```go
// InstanceStatus is an enabled instance's container summary (§11.7, §11.9 "Fine").
type InstanceStatus struct {
	Running int    `json:"running"` // services whose containers are all fine
	Total   int    `json:"total"`   // services
	Job     string `json:"job"`     // "" | done | failed | missing | running | pending
}
// InstanceView gains:
//   Status      *InstanceStatus `json:"status"`                 // null unless enabled, or when unreadable
//   StatusError string          `json:"status_error,omitempty"` // why it couldn't be read
func (h *Hub) StatusSummaries(ctx context.Context, ids []string) (map[string]InstanceStatus, map[string]error)
```

- The rules are the old `statusSummary` (`web/index.html:3054`) exactly:
  - a service is fine when every one of its rows is fine (a job is fine when `job_state=done`, anything else when `state=running`);
  - `job` is `failed` if any job failed, else `missing`, else `done` when all are done, else `running`, else `pending`.
- Make one container list per server (engine) call, not one call per instance.

- [ ] **Step 1: Write the failing tests.**
  - `TestStatusSummaryRules`: table cases from the old JS, including a service with two containers where one is stopped (not fine), a done setup job (`job:"done"`), and a failed job.
  - `TestInstancesListCarriesStatus`: an enabled instance gives `"status":{"running":4,"total":5,"job":""}`, a disabled one `"status":null`.
  - `TestInstancesListStatusErrorPerInstance` (Review Focus 2): with the worker unreachable, its instance has `status:null` and a `status_error`, the others are filled in, and the response is 200.
  - `TestInstancesListOneEngineCallPerServer`: the fake engine records one list call.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run StatusSummary ./internal/httpapi/ -run InstancesList`. Expected: FAIL.
- [ ] **Step 3: Implement.** Compute the summary outside `h.mu` (engine calls never under the lock), then merge it into the views.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS, with no gofmt output.
- [ ] **Step 5: Commit** `feat(instances): status summary per instance in GET /api/instances`.

### Task 3: OpenAPI schemas for 3a's operations; method checks on the prefix handlers

**Files:**
- Modify: `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `internal/httpapi/server.go` (the five handlers), `ui/packages/api/src/schema.d.ts` (regenerated), `ui/packages/api/src/client.ts` (aliases).
- Test: `internal/httpapi/openapi_test.go`, `internal/httpapi/apps_methods_test.go`.

The operations (keep the existing operationIds):

| Operation | Request → response (Go type) |
|---|---|
| `getInstances` | → `InstanceView[]` (`hub.InstanceView`, with Task 2's fields) |
| `getTemplates` | → `CatalogEntry[]` (the handler's list item type, lifted to a named type if anonymous) |
| `getStatus` | → `HubStatus` `{domain, templates, enabled, sources}` (lift the map to a named struct) |
| `getSources` | → `SourceView[]` |
| `getRuntime` | → `RuntimeInfo` |
| `getDrift` / `postDrift` | `{}` → `DriftReport` `{items: DriftItem[], error?}` |
| `postDriftResolve` | `{id, action}` → `{}` |
| `getInstancesMissingGroups` / `postInstancesMissingGroups` | `{id?}` → `MissingGroups[]` |
| `getKeycloakUserSweep` / `postKeycloakUserSweepResume` | `{confirm}` → `UserSweepStatus` |
| `getInstancesOps` | → `map[id]OpSummary` |
| `postTemplatesEnable` / `postTemplatesDisable` | `{id}` → 202 `AsyncOp` |
| `getTemplatesStatusById` | → `ContainerStatus[]` |
| `getInstancesByIdSettings` | → `SettingsPanel` (the whole type tree: 3a's LAN-only check reads `ports` / `port_definitions`; 3c consumes the rest) |
| `getCatalogByIdLogoSvg` | → `image/svg+xml`, `{type: string}` |
| `getCatalogByIdScreenshotsByN` | → `image/png`, `image/jpeg`, `image/webp`, `{type: string, contentEncoding: binary}` |
| `getUsage` | → `UsageView` (host memory and disk, for the Marketplace resource lines) |
| `getDirectory` | → `DirectoryView` (groups with members and users' display names: the users-group counts and `namesLine`) |

**Interfaces:**
- Produces the `client.ts` aliases: `InstanceView`, `InstanceStatus`, `Bypass`, `BypassPath`, `Compat`, `CatalogEntry`, `HubStatus`, `SourceView`, `RuntimeInfo`, `DriftReport`, `DriftItem`, `MissingGroups`, `UserSweepStatus`, `OpSummary`, `ContainerStatus`, `SettingsPanel`, `PortDefinition`, `UsageView`, `DirectoryView`, `DirectoryGroup`, `DirectoryUser`.
- Enums, from the Go constants:
  - `InstanceView.state`: `created|enabled|disabled|deleting|restoring|error|moving|orphaned|unreachable`;
  - `InstanceStatus.job`: `""|done|failed|missing|running|pending`;
  - `Bypass.kind`: `open_host|open_router|public_paths|weak_tls`;
  - `DriftItem.actions[]`: `start|apply|restart|disable|stop|adopt`.

- [ ] **Step 1: Write the failing test** `TestOpenAPIAppsListSchemas`. It runs `checkSchema` for each row above against its Go type, and checks each request schema against the handler's body struct (lift anonymous ones to named types).
- [ ] **Step 2: Write the failing test** `TestReadOnlyPrefixHandlersAreGETOnly` in `apps_methods_test.go`. For each of `/api/sources`, `/api/status`, `/api/templates`, `/api/templates/logs/x`, `/api/templates/status/x`, on the old-UI handler:
  - POST, PUT and DELETE answer 405 with `GET only`, and the Hub fake isn't called;
  - GET still answers 200.
- [ ] **Step 3:** Run `go test ./internal/httpapi/ -run 'OpenAPIAppsList|ReadOnlyPrefix'`. Expected: FAIL.
- [ ] **Step 4: Implement.**
  - Add `if !methodIs(w, r, http.MethodGet) { return }` first in the five handlers.
  - Drop their `x-portcullis-method-check: none` lines. Leave the YAML header's comment, which explains the extension for later use.
  - Write the schemas. Run `cd ui && npm run gen:api`, then add the aliases.
- [ ] **Step 5:** Run `go test ./internal/httpapi/ -v -run 'OpenAPI|ReadOnlyPrefix'`. Expected: PASS, with `TestOpenAPISchemaTodoCount` logging 20 fewer `todo` operations. Then run `cd ui && npm run typecheck`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): Apps list and Marketplace schemas; GET-only checks on the read-only prefix handlers`.

### Task 4: Confirm with a required acknowledgement

**Files:**
- Modify: `ui/packages/ui/src/confirm-dialog.tsx` and its test.

**Interfaces:**
- `ConfirmOptions` gains `ack?: { label: React.ReactNode; hook?: string }`. It renders a checkbox with that label (and the `hook` data attribute) above the footer. The approve button stays disabled until it is ticked, and pressing Enter can't bypass it. Ticking it never moves the focus.

- [ ] **Step 1: Write the failing tests:**
  - `ack keeps approve disabled until ticked`;
  - `ack hook is on the checkbox` (`[data-lan-ack]`);
  - `Enter with ack unticked doesn't approve`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `npm test -w packages/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): confirm dialogs with a required acknowledgement`.

### Task 5: The Apps model and data hooks

**Files:**
- Create in `ui/apps/hub/lib/apps/`: `model.ts`, `bypass.ts`, `attention.ts`, `queries.ts`.
- Test: `ui/apps/hub/test/apps-model.test.ts`, `apps-bypass.test.ts`, `apps-attention.test.ts`, `apps-queries.test.ts`.

**Interfaces:**
- **`model.ts`:**
  - `appName(template: string, catalog?: CatalogMap): string`, where `type CatalogMap = Record<string, CatalogEntry>`. It falls back to the template id.
  - `instName(i: InstanceView, catalog?: CatalogMap): string`. That is `i.name`, else `<App> · <label or id>`.
  - `initials(name): string`, as drawn: "G", "St", "Mx", "Nb" (the first letter, plus the second capital or the next letter when two apps share a first letter in the list).
  - `JOB_WORDS`: the old table, verbatim.
  - `instStatus(i, op?: OpSummary, running?: OpRecord): { text: string; tone: 'success' | 'warn' | 'danger' | 'info' | 'muted' | 'accent'; dot: 'running' | 'partial' | 'stopped' | 'busy' | 'none' }`. The words are the old `instStatus`, plus the mockup's:
    - a running op gives `"<opWords(op).ing> · step <n> of <m>"` (accent, busy);
    - `error` with a failed last op gives `"last <op> failed"`;
    - an unreadable status gives `"status unknown: <status_error>"` (muted).
  - `namesLine(members: string[], users: DirectoryUser[], max: number): string`: the old one.
  - `groupRows(instances, catalog): AppGroup[]`, where `AppGroup = { template: string; name: string; initials: string; multi: boolean; instances: InstanceView[] }`. Groups are sorted by name and instances by `instName`. `multi` comes from the catalog entry's multi-instance flag.
  - `headerLine(instances, attention: Set<string>, runningOps: number, short: boolean): string`. Desktop: `"11 instances of 9 apps · 6 running · 2 need attention · 1 operation running"`. Phone: `"11 instances · 6 running · 2 need attention"`. A filtered list: `"Showing 2 of 11 instances"`. Empty parts are left out.
- **`bypass.ts`:** `TIER_WORDS`, `tierWords`, `bypassPathText`, `bypassLabel`, all verbatim from the old code (`web/index.html:4041–4067`), plus `bypassDetails(b): {host: string; paths: string[]; tier: string; why: string; note?: string}`.
- **`attention.ts`:** `attentionIds(instances, drift?: DriftReport, missing?: MissingGroups[], ops?: Record<string, OpSummary>): Set<string>`. An instance needs attention if it:
  - is a drift item;
  - has a missing group;
  - has a failed last op (`ok:false`, not running);
  - or is in state `error`.

  Also `appsNavBadges(n: number): NavBadge[]` returns `[{key:'attention', tone:'danger', count:n, label:'<n> app instance(s) need attention'}]`.
- **`queries.ts`:**
  - `useInstances()`: key `['instances']`, through `usePoll` at 15000 ms;
  - `useCatalog()`: key `['templates']`, no interval, giving `CatalogMap`;
  - `useRuntime()`: key `['runtime']`, `staleTime: Infinity`;
  - `useDrift()`: 15000 ms;
  - `useMissingGroups()`: 60000 ms;
  - `useUserSweep()`: 60000 ms;
  - `useInstanceOps()`: key `['instance-ops']`, refetched with `['instances']`;
  - `useHubStatus()`;
  - `useDirectory()`: key `['directory']`, no interval (the users-group counts and names).
  - The mutations `useResolveDrift`, `useRecheckDrift`, `useCreateMissingGroups`, `useResumeUserSweep`, `useEnable`, `useDisable` each invalidate `['instances']`, `['drift']`, `['missing-groups']` and `['instance-ops']` as they apply.

- [ ] **Step 1: Write the failing tests.** Each one replaces an old webui test, named in the Parity map.
  - `statusSummary words` (TestHubStatusSummary, TestHubInstStatus):
    - `{running:5,total:5,job:'done'}` → `"running · 5 of 5 · setup job done"` (success);
    - `{4,5,''}` → `"running · 4 of 5"` (warn);
    - `{0,2,''}` → `"not running · 0 of 2"` (danger);
    - `{running:2,total:2,job:'failed'}` → danger;
    - `created` → `"not started yet"`, `disabled` → `"stopped"`, `deleting` → `"delete not finished"`, `restoring` → `"restore not finished"`;
    - `error` with `error:"the template's compose file refers to a missing image"` → `"can't run: …"`;
    - an enable op at step 2 of 4 → `"Enabling · step 2 of 4"`.
  - `namesLine` (TestHubNamesLine): 6 members with max 4 → `"Anna, Lea, Marco, Tom, … +2"`, using display first names, sorted.
  - `bypass labels` (TestHubBypassBadgeWords): each kind's words, e.g. `"Public path: /share/…"`, `"Open on the VPN: whole host"`, `"No certificate asked: public TLS"`, and `+1` for a second path.
  - `escapes nothing by hand` (TestHubInstLineEscapes): a label `<img src=x onerror=1>` comes back as the same string (React escapes it; the model never builds HTML).
  - `groupRows`: the `apps.html` fixture gives 9 groups, Nextcloud with 2 instances and `multi:true`, and the unknown template `ghost` keeps its own group, named `ghost` (Review Focus 1).
  - `headerLine`: the three strings above.
  - `attentionIds`: the fixture gives `{gitea, homeassistant}`. `appsNavBadges(2)` gives count 2, danger, and the label "2 app instances need attention".
  - `useInstances polls at 15 s`, `useDrift at 15 s`, `useMissingGroups at 60 s`, with fake timers.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/apps-`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Apps model, bypass words, attention count and data hooks`.

### Task 6: Instance actions, the launchers, and the Apps table

**Files:**
- Create in `ui/apps/hub/components/apps/`: `instance-actions.tsx` (`useInstanceActions`, `<InstanceActions>`), `launchers.tsx` (`SetupLauncherProvider`, `DeleteLauncherProvider`, `useSetupLauncher`, `useDeleteLauncher`), `lan-only.ts`, `apps-table.tsx`, `bypass-button.tsx`, `status-badge.tsx`, `app-logo.tsx`, each with a `*.test.tsx`.
- Modify: `ui/apps/hub/app/hub-shell.tsx` (mount the launcher providers inside `OpProgressProvider`).

**Interfaces:**
- **`lan-only.ts`:** `lanOnlyOpenPorts(panel: SettingsPanel): {label: string; port: string}[]` is the old `confirmLanOnly` filter exactly (`web/index.html:3747–3759`). An unreadable panel gives `[]`: warn, never block.
- **`useInstanceActions(id)`** returns `{ enable(): Promise<void>; disable(): Promise<void>; busy: boolean }`:
  - **`enable`**:
    1. GET the settings panel. If `lanOnlyOpenPorts` isn't empty, ask with `confirm` and stop if the answer is no. The confirm:
       - `title: "Enable <id>?"`;
       - `body`: one line per port, "<label> will listen on every interface of this server. Make sure your firewall or router blocks port <port> from the internet; Docker-published ports bypass ufw.", then "To listen on one LAN address instead, set the port's bind address under Settings → Host Ports (or use the doctor's Rebind… after enabling).";
       - `ack: {label: "I have checked that this port is / these ports are blocked from the internet.", hook: 'data-lan-ack'}`;
       - `hooks: {approve: 'data-lan-go', cancel: 'data-lan-cancel'}`;
       - `confirmLabel: 'Enable'`.
    2. POST `/api/templates/enable {id}`.
    3. `useOpProgress().open(id, op_id)`.
  - **`disable`**: a `confirm` with `title: "Disable <id>?"`, `body: "Disable <id> and remove its containers? Its data, settings and backups are kept; Enable starts it again."`, `confirmLabel: 'Disable'` and `danger`. Then POST `/api/templates/disable`, then open the sheet.
  - An `ApiError` shows in the dialog (`onApprove`), or under the button when no dialog was open.
- **`<InstanceActions inst op>`** (`data-inst-act="<id>"`) renders:
  - while an op runs, *Show progress* (`data-op-show="<id>"`, label `"<short>… show progress"` as in the old `opCardText`);
  - for `deleting`, nothing;
  - for `restoring`, *Open Backups* (a link to `/apps/instance/?id=&tab=backups`);
  - otherwise the toggle `data-inst-toggle="<id>" data-enable="1|0"`, labelled Enable or Disable.

  A refused compat verdict disables Enable, and the reasons are on the page, never only in a tooltip.
- **Launchers** (3d replaces the bodies, not the API):
  - `useSetupLauncher(): { open(template: string, opts?: {another?: boolean}): void }`;
  - `useDeleteLauncher(): { open(id: string): void }`.
  - Until 3d, both providers open `confirm({title: 'Set up <App>' | 'Delete <id>?', body: 'This form arrives with Plan 3d.', confirmLabel: null})`. The dev-only flag makes this acceptable for one PR.
- **`<AppsTable groups attention ops>`:**
  - **Group rows** (`data-app-block="<template>"`) show the logo (`<AppLogo template>`: `/api/catalog/<id>/logo.svg` as an `<img alt="">`, falling back to the initials), the name and "<n> instance(s)". For a multi-instance app they add *Add instance* (`data-add-instance="<template>"`), a `<Button write>` that calls `useSetupLauncher().open(t, {another:true})`.
  - **Instance rows** (`data-inst-line="<id>"`) have:
    - the name, linked to `/apps/instance/?id=`, with the `<Mono>` id after it;
    - the address: the main host as `<a target=_blank rel=noopener>`, plus "+n", or "no web page" (`data-no-web-page`), or "managed by Portcullis" (`data-managed-by-portcullis`) for a mail provider;
    - the users group with its member count, or a `missing` badge;
    - the `<StatusBadge>`, plus the bypass buttons;
    - the main action (`<InstanceActions>`);
    - a ⋯ `DropdownMenu` (`aria-label="More actions for <name>"`) holding Open page, Open app ↗, Back up now (POST `/api/instances/{id}/backups`, opening the sheet), Logs (`?tab=logs`), and Delete… (`useDeleteLauncher().open`).
  - "last enable failed · show steps" opens the failed op in the sheet.
  - Below `md`, the rows stack as cards under their group header, with the main action full width plus ⋯ (DataTable `renderCard`).
- **`<BypassButton b inst scope>`** is an amber outline `<button aria-expanded aria-controls="bypass-<scope>-<id>-<i>" data-bypass-toggle data-bypass-kind="<kind>">` showing `bypassLabel`. It opens `<div id="bypass-…" data-bypass-details>` below the row, holding Host, Paths, TLS tier, Why and the admin's note. The open state survives a poll.
- **`<StatusBadge>`** is a soft badge with a dot and its words, keeping the old `data-compat-badge` on the compat verdict badge.

- [ ] **Step 1: Write the failing tests.** Use the fetch mock with the `apps.html` fixtures.
  - `rows match the mockup` (TestHubAppsPageStatic):
    - 11 instance rows under 9 groups;
    - `nextcloud-family` shows `running · 4 of 5` and the ⋯ items;
    - `paperless-ngx` shows *Open Backups*;
    - `jellyfin` shows "Enabling · step 2 of 4" with `data-op-show`;
    - `samba` shows "no web page";
    - `stalwart` shows "managed by Portcullis".
  - `compat badge and refused Enable` (TestHubAppsPageCompat): a `compat.verdict:'refused'` instance gets `[data-compat-badge]` "can't run here", a disabled Enable, and its reasons in the row.
  - `bypass button opens details below the row` (TestHubBypassCardAndDetails, TestHubBypassWired): `aria-expanded` toggles, the details hold the tier words, and a re-render with the same data keeps it open.
  - `Enable asks LAN-only with a required tick` (data-lan-ack, data-lan-go, data-lan-cancel): Enable stays disabled until `[data-lan-ack]` is ticked, Cancel sends no POST, and the approve POSTs `{id}` and opens the sheet.
  - `Enable without LAN-only ports posts at once`; `an unreadable settings panel doesn't block`.
  - `Disable asks with the mockup's words; Cancel is focused`.
  - `Add instance opens the setup launcher with another:true`, and `Install opens it` (spy provider).
  - `Delete… opens the delete launcher`.
  - `unknown template keeps its row` (Review Focus 1).
  - `status unknown row` (Review Focus 2).
  - `phone: rows stack as cards` (`matchMedia` at 390 px).
  - Each component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/apps`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the row, toggle, bypass and LAN lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Apps table grouped by app, instance actions with the LAN-only check, bypass details`.

### Task 7: The Apps page, its alerts, and the Apps nav count

**Files:**
- Create in `ui/apps/hub/components/apps/`: `apps-page.tsx`, `admin-hint.tsx`, `user-sweep-alert.tsx`, `drift-alert.tsx`, `missing-groups-alert.tsx`, each with a `*.test.tsx`.
- Modify: `ui/apps/hub/app/apps/page.tsx` (render `<AppsPage/>` in `<div id="tab-apps">`), `ui/apps/hub/app/hub-shell.tsx` (the Apps nav item), `ui/parity-ticks.json`.

**Interfaces:**
- **The page:**
  - The header has the title "Apps", `headerLine` as its status, and the primary *Add app* (`data-add-app`), a link to `/apps/marketplace/`.
  - The alerts follow, in this order: `#admin-hint`, `#user-sweep`, `#drift`, `#missing-groups`. Then the table in `#apps-root`.
- **`?filter=<template>`:**
  - It shows the chip "Showing <App> only" (`data-apps-chip`) with a clear button (`data-apps-filter-clear`, `aria-label="Show every app"`).
  - An unknown template shows "Showing <id> only" plus "<App> has no instances any more." and *Show every app*.
  - Links with `data-apps-filter="<template>"` (Marketplace → Show in Apps) set it.
- **Empty list:** "No apps installed yet", with "“Add app” opens the Marketplace." and *Add app*.
- **`<AdminHint>`:** `useSession().bootstrap_admin` shows "You’re signed in as the built-in admin, which can’t use apps. Invite yourself as a person to use them."
- **`<UserSweepAlert>`** (`#user-sweep`), shown when the sweep is paused:
  - the title "LLDAP looks wrong — stale-record cleanup paused" and the server's reason;
  - an inline "Type resume to confirm" input (`#user-sweep-confirm`);
  - *Resume cleanup* (`data-user-sweep-resume`), disabled until the value is exactly `resume`; it POSTs `{confirm}`.
- **`<DriftAlert>`** (`#drift`):
  - the title "State drift", with *Re-check* (`data-drift-recheck`, POST `/api/drift`);
  - `report.error` shows as "Docker unreachable: <error>";
  - each item (`data-drift-item="<id>"`) has an id link, then "<message> · <running>/<total> running", then one button per action (`data-drift-id`, `data-drift-action`). The labels are the old `DRIFT_ACTIONS`, with "…" when the action confirms.
  - The confirm words are the old `meta.confirm` with `%s` replaced, plus the mockup's second line for disable ("Its data, settings and backups are kept; Enable starts it again."). Disable and Stop & remove are red.
  - While one action runs, the pressed button shows the old busy words ("Disabling…", "Applying…", "<Label>…") and the item's other buttons are disabled.
  - An error shows in `data-drift-error` under the line, and a re-check follows (Review Focus 3).
  - Success shows the toast "<id>: <label> done".
- **`<MissingGroupsAlert>`** (`#missing-groups`): the title "Missing groups · nobody can sign in to these apps"; *Create missing groups* (`data-create-groups=""`) when any is creatable; per app, "<id> missing: <groups>" with *Create* (`data-create-groups="<id>"`). It POSTs `{id?}` and shows the toast "Groups created".
- **Nav:** the Apps item gets `id: 'apps-tab'` and `badges: () => appsNavBadges(attentionIds(...).size)`, fed by shell-level `useInstances`, `useDrift`, `useMissingGroups` and `useInstanceOps`.

- [ ] **Step 1: Write the failing tests.**
  - `renders in #tab-apps and #apps-root`.
  - `header line and Add app link`.
  - `admin hint only for the bootstrap admin`.
  - `user sweep: Resume enabled only on exactly "resume", posts {confirm:"resume"}`.
  - `drift: busy words, other buttons disabled, error under the item` (TestDriftRenderWithErrorBox, TestDriftResolveBusyState).
  - `drift confirm uses the old words; Cancel focused; no POST on cancel`.
  - `drift 404 shows inline and re-checks` (Review Focus 3).
  - `missing groups: Create posts {id}; Create missing groups posts {}`.
  - `filter chip, unknown filter note, Show every app`.
  - `empty: No apps installed yet`.
  - `nav: #apps-tab [data-badge=attention] reads 2 with its label` (hub-shell test).
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/apps apps/hub/test/layout.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, alert, drift and nav lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Apps page with drift, missing groups, user-sweep alerts and the attention count`.

### Task 8: The Marketplace model

**Files:**
- Create: `ui/apps/hub/lib/marketplace/model.ts`, test `ui/apps/hub/test/marketplace-model.test.ts`.

**Interfaces:**
- `CATEGORY_ORDER` is the old order (`web/marketplace.js`), with `Other` last.
- `categoryOf(t: CatalogEntry): string`.
- `type MktFilters = { works: boolean; sso: boolean; ai: boolean; multi: boolean; noweb: boolean; installed: boolean }`.
- `matches(t, q: string, f: MktFilters, installed: Set<string>, runtime: RuntimeInfo): boolean`: a trimmed, case-insensitive substring of the name, id, description and tags, never a regex.
- `categoryCounts(list, q, f, …): Record<string, number>`: counts that follow the search and the filters.
- `cardBadges(t): {label: string; meaning: string}[]` (SSO, `SSO*`, Group Access, Group Admin, the auth kind, No web page, AI support, Managed by Portcullis).
- `compatLine(t, runtime): {verdict: 'ok' | 'limited' | 'refused'; words: string; reasons: string[]}`: "works, with limits", or "can't run here" with the reason line.
- `resourceWarnings(t, host: UsageView): string[]`: the old `TestMarketplaceResourceWarningsNode` sentences, e.g. "needs ≥ 4 GiB RAM more than this server has (3 GiB)".
- `deepLink(params: {filter?: string; id?: string}, catalog): {category?: string; id?: string; note?: string}` gives the inline note "No category x: showing all" or "No app x: showing all".
- `isStale(fetchedAt, now)` is the old stale rule (TestMarketplaceStaleNode).

- [ ] **Step 1: Write the failing tests.** Each one replaces an old Node test of `webui_marketplace_test.go` with the same fixtures:
  - `search` (TestMarketplaceSearchNode): includes Review Focus 4's inputs;
  - `filters` (TestMarketplaceFiltersNode);
  - `category order` (TestMarketplaceCategoryOrderNode);
  - `other category` (TestMarketplaceOtherCategoryNode);
  - `cards badges and compat` (TestMarketplaceCardsNode);
  - `deep links` (TestMarketplaceDeepLinksNode): `?filter=mail` and `?id=nextcloud`, plus the unknown cases;
  - `stale` (TestMarketplaceStaleNode);
  - `resource warnings` (TestMarketplaceResourceWarningsNode);
  - `counts follow search and filters`: "kanban" gives every count 0.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/marketplace-model.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Marketplace model: search, categories, filters, badges, compat and resources`.

### Task 9: The Marketplace page and cards

**Files:**
- Create in `ui/apps/hub/components/marketplace/`: `marketplace-page.tsx`, `mkt-card.tsx`, `mkt-chips.tsx`, each with a `*.test.tsx`.
- Create: `ui/apps/hub/app/apps/marketplace/page.tsx` (it renders `<div id="mkt-root"><MarketplacePage/></div>`).
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **The header:** the crumbs "Apps / Add an app" (the Apps link carries `data-goto-tab="apps"`); the title "Marketplace"; and the status "<n> apps from <s> sources · <k> installed" from `useHubStatus`.
- **The search** is `<input type="search" data-mkt-search aria-label="Search apps">`, full width on the phone.
- **The chip rows:**
  - categories (one at a time), `data-mkt-cat="<cat>"`, `aria-pressed`, showing their count;
  - filters (any number), `data-mkt-toggle="<key>"`, labelled Only Works here, SSO, AI, Multi-instance, No web page, Installed.
  - On the phone both rows scroll sideways, with 44 px chips.
- **The grid** is grouped by category, with `data-mkt-for="<cat>"` sections. Each card (`data-mkt-card data-id="<template>"`) has:
  - the logo, the name and the mail-server badge (`data-mail-badge`);
  - the source (portcullis in teal, community grey);
  - the description, the badges (`cardBadges` words; the meanings are in the drawer) and the tags;
  - the footer: the compat line (`data-compat-badge`), "in use · n instance(s)", then:
    - for an installed app, *Show in Apps* (`data-apps-filter="<t>"`), plus *Add instance* (`data-add-instance`) when it is multi-instance;
    - otherwise *Install…* (`data-install="<t>"`, `<Button write>`), disabled with the red reason line when refused;
  - *Details* (`data-mkt-open="<t>"`), which opens the drawer and sets `?id=`.
  - "Managed by Portcullis" apps (`data-managed-by-portcullis`) show no Install.
- **Empty** (`data-mkt-empty`): "No app matches “<q>” with these filters.", the active filters' names, and *Clear filters* (`data-mkt-clear`).
- **A read error:** "Couldn’t read the templates: <error>" with *Try again*, in a `role="alert"`.
- **A refresh** keeps the DOM nodes and the focus (TestMarketplaceRefreshKeepsNodes); *reload* (TestMarketplaceReloadNode) refetches `['templates']`.

- [ ] **Step 1: Write the failing tests.** Use the `marketplace.html` fixture.
  - `renders #mkt-root cards with hooks` (TestMarketplaceJSSafe: no element uses innerHTML; a description with `<script>` renders as text).
  - `search narrows and counts follow`.
  - `category chip and toggles`.
  - `refused card says why and Install is disabled`.
  - `Show in Apps links to /apps/?filter=nextcloud`.
  - `Install opens the setup launcher`.
  - `empty state and Clear filters`.
  - `read error with Try again`.
  - `unknown ?filter= note` (Review Focus 4).
  - `refresh keeps the focused card's Details button focused`.
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/marketplace`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the Marketplace page lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Marketplace page with search, chips and cards`.

### Task 10: The Marketplace drawer

**Files:**
- Create: `ui/apps/hub/components/marketplace/mkt-drawer.tsx` and its test.
- Create: `ui/packages/ui/src/safe-html.tsx` and its test; export it from `index.ts`.
- Modify: `marketplace-page.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **`<SafeHtml html: string className?>`** handles the HTML the Hub sanitised (the old UI set it with `innerHTML`). The spec bans `dangerouslySetInnerHTML` of server data, so it is never used. Instead:
  - it parses with `new DOMParser().parseFromString(html, 'text/html')`;
  - it rebuilds React elements from an allowlist: `p`, `br`, `ul`, `ol`, `li`, `strong`, `b`, `em`, `i`, `code`, `pre`, `blockquote`, `h3`, `h4`, `a`;
  - other elements keep their text and lose the tag; attributes are dropped;
  - `a` keeps only an `http:` / `https:` `href`, with `target="_blank" rel="noopener noreferrer"`;
  - `script` and `style` elements are dropped with their text.
  - 3b's sign-in notes reuse it.
- `<MktDrawer id onClose>` is a `Sheet` with `id="mkt-drawer"`: `side="right"`, 600 px wide, from `md` up, and a full-height bottom sheet below. Its parts:
  - **The header:** the logo and name; "Homepage ↗ · Source ↗ · <category> · from <source>".
  - **The sections**, in this order:
    - About: `manifest.long_description_html` (the Hub's sanitised Markdown) through `<SafeHtml>`, else `manifest.description` as text;
    - Sign-in notes: `manifest.auth.notes_html` through `<SafeHtml>`;
    - "<n> settings · Required: <labels>";
    - Capabilities (each badge with its meaning);
    - Resources (with `resourceWarnings`);
    - On this server (the compat words and reasons);
    - Screenshots: `<img>` from `/api/catalog/<id>/screenshots/<n>`, with alt text from its caption.
  - **The sticky footer** holds Show in Apps, Add instance or Install…. A create button closes the drawer, then calls `useSetupLauncher().open`.
  - Esc and × (`data-mkt-close`) close it and remove `?id=`. The focus returns to the card's Details.

- [ ] **Step 1: Write the failing tests:**
  - `opens from Details and ?id=` (TestMarketplaceDrawerNode);
  - `Esc closes and focus returns to Details`;
  - `safe-html.test.tsx::keeps the allowlist and drops the rest`: `<p>a <strong>b</strong><img src=x onerror=1><script>x</script><a href="javascript:1">l</a><a href="https://e.org">e</a></p>` renders `p`, `strong`, the text "l" with no link, and one link to `https://e.org` with `rel="noopener noreferrer"`. There is no `img`, no `script` and no `on*` attribute;
  - `resources warn more than this server has`;
  - `create closes then opens the launcher`;
  - `unknown ?id= shows the note, no drawer`;
  - vitest-axe passes with the drawer open.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/marketplace/mkt-drawer.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the drawer lines.
- [ ] **Step 6: Commit** `feat(ui): Marketplace drawer as a right sheet on desktop and a full sheet on the phone`.

### Task 11: Playwright suite for 3a, and the parity check

**Files:**
- Create: `ui/e2e/apps.spec.ts`, `ui/e2e/marketplace.spec.ts`, `ui/e2e/apps-fixtures.ts`.
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/hub/`: `_api_instances.json`, `_api_templates.json`, `_api_status.json`, `_api_runtime.json`, `_api_drift.json`, `_api_instances_missing-groups.json`, `_api_keycloak_user-sweep.json`, `_api_instances_ops.json`, `_api_usage.json`, plus a logo SVG. The data is the mockups'.

**Interfaces:**
- `routeApps(page, scenario: 'idle' | 'empty' | 'sweep-paused' | 'drift-error' | 'impersonating' | 'catalog-error')` uses `page.route()`.

- [ ] **Step 1: Write the failing specs.** For each project and theme:
  - `apps list`: 11 rows; `#apps-tab [data-badge=attention]` reads 2; the alerts are present; axe passes; no horizontal scroll at 390 px; no console or CSP errors.
  - `old hash #apps lands on /apps/`; `#marketplace?filter=mail` lands on the filtered page.
  - `row menu` (keyboard): opens with Enter, and every item is reachable with the arrows.
  - `LAN-only enable`: Enable on samba → the dialog → Enable is disabled → tick → Enable → the sheet opens.
  - `drift confirm` keeps Cancel focused.
  - `marketplace`: search "next" leaves Nextcloud; a chip; Details opens `#mkt-drawer` (right at desktop, bottom on the phone); Esc returns the focus. This keeps core's selectors `#mkt-root [data-mkt-card]`, `[data-mkt-search]` and `#mkt-drawer`.
  - `impersonating` (Review Focus 5): every listed write is disabled and says "Read-only while impersonating", while the drawer and the bypass details still open.
  - `long names on the phone`: a 60-character label and hostname truncate with a `title`, and there is no horizontal scroll.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test apps.spec.ts marketplace.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS. Plan 3's count rises by exactly the lines of this sub-plan's Parity map; record the number in the PR body so 3b–3f can check against it.
- [ ] **Step 6: Commit** `test(ui): Apps and Marketplace Playwright suites`.

---

## Parity map (3a)

The ticks use the key `Apps, Marketplace, instance pages (Plan 3) | <item>`. Paths are under `ui/apps/hub/` unless they say otherwise. "e2e" means `ui/e2e/apps.spec.ts` or `marketplace.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestHubStatusSummary`, `TestHubInstStatus` | 5 | `test/apps-model.test.ts::statusSummary words` |
| test `TestHubNamesLine` | 5 | `test/apps-model.test.ts::namesLine` |
| test `TestHubInstLineEscapes` | 5 | `test/apps-model.test.ts::escapes nothing by hand` |
| test `TestHubBypassBadgeWords` | 5 | `test/apps-bypass.test.ts::bypass labels` |
| test `TestHubAppsPageStatic` | 6 | `components/apps/apps-table.test.tsx::rows match the mockup` |
| test `TestHubAppsPageCompat`, hook `data-compat-badge` | 6 | `apps-table.test.tsx::compat badge and refused Enable` |
| test `TestHubBypassCardAndDetails`, `TestHubBypassWired`, hooks `data-bypass-toggle`, `data-bypass-details`, `data-bypass-kind`, id `#bypass-` | 6 | `components/apps/bypass-button.test.tsx::bypass button opens details below the row` |
| hooks `data-inst-act`, `data-op-show`, `data-inst-toggle`, `data-enable`, `data-inst-line`, `data-app-block` | 6 | `apps-table.test.tsx::rows match the mockup` |
| hook `data-add-instance` | 6 | `apps-table.test.tsx::Add instance opens the setup launcher with another:true` |
| hook `data-install` | 9 | `components/marketplace/marketplace-page.test.tsx::Install opens the setup launcher` |
| hooks `data-lan-ack`, `data-lan-cancel`, `data-lan-go` | 6 | `components/apps/instance-actions.test.tsx::Enable asks LAN-only with a required tick` |
| hook `data-managed-by-portcullis` | 6 | `apps-table.test.tsx::rows match the mockup` (stalwart) + `mkt-card.test.tsx` |
| test `TestDriftRenderWithErrorBox`, `TestDriftResolveBusyState` | 7 | `components/apps/drift-alert.test.tsx::drift: busy words, other buttons disabled, error under the item` |
| hooks `data-drift-recheck`, `data-drift-item`, `data-drift-action`, `data-drift-id`, `data-drift-error`, id `#drift` | 7 | same test |
| confirm `meta.confirm.replace('%s', id)` | 7 | `drift-alert.test.tsx::drift confirm uses the old words; Cancel focused; no POST on cancel` |
| hook `data-create-groups`, id `#missing-groups` | 7 | `missing-groups-alert.test.tsx::missing groups: Create posts {id}; Create missing groups posts {}` |
| id `#user-sweep`, id `#user-sweep-confirm`, hook `data-user-sweep-resume` | 7 | `user-sweep-alert.test.tsx::user sweep: Resume enabled only on exactly "resume", posts {confirm:"resume"}` |
| id `#admin-hint` | 7 | `admin-hint.test.tsx::admin hint only for the bootstrap admin` |
| ids `#tab-apps`, `#apps-root`, hook `data-add-app` | 7 | `apps-page.test.tsx::renders in #tab-apps and #apps-root` |
| hooks `data-apps-chip`, `data-apps-filter-clear`, `data-apps-filter` | 7 | `apps-page.test.tsx::filter chip, unknown filter note, Show every app` |
| route `/^(?:apps)?$/` | 11 | e2e `old hash #apps lands on /apps/` |
| routes `/^marketplace(?:\?filter=…)?$/`, `/^marketplace\/([a-z0-9-]+)$/` | 11 | e2e `old hash #apps lands on /apps/` (the marketplace cases in the same test) |
| hook `data-goto-tab`, value `data-goto-tab="apps"` | 9 | `marketplace-page.test.tsx::renders #mkt-root cards with hooks` (the crumb) |
| test `TestMarketplaceJSSafe`, id `#mkt-root`, hooks `data-mkt-card`, `data-id`, `data-mail-badge`, `data-mkt-for`, `data-no-web-page` | 9 | `marketplace-page.test.tsx::renders #mkt-root cards with hooks` |
| test `TestMarketplaceSearchNode`, hook `data-mkt-search` | 8, 9 | `test/marketplace-model.test.ts::search`, `marketplace-page.test.tsx::search narrows and counts follow` |
| test `TestMarketplaceFiltersNode`, hooks `data-mkt-toggle`, `data-mkt-cat` | 8 | `marketplace-model.test.ts::filters` |
| test `TestMarketplaceCategoryOrderNode` | 8 | `marketplace-model.test.ts::category order` |
| test `TestMarketplaceOtherCategoryNode` | 8 | `marketplace-model.test.ts::other category` |
| test `TestMarketplaceCardsNode`, hook `data-mkt-use` | 8, 9 | `marketplace-model.test.ts::cards badges and compat` (`data-mkt-use` is *Show in Apps* / *Add instance*: `marketplace-page.test.tsx::Show in Apps links to /apps/?filter=nextcloud`) |
| test `TestMarketplaceDeepLinksNode` | 8 | `marketplace-model.test.ts::deep links` |
| test `TestMarketplaceStaleNode` | 8 | `marketplace-model.test.ts::stale` |
| test `TestMarketplaceResourceWarningsNode` | 8 | `marketplace-model.test.ts::resource warnings` |
| test `TestMarketplaceRefreshKeepsNodes` | 9 | `marketplace-page.test.tsx::refresh keeps the focused card's Details button focused` |
| test `TestMarketplaceReloadNode` | 9 | `marketplace-page.test.tsx::read error with Try again` |
| hooks `data-mkt-empty`, `data-mkt-clear` | 9 | `marketplace-page.test.tsx::empty state and Clear filters` |
| id `#mkt-drawer`, test `TestMarketplaceDrawerNode`, hooks `data-mkt-open`, `data-mkt-close` | 10 | `components/marketplace/mkt-drawer.test.tsx::opens from Details and ?id=` |

Task 7 also ticks the Plan 1 shell line `value data-tab="apps"` with `test/layout.test.tsx::nav: #apps-tab [data-badge=attention] reads 2 with its label`.

## Done when

- Tasks 1–11 are merged in one reviewed PR on main, the docs PR for Task 2 went first, and CI is green.
- `parity.mjs --check` passes, with this map's lines ticked.
- `TestOpenAPISchemaTodoCount` logs 20 fewer `todo` operations.
- The five prefix handlers answer 405 to anything but GET.
