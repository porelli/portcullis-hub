# Next.js UI — Plan 3b: Instance page shell, Overview, Groups, Access, Logs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/apps/instance/?id=…`: its header, notices and tab bar (with the leave-unsaved guard), and the Overview, Groups, Access and Logs tabs. The Logs tab reads new structured log lines. Every Plan 3 parity line of this area is ticked, plus the instance-page Server lines filed under Settings (Plan 7).

**Starts after Hub PR #98 (Plan 2) is merged, and after 3a is merged.** It is the second of six sub-plans, each its own Hub PR:

| Sub-plan | File |
|---|---|
| 3a | `2026-12-22-nextjs-ui-apps-list-marketplace.md` |
| **3b** | `2026-12-22-nextjs-ui-apps-instance-shell.md` (this) |
| 3c | `2026-12-22-nextjs-ui-apps-settings-expert.md` |
| 3d | `2026-12-22-nextjs-ui-apps-setup-delete-ops.md` |
| 3e | `2026-12-22-nextjs-ui-apps-data-tabs.md` |
| 3f | `2026-12-22-nextjs-ui-apps-mail-ai-vpn.md` |

**Architecture:**
- A tab registry (`lib/instance/tabs.ts`) decides which tabs an instance has and in what order. `<InstancePage>` renders the header, the notices and the tab bar, then the active tab's component.
- The tabs other sub-plans own (Settings, Expert, Database, Backups, Usage, File sharing, Availability, AI, VPN, Mail) are registered here with an `<EmptyState title="Built in Plan 3x">` body, which their sub-plan replaces.
- The Updates tab mounts Plan 2's `<InstanceUpdatesCard>`.
- A `LeaveGuard` registry lets dirty tabs (3c's Settings and Expert) ask before the admin leaves.
- On the Go side, `GET /api/templates/logs/{id}` answers JSON lines.

**Tech Stack:** Plan 1's stack. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- Plan 1's Interfaces.
- Plan 2's, as merged: `InstanceUpdatesCard`, `useOpProgress`, `useLastOpRecord`, `OpSteps`, `opWords`, `confirm` / `typedConfirm` with `onApprove`, `freshAuth`, `cancelFreshAuth`, `FreshAuthError`.
- 3a's: `useInstances`, `useCatalog`, `useRuntime`, `useDirectory`, `instName`, `appName`, `instStatus`, `<StatusBadge>`, `<BypassButton>`, `<AppLogo>`, `<InstanceActions>`, `useInstanceActions`, `useDeleteLauncher`, `<SafeHtml>`, `namesLine`.
- **Mockups:** `instance-overview.html`, the Access, Groups and Logs frames of `instance-tabs.html`, and `notes.md` (sections 1.8–1.10, 1.19, 2.1, 2.6, 2.7).
- **The old UI:** `web/index.html` (the page at 4170–4560, logs 3330–3370, reach 5480–5530) and `web/servers.js` 550–670.

Plan 2 Task 10b already made the instance page's h1 the instance name, with the mono id under it. 3b's `<InstanceHeader>` replaces that heading and keeps 10b's assertions.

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
- **3b's own constraints:**
  - The tab keys are the old ones, so `#apps/<id>/<tab>` links keep working through `legacy.json`: `overview`, `updates`, `backups`, `database`, `access`, `settings`, `logs`, `groups`, `filesharing`, `usage`, `ai`, `vpn`, `mail`, `availability`, `expert`. `delete` isn't a tab: it opens the delete dialog over Overview.
  - Logs are text, never markup. ANSI escapes are stripped on the server.

## Review Focus

1. **The instance is deleted elsewhere while its page is open.** The next `['instances']` poll lacks it. The page shows "There is no instance <id>." with *Back to Apps*, a dirty-tab guard never traps the admin there, and nothing throws. Pinned in Task 3.
2. **Leaving with unsaved changes by every route:**
  - a sidebar link, a crumb, the browser's Back button, or a switch to another tab → the styled "Leave <name>?" dialog (Stay focused);
  - a reload or a closed tab → the browser's `beforeunload` prompt;
  - Stay keeps the draft and the URL unchanged.

  Pinned in Task 3.
3. **A refused hostname change.** Another app uses the hostname, the label is invalid, or a fixed router is changed. The message shows under the host editor (`#inst-hosts-result`), the typed values are kept, and the fixed routers stay read-only. Pinned in Task 5.
4. **Logs with ANSI escapes, 5000-character lines, an HTML-looking line, or an empty service.** They render as text, the long line wraps on the phone and scrolls inside the viewer on desktop, and the page never scrolls sideways. An empty result says "No log lines.". Pinned in Tasks 1 and 9.
5. **Impersonation.** Save label, Save hostnames, Fill hostnames, Move…, the Undo/Remove/Forget/Lift actions, Save access…, Create missing groups, Enable/Disable, Back up now and Delete instance… are all disabled with the reason. The tabs, Logs refresh and Show progress still work. Pinned in Task 10.

---

### Task 1: Structured log lines (Go) and 3b's OpenAPI schemas

**Files:**
- Modify (first, as a separate docs PR): contract §11.7 "GET /api/templates/logs/{id}" in `portcullis-docs/docs/guides/integration-contracts.md`, and the Hub copy `web/docs/integration-contracts.md`.
- Modify: `internal/hub/runtime.go` (`LogLines`), `internal/httpapi/server.go` (`handleTemplateLogs` answers JSON), `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Test: `internal/hub/loglines_test.go`, `internal/httpapi/runtime_test.go`, `internal/httpapi/openapi_test.go`.

**Interfaces:**
- Produces:

```go
type LogLine struct {
	Service string `json:"service"`
	TS      string `json:"ts"`    // RFC 3339 with the engine's precision; "" when the engine gave none
	Level   string `json:"level"` // error | warn | info | debug | ""
	Line    string `json:"line"`  // ANSI escapes stripped, secrets redacted like Logs
}
type LogsView struct {
	Lines    []LogLine `json:"lines"`    // oldest first, at most `lines` per service
	Services []string  `json:"services"` // the instance's services, for the picker
}
func (h *Hub) LogLines(ctx context.Context, id, service string, lines int) (LogsView, error)
func levelOf(line string) string
```

- The handler validates like today (`lines` 1–10000, `invalid service`, `ErrNotFound`). The MCP `get_logs` tool keeps calling `Hub.Logs` and its text: nothing an agent sees changes.
- `levelOf` takes the first rule that matches:
  1. a JSON `"level":"…"` or `level=…` value (`fatal`, `crit…` and `err…` map to `error`; `warn…` to `warn`; `info` and `notice` to `info`; `debug` and `trace` to `debug`);
  2. a bracketed `[error]`, `[warn]`, `[notice]`, … tag;
  3. a bare upper-case `ERROR`, `WARN(ING)`, `INFO` or `DEBUG` word;
  4. otherwise `""`.
- **Schemas** (keep the operationIds):

  | Operation | Response (request) |
  |---|---|
  | `getTemplatesLogsById` | `LogsView` |
  | `getTemplatesLastopById` | `OpRecord`, or 404 |
  | `putInstancesByIdLabel` | (`{label}`) → `InstanceView` |
  | `putInstancesByIdHosts` | (`{hosts}`) → 202 `AsyncOp`, or `InstanceView` as the handler answers |
  | `putInstancesByIdReach` | (`ReachBody`) → `ReachView` |
  | `postInstancesByIdMove` | (`{server}`) → 202 `AsyncOp` |
  | `postInstancesByIdMoveUndo` | (`{confirm, code, code_verifier, nonce}`) → 202 `AsyncOp` |
  | `deleteInstancesByIdMoveLeftover` | (`{confirm, code, code_verifier, nonce}`) → `{}` |
  | `postInstancesByIdQuarantineLift` | (`{code, code_verifier, nonce}`) → `{}` |
  | `deleteInstancesById` | (`{confirm, no_backup?}`, `?forget=1`) → 202 `AsyncOp` / `DeleteResult` |
  | `getVpn` | → `VPNView` |
  | `getServers` | → `ServerView[]` |
  | `getDomains` | → `DomainView[]` |
  | `getDoctor` | → `DoctorReport` |

  For each, check the real handler's body and answer types and write what it sends.

- [ ] **Step 1: Write the failing tests.**
  - `TestLevelOf`: a table with each rule, including `{"app":"files","message":"…","level":1}` → `""` (a numeric level isn't guessed), `[notice] Apache…` → `info`, and `ERROR: loolwsd exited` → `error`.
  - `TestLogLinesParse`: an engine fake with timestamped frames from two services gives `{service:"office", ts:"2026-12-22T07:41:12.000000000Z", level:"error", line:"ERROR: loolwsd exited with status 1"}`, ordered by `ts`.
  - `TestLogLinesStripANSI` (Review Focus 4): `\x1b[31mred\x1b[0m` → `red`. A `<script>` line is kept as text.
  - `TestLogLinesRedacts`: a stored secret value in a line is blanked, as in `Logs`.
  - `TestTemplateLogsJSON`: `Content-Type: application/json`, `lines=0` → 400, and an unknown service → 400 `invalid service`.
  - `TestMCPGetLogsUnchanged`: the tool's output is still the text of `Hub.Logs`.
  - `TestOpenAPIInstanceShellSchemas`: `checkSchema` for every row above.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'LevelOf|LogLines' ./internal/httpapi/ -run 'TemplateLogs|MCPGetLogs|OpenAPIInstanceShell'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Read each container's log with timestamps from the engine (Docker/Podman: `timestamps=true`; Kubernetes: the pod log with `timestamps=true`). Split the frames, strip ANSI, redact, then merge and sort. Then run `cd ui && npm run gen:api` and add the aliases (`LogLine`, `LogsView`, `ReachView`, `VPNView`, `ServerView`, `DomainView`, `DoctorReport`, `DeleteResult`).
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`, then `cd ui && npm run typecheck`. Expected: PASS. `TestOpenAPISchemaTodoCount` logs 14 fewer.
- [ ] **Step 5: Commit** `feat(logs): structured log lines; OpenAPI schemas for the instance page shell`.

### Task 2: The tab registry and the leave guard

**Files:**
- Create: `ui/apps/hub/lib/instance/tabs.ts` (test `ui/apps/hub/test/instance-tabs.test.ts`).
- Create: `ui/apps/hub/components/instance/leave-guard.tsx` and its test.
- Modify: `ui/apps/hub/app/hub-shell.tsx` (mount `<LeaveGuardProvider>`).

**Interfaces:**
- **`tabs.ts`:**
  - `type TabKey = 'overview' | 'updates' | 'backups' | 'database' | 'access' | 'settings' | 'logs' | 'groups' | 'filesharing' | 'usage' | 'ai' | 'vpn' | 'mail' | 'availability' | 'expert'`.
  - `TAB_LABELS: Record<TabKey, string>`: Overview, Updates, Backups, Database, Access, Settings, Logs, Groups, File sharing, Usage, AI, VPN, Mail, Availability, Expert.
  - `instanceTabs(inst: InstanceView, t: CatalogEntry | undefined, runtime: RuntimeInfo | undefined): TabKey[]`. The order is the one above. The conditions:
    - `database` when `inst.databases?.length`;
    - `filesharing` when the template has a `person_secret` option (old `templateHasPersonSecret`);
    - `ai` when `t.manifest.ai` is set (companions, chat or an unsupported note);
    - `vpn` when `t.manifest.vpn`;
    - `mail` when `t.mail_provider`;
    - `availability` when `runtime.runtime === 'kubernetes'`;
    - the rest always.
  - `resolveTab(param: string | null, tabs): {tab: TabKey; note?: string; openDelete?: boolean}`:
    - `delete` → `overview` + `openDelete`;
    - an unknown or absent tab → `overview`, with the note "No tab <x> for this app: showing Overview" when one was given.
- **`leave-guard.tsx`:**
  - `<LeaveGuardProvider>`;
  - `useLeaveGuard(key: string, dirty: boolean, name: string)` registers a dirty source;
  - `useGuardedNavigate(): (href: string) => Promise<void>`.
  - **Behaviour:**
    - A capture-phase click on any same-origin `a[href]` (sidebar, crumbs, links), or a call to `useGuardedNavigate`, while any source is dirty → `confirm({title: 'Leave <name>?', body: 'Its unsaved changes are lost.', cancelLabel: 'Stay', confirmLabel: 'Leave', danger: true})`.
    - `popstate` while dirty → the same dialog. Stay restores the URL with `history.pushState`.
    - `beforeunload` while dirty → `preventDefault()`.
    - A source unregisters on unmount. A missing-instance page clears every source (Review Focus 1).

- [ ] **Step 1: Write the failing tests.**
  - `tabs for samba, nextcloud, a kube app and a mail provider`, matching the mockups' strips:
    - samba: Overview Updates Backups Access Settings Logs Groups File sharing Usage Expert;
    - nextcloud-family: … Database … AI …;
    - stalwart adds Mail;
    - Availability only on Kubernetes.
  - `delete opens the dialog over overview`; `unknown tab note`.
  - `leave guard asks on a link click; Stay keeps the URL; Leave navigates`.
  - `leave guard asks on popstate and restores the URL on Stay`.
  - `beforeunload is prevented only while dirty`.
  - `the guard confirm is the old words with Stay focused` (confirm "Leave … Its unsaved changes are lo…").
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/instance-tabs.test.ts apps/hub/components/instance/leave-guard.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): instance tab registry and the leave-unsaved guard`.

### Task 3: The instance page: header, notices, tab bar, missing pages

**Files:**
- Create in `ui/apps/hub/components/instance/`: `instance-page.tsx`, `instance-header.tsx`, `instance-notices.tsx`, `tab-bar.tsx`, `missing-page.tsx`, `page-flash.tsx` (`PageFlashProvider`, `usePageFlash`), each with a `*.test.tsx`.
- Modify: `ui/apps/hub/app/apps/instance/instance.tsx` (it renders `<div id="tab-instance"><div id="instance-page"><InstancePage/></div></div>`), `ui/apps/hub/app/hub-shell.tsx` (mount `PageFlashProvider`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<InstanceHeader inst>`** (`data-page-head`):
  - the crumbs "Apps / <App>" (Apps with `data-goto-tab="apps"`);
  - `<AppLogo>`, then the h1 `instName` (truncated, with a `title`);
  - under it, `<Mono>{id}</Mono> · <host ↗>`, then `<StatusBadge>` and the `<BypassButton scope="page">`s;
  - the actions:
    - *Open app ↗*, when it has a web host;
    - `<InstanceActions>` (3a);
    - ⋯ (`aria-label="More actions for <name>"`), holding Back up now, Logs (`?tab=logs`), Expert (`?tab=expert`) and Delete instance… (`useDeleteLauncher().open`).
- **`usePageFlash(): { set(id, f: {text: ReactNode; warnings?: string[]}): void; take(id): f | undefined }`.** The flash (`data-page-flash`) shows once, under the header (3d sets it after a setup). It is never kept in storage.
- **`<InstanceNotices inst op compat>`**, between the header and the tabs:
  - the op banner `#op-banner-<id>`: "<ing> · step <n> of <m> · <elapsed>", with *Show progress*;
  - the doctor line `#doctor-line-<id>`: "Doctor: <n> finding(s) for this instance — <first title>. Open in Doctor", linking to `/doctor/?instance=<id>`; nothing when there are none;
  - "Last <op> failed (<when>): <error>. Details show steps and Stop";
  - "A delete stopped part-way: open Delete to finish it (the first backup is kept)." for `deleting`;
  - "A restore didn't finish: restore it again from Backups (its pre-restore backup is put back first)." for `restoring`;
  - "can't run: <error>" for `error`;
  - a refused compat verdict (`data-compat-reasons`): "<Runtime> can't run here", its reasons as a list, then "It can't be started here until the reasons above are resolved." Enable is disabled.
- **`<TabBar tabs active>`** (`role="tablist"`):
  - each tab is a link `?id=&tab=<k>` with `data-ptab="<k>"` and `aria-current`;
  - the panel is `role="tabpanel"` with `data-ipane="<k>"`;
  - on the phone it scrolls sideways with a right-edge fade, and the active tab scrolls into view.
- **`<MissingPage id>`:**
  - a known template that isn't installed → "<App> isn't installed." with *Install…* (`useSetupLauncher`);
  - otherwise "There is no instance <id>." with *Back to Apps*.
- **The registry's tabs:**
  - `updates` → Plan 2's `<InstanceUpdatesCard id>`;
  - `overview`, `groups`, `access` and `logs` → this plan;
  - the others → `<EmptyState title="This tab is built in Plan 3<x>">`.

- [ ] **Step 1: Write the failing tests.** Use the `instance-overview.html` fixtures.
  - `header: name h1, mono id, host link, status, actions` (keeps Plan 2 Task 10b's assertions).
  - `⋯ menu items, Delete opens the delete launcher`.
  - `?tab=delete opens the delete launcher over Overview`.
  - `op banner with Show progress opens the sheet`.
  - `doctor line links to /doctor/?instance=`.
  - `notices for failed, deleting, restoring and refused compat` (`data-compat-reasons`; the Enable button disabled).
  - `page flash shows once`: a second mount shows none.
  - `missing: not installed offers Install…; unknown says There is no instance`.
  - `instance deleted while open shows the missing page` (Review Focus 1): the second `['instances']` answer lacks it.
  - `tab bar: data-ptab / data-ipane, aria-current, phone scroll` (`#tab-instance`, `#instance-page`).
  - `old hashes #apps/nextcloud and #apps/nextcloud/logs land on the page and tab` (route `/^apps\/…$/`).
  - `doctor links' tab names all exist` (the doctor.js route): every tab of `LINK_RE` (`overview|settings|groups|filesharing|logs|usage|backups|ai|vpn|mail|expert`) is a `TabKey`.
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance apps/hub/test/instance-page.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page and tab lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): instance page header, notices, tab bar and missing pages`.

### Task 4: The Overview: instance facts, label, containers, last operation, sign-in notes, danger zone

**Files:**
- Create in `ui/apps/hub/components/instance/overview/`: `overview-tab.tsx`, `instance-card.tsx`, `containers-card.tsx`, `last-op-card.tsx`, `signin-notes.tsx`, `danger-zone.tsx`, each with a `*.test.tsx`.
- Create: `ui/apps/hub/lib/instance/containers.ts` (test `ui/apps/hub/test/instance-containers.test.ts`).

**Interfaces:**
- **`containerState(s: ContainerStatus): {tone; words: string}`** is the old `containerState` with `JOB_WORDS` (from 3a), e.g. "restarting (3 times)", "running (healthy)", "setup · job done".
- **`<InstanceCard inst>`:**
  - the Label input `#pg-label` (`data-pg-label`), with *Save label* (`data-pg-label-save`) and its result `data-pg-label-result`: "Saved: people now see “<name>”.", or the refusal;
  - the help line "Shown everywhere as “<App> · <label>”: the portal, My apps, the AI consent. Change it any time; nothing depends on it.";
  - the facts (`<dl>`): App, Instance id, Compose project (`data-compose-project`), Runs on (`data-runs-on`), Users group (count · "who is in it", a link to `?tab=groups` with `data-page-tab-go="groups"`), Admins group, Keycloak clients, and Setup choices ("fixed since the first start…").
- **`<ContainersCard id>`:**
  - `GET /api/templates/status/{id}` while Overview is shown;
  - *Refresh* (`data-pg-containers-reload`); the list is `data-pg-containers`;
  - "<n> of <m> running", then a row per container: `<Mono>` name, service · state words.
- **`<LastOpCard id>`** (`#inst-lastop`):
  - from `useLastOpRecord`: "<op> <ok|failed> <date>", with *show steps* (it opens the sheet);
  - "Newest backup: <archive> · <reason> · <date> · <size>" from `GET /api/instances/{id}/backups`'s first item. That schema is written in 3e; until then, use the response loosely through the `todo` type.
- **`<SignInNotes t>`:** `manifest.auth.notes_html` through `<SafeHtml>`.
- **`<DangerZone id>`:** "Delete this instance" with the mockup's sentence, and *Delete instance…* (`data-page-tab-go="delete"`, `useDeleteLauncher().open`).
- **Layout:** cards in one column on the phone, with Containers first. On desktop, two columns as drawn.

- [ ] **Step 1: Write the failing tests.**
  - `label saves and says what people now see`: PUT `{label:"Family"}`, then the result text.
  - `label refusal shows under the field`.
  - `facts list`; `who is in it links to the Groups tab`.
  - `containers: 4 of 5 running, restarting (3 times), refresh`.
  - `last op and newest backup lines; show steps opens the sheet`.
  - `sign-in notes are sanitised` (TestHubOverviewNotesSanitised): `<p>x<img onerror=1></p>` renders no `img`.
  - `danger zone opens the delete launcher`.
  - `phone: containers first`.
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance/overview apps/hub/test/instance-containers.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the label, facts, containers and last-op lines.
- [ ] **Step 6: Commit** `feat(ui): Overview cards: label, facts, containers, last operation, sign-in notes, danger zone`.

### Task 5: The Overview: Addresses (host editor, move domain, fill hostnames)

**Files:**
- Create: `ui/apps/hub/components/instance/host-editor.tsx`, `ui/apps/hub/components/instance/overview/addresses-card.tsx`, each with a test.
- Create: `ui/apps/hub/lib/instance/hosts.ts` (test `ui/apps/hub/test/instance-hosts.test.ts`).

**Interfaces:**
- **`hosts.ts`:**
  - `HOST_LABEL_RE` is the old regex.
  - `hostRows(t: CatalogEntry, hosts: Record<string,string>, existing: boolean): HostRow[]`, where `HostRow = {router: string; subdomain: string; value: string; immutable: boolean; fixed: boolean; note?: string}`. The notes are the old fixed / "Choose carefully" sentences.
  - `fillHostnames(rows, domain: string): Record<string,string>`: `<subdomain>.<domain>`, with fixed rows kept.
  - `diffHosts(a, b): boolean`.
- **`<HostEditor rows domains value onChange existing>`** (`#inst-hosts-editor`): a row per router, with `<label for="host-<router>">` and `<input id="host-<router>" data-host-router="<router>">`. A fixed row is `readonly`, with `data-immutable="1"` and 🔒 plus its note. 3d's setup form reuses it.
- **`<AddressesCard inst>`:**
  - the live links ("family.example.org ↗ · …");
  - the `<HostEditor>`;
  - "Move to domain" (`#inst-move-domain`, the domains from `GET /api/domains`, the main one marked "(main)"), with *Fill hostnames* (`data-inst-fill="1"`);
  - the warning sentence, as drawn;
  - *Save hostnames* (`data-inst-save-hosts="1"`, disabled with "No changes." while unchanged);
  - the result `#inst-hosts-result`.
  - Saving PUTs `{hosts}` and opens the sheet when the answer is an op. The card registers with `useLeaveGuard` while it differs.

- [ ] **Step 1: Write the failing tests.**
  - `fixed routers are read-only with their note`.
  - `Fill hostnames uses the chosen domain and keeps fixed rows`.
  - `No changes until edited`.
  - `save posts hosts and opens the sheet`.
  - `refusal shows in #inst-hosts-result and keeps the values` (Review Focus 3).
  - `an edited host editor makes leaving ask`.
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance/host-editor.test.tsx apps/hub/components/instance/overview/addresses-card.test.tsx apps/hub/test/instance-hosts.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the host-editor lines.
- [ ] **Step 6: Commit** `feat(ui): Addresses card with the host editor, move domain and fill hostnames`.

### Task 6: The Overview: the Server card (move, undo, old copy, forget, quarantine)

**Files:**
- Create: `ui/apps/hub/components/instance/overview/server-card.tsx` and its test.

**Interfaces:**
- **`<ServerCard inst servers>`** (`data-srv-inst-box`, inner `data-srv-inst`) is the old `instanceSection`. It is shown only when there are other servers, a moved-from copy, or a worker:
  - **The current server:** "<name> (<kind>, <free> free)".
  - **Move:** `<select data-srv-move-to>` with *Move…* (`data-srv-iact="move"`), plus the mockup's sentence. It confirms with `typedConfirm({expected: id, title: 'Move <id>?', body: <the old move text>})`, POSTs `{server}`, then opens the sheet.
  - **While the source copy is kept** (`data-srv-undo`): "Moved from <server> on <date>." Within 7 days, *Undo move…* (`data-srv-iact="undo"`); then *Remove the old copy…* (`data-srv-iact="leftover"`, red). Both are `typedConfirm` with `expected: id`. Their `onApprove` calls `freshAuth()` synchronously, then sends `{confirm, …proof}`.
  - **Orphaned** (`data-srv-orphaned`): the old sentence, with *Forget…* (`data-srv-iact="forget"`, red). It is a `typedConfirm`, then `DELETE /api/instances/{id}?forget=1 {confirm}`, with no fresh sign-in.
  - **On a worker:** *Lift quarantine…* (`data-srv-iact="lift"`), with its note. A `confirm`, whose `onApprove` runs `freshAuth()`, then POSTs the proof.
  - The confirm words are the old `showConfirm` texts (servers.js:653–666), verbatim.
  - A cancelled sign-in shows "The sign-in was cancelled: nothing changed." (Plan 2 deferred minor). Cancelling a dialog calls `cancelFreshAuth()`.

- [ ] **Step 1: Write the failing tests.**
  - `move confirms with the typed id and opens the sheet`.
  - `undo within 7 days only; after: The 7 days to undo it are over`.
  - `undo and leftover start freshAuth inside the approve click` (a synchronous flag, as in Plan 2 Task 13).
  - `forget sends ?forget=1 with confirm and no fresh sign-in`.
  - `lift posts the proof`.
  - `cancelled sign-in says nothing changed`.
  - `the old confirm words` (one assertion per action).
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance/overview/server-card.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `data-srv-inst-box` (Plan 3) and the Settings (Plan 7) server lines listed in the Parity map.
- [ ] **Step 6: Commit** `feat(ui): instance Server card with move, undo, old copy, forget and quarantine lift`.

### Task 7: The Groups tab

**Files:**
- Create: `ui/apps/hub/components/instance/groups-tab.tsx` and its test.

**Interfaces:**
- **`<GroupsTab inst>`** shows two cards (`data-grp-card="users|admins"`):
  - "Who can use it · <n> people · rule: <rule>" for a rule-based group, with `namesLine(members, 12)` and *Manage on People ↗* (a link to the people listener's `/groups/?name=`, from `useSession().people_url`);
  - "Admins · <group>": either its members, or "This group doesn't exist." with *Create missing groups* (`data-pg-create-groups`, POST `/api/instances/missing-groups {id}`);
  - the kind badge: rule-based, or added by hand;
  - the note "These groups were created for this instance; deleting it deletes them too (kept, with a warning, if anything else uses them). People and groups are managed on People." For existing groups, the old "Chosen once…" note instead.
  - A directory read error shows the warning drawn on the phone frame.

- [ ] **Step 1: Write the failing tests:**
  - `users card lists names and the rule`;
  - `missing admins group offers Create missing groups and posts {id}`;
  - `existing-groups wording`;
  - `directory unreadable warning`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance/groups-tab.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `data-grp-card` and `data-pg-create-groups`.
- [ ] **Step 6: Commit** `feat(ui): instance Groups tab`.

### Task 8: The Access tab (reachable from, through, what skips sign-in)

**Files:**
- Create: `ui/apps/hub/components/instance/access-tab.tsx` and its test.

**Interfaces:**
- **`<AccessTab inst>`** (`data-reach-section`, holding `data-reach-box` / `data-reach`) follows the old reach editor (`web/index.html:5480–5530`):
  - **Reachable from:** `<select id="reach-mode" data-reach-mode>`, with "only Portcullis VPNs" or "the internet (default)".
  - **Through** (`data-reach-through`): one checkbox per VPN provider from `GET /api/vpn` (`data-reach-via="<provider>"`), plus "every VPN provider" (`data-reach-via="*"`).
  - "Public links stay on the internet (server mode)" (`data-reach-public-links`).
  - *Save access…* (`data-reach-save`), and the result `data-reach-result`.
  - The VPN-only sentence, as drawn.
  - **What skips Portcullis sign-in here:** the instance's `bypass` items in full detail (3a's `bypassDetails`), display only.
- **Save:**
  - It confirms with `confirm({title: 'Make <id> reachable <what>?', body: 'Only through <providers>. It restarts.', confirmLabel: 'Save and restart'})`. That is the old `'Make ' + id + ' reachable ' + what + '? It restarts.'` with the mockup's extra line.
  - It PUTs the old body, then opens the sheet if an op is answered.
  - It registers with `useLeaveGuard` while changed.

- [ ] **Step 1: Write the failing tests:**
  - `shows mode, providers and public-links`;
  - `the confirm words and Save and restart PUTs the body`;
  - `refusal shows in data-reach-result`;
  - `what skips sign-in lists the bypass details`;
  - `changing the mode makes leaving ask`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance/access-tab.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the reach lines.
- [ ] **Step 6: Commit** `feat(ui): instance Access tab (reach, through, what skips sign-in)`.

### Task 9: The Logs tab

**Files:**
- Create: `ui/apps/hub/components/instance/logs-tab.tsx` and its test.

**Interfaces:**
- **`<LogsTab id>`** (`data-ipane="logs"`):
  - **First, the last op record**, when it failed: its error, its hint (with *Open Settings* only when `hint_action` is set; 3d adds the field, and until then the hint is plain text), and *Output (<n> lines)* as a `<details>`.
  - **The pickers:**
    - `<select id="log-service" data-log-service data-log-service-pick>`: "All containers", then `services`;
    - `data-log-lines-pick`: 100, 200 (default), 500 lines;
    - *Refresh* (`data-log-reload`).
  - **The viewer** (`data-log-lines`) is a `<pre role="log" aria-live="off">`. Each line is a row: service, `HH:MM:SS` from `ts` (the browser's local clock), the level as a word chip (`error`, `warn`) for error and warn only, then the line.
    - It stays dark in the light theme (it is code).
    - On the phone, lines wrap. On desktop, the viewer scrolls inside itself.
    - "No log lines." when empty.
  - It reads `GET /api/templates/logs/{id}?service=&lines=` on open and on Refresh, with no polling (as in the old UI).

- [ ] **Step 1: Write the failing tests:**
  - `last failed op shows error, hint and output first`;
  - `pickers send service and lines`;
  - `levels show as words, not only colour`;
  - `a long line wraps on the phone` (Review Focus 4: the line's container has `whitespace-pre-wrap break-words` below md);
  - `an HTML-looking line renders as text`;
  - `empty says No log lines.`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/instance/logs-tab.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the log lines.
- [ ] **Step 6: Commit** `feat(ui): instance Logs tab with the last op first and structured lines`.

### Task 10: Playwright suite for 3b, and the parity check

**Files:**
- Create: `ui/e2e/instance.spec.ts`, `ui/e2e/instance-fixtures.ts`.
- Create the fixtures: `_api_templates_status_nextcloud-family.json`, `_api_templates_logs_nextcloud-family.json`, `_api_templates_lastop_nextcloud-family.json`, `_api_servers.json`, `_api_domains.json`, `_api_vpn.json`, `_api_doctor.json`, `_api_directory.json`.

**Interfaces:**
- `routeInstance(page, scenario: 'running' | 'failed' | 'deleting' | 'refused' | 'missing' | 'deleted-mid-view' | 'impersonating')`.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `overview`: the header, the cards and axe; at 390 px, Containers first, the tab strip scrolls, and there's no horizontal scroll.
  - `old hashes #apps/nextcloud-family/logs and #apps/x/delete` land on the Logs tab, and on Overview with the delete launcher.
  - `leave guard`: edit the label → click Apps in the sidebar → "Leave … ?" with Stay focused → Stay keeps the URL; Back → the dialog again; Leave goes (Review Focus 2).
  - `logs`: a 5000-character line gives no page-level horizontal scroll (Review Focus 4).
  - `server move`: the typed confirm, and `#cf-approve` stays disabled until the id matches.
  - `deleted mid-view` (Review Focus 1).
  - `impersonating` (Review Focus 5).
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test instance.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS.
- [ ] **Step 6: Commit** `test(ui): instance page Playwright suite`.

---

## Parity map (3b)

The ticks use the key `Apps, Marketplace, instance pages (Plan 3) | <item>` unless the row says otherwise. Paths are under `ui/apps/hub/components/instance/`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestHubOverviewNotesSanitised` | 4 | `overview/signin-notes.test.tsx::sign-in notes are sanitised` |
| route `/^#(?:apps\/…)$/` (doctor.js:209) | 3 | `instance-page.test.tsx::doctor links' tab names all exist` |
| route `/^apps\/([a-z0-9-]+)(?:\/([a-z]+)…)?$/` | 3 | `instance-page.test.tsx::old hashes #apps/nextcloud and #apps/nextcloud/logs land on the page and tab` |
| ids `#instance-page`, `#tab-instance`, hooks `data-ptab`, `data-ipane`, values `data-ipane="settings"`, `data-ipane="expert"`, `data-ipane="logs"` | 3 | `tab-bar.test.tsx::tab bar: data-ptab / data-ipane, aria-current, phone scroll` |
| hook `data-page-head` | 3 | `instance-header.test.tsx::header: name h1, mono id, host link, status, actions` |
| hook `data-page-flash` | 3 | `page-flash.test.tsx::page flash shows once` |
| id `#op-banner-` | 3 | `instance-notices.test.tsx::op banner with Show progress opens the sheet` |
| id `#doctor-line-` | 3 | `instance-notices.test.tsx::doctor line links to /doctor/?instance=` |
| hook `data-compat-reasons` | 3 | `instance-notices.test.tsx::notices for failed, deleting, restoring and refused compat` |
| hook `data-page-tab-go`, values `data-page-tab-go="delete"`, `data-page-tab-go="backups"` | 3, 4 | `instance-page.test.tsx::?tab=delete opens the delete launcher over Overview` (backups: the notice's "restore it again from Backups" link in the same notices test) |
| value `data-page-tab-go="groups"` | 4 | `overview/instance-card.test.tsx::who is in it links to the Groups tab` |
| confirm `'Leave ' + … + '? Its unsaved changes are lo…` | 2 | `leave-guard.test.tsx::the guard confirm is the old words with Stay focused` |
| hooks `data-pg-label`, `data-pg-label-save`, `data-pg-label-result`, id `#pg-label` | 4 | `overview/instance-card.test.tsx::label saves and says what people now see` |
| hooks `data-compose-project`, `data-runs-on` | 4 | `overview/instance-card.test.tsx::facts list` |
| hooks `data-pg-containers`, `data-pg-containers-reload` | 4 | `overview/containers-card.test.tsx::containers: 4 of 5 running, restarting (3 times), refresh` |
| id `#inst-lastop` | 4 | `overview/last-op-card.test.tsx::last op and newest backup lines; show steps opens the sheet` |
| hook `data-srv-inst-box` | 6 | `overview/server-card.test.tsx::move confirms with the typed id and opens the sheet` |
| id `#inst-hosts-editor`, hooks `data-host-router`, `data-immutable`, value `data-immutable="1"`, id `#host-` | 5 | `host-editor.test.tsx::fixed routers are read-only with their note` |
| id `#inst-move-domain`, hook `data-inst-fill`, value `data-inst-fill="1"` | 5 | `overview/addresses-card.test.tsx::Fill hostnames uses the chosen domain and keeps fixed rows` |
| hook `data-inst-save-hosts`, value `data-inst-save-hosts="1"`, id `#inst-hosts-result` | 5 | `overview/addresses-card.test.tsx::refusal shows in #inst-hosts-result and keeps the values` |
| hooks `data-grp-card`, `data-pg-create-groups` | 7 | `groups-tab.test.tsx::missing admins group offers Create missing groups and posts {id}` |
| hooks `data-reach-box`, `data-reach-section`, `data-reach`, `data-reach-mode`, id `#reach-mode`, `data-reach-through`, `data-reach-via`, value `data-reach-via="*"`, `data-reach-public-links` | 8 | `access-tab.test.tsx::shows mode, providers and public-links` |
| hooks `data-reach-save`, `data-reach-result`, confirm `'Make ' + id + ' reachable ' + what + '? It restarts.'` | 8 | `access-tab.test.tsx::the confirm words and Save and restart PUTs the body` |
| hooks `data-log-lines`, `data-log-reload`, `data-log-service`, `data-log-service-pick`, id `#log-service`, `data-log-lines-pick` | 9 | `logs-tab.test.tsx::pickers send service and lines` |

**Settings (Plan 7) lines ticked by Task 6** (the instance page's Server card), with the key `Settings (Plan 7) | <item>` and the test `overview/server-card.test.tsx::<name>`:
- `hook data-srv-inst`, `hook data-srv-move-to`, `value data-srv-iact="move"`, the move `showConfirm` (servers.js:653) → `move confirms with the typed id and opens the sheet`;
- `hook data-srv-undo`, `hook data-srv-iact`, `value data-srv-iact="undo"`, the undo `showConfirm` (servers.js:657) → `undo within 7 days only; after: The 7 days to undo it are over`;
- `value data-srv-iact="leftover"`, the leftover `showConfirm` (servers.js:660), `fresh-auth fresh('undo')`, `fresh-auth fresh('leftover')`, `fresh-auth fresh(action, …)` → `undo and leftover start freshAuth inside the approve click`;
- `hook data-srv-orphaned`, `value data-srv-iact="forget"`, the forget `showConfirm` (servers.js:663) → `forget sends ?forget=1 with confirm and no fresh sign-in`;
- `value data-srv-iact="lift"`, the lift `showConfirm` (servers.js:666), `fresh-auth fresh('lift')` → `lift posts the proof`;
- `hook data-runs-on` (servers.js:552) → `overview/instance-card.test.tsx::facts list`.

## Done when

- Tasks 1–10 are merged in one reviewed PR on main, after Task 1's docs PR, and CI is green.
- `parity.mjs --check` passes, with this map's lines ticked.
- `TestOpenAPISchemaTodoCount` logs 14 fewer `todo` operations.
- `/apps/instance/?id=…` works on the fixture Hub in every project and theme.
