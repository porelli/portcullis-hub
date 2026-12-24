# Next.js UI — Plan 5: Doctor, Usage and Live — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/doctor/`, `/usage/` and `/live/`, plus the Doctor's two sidebar counts, so that every "Doctor + Usage + Live (Plan 5)" line of `docs/superpowers/ui-parity.md` is ticked and pinned by a test. There are 135 lines; `hook data-usage-age` is ticked by Plan 3e. Move the client logic the approved notes list to the server:
- Doctor fixes describe themselves (label and parameters), and links become routes;
- scan results are numeric, and fix and scan ops report steps;
- unmeasured storage items get a `why`, and the measurement reports `done` / `total`;
- the disk breakdown says what "Other used" holds and which commands reclaim space;
- `metrics_url`;
- Live's operations get target, actor and route labels.

**Starts after Hub PR #98 (Plan 2) and Plan 4 are merged, and after Plan 3's sub-plans 3a, 3b, 3d and 3e are merged.** It consumes:
- Plan 4: `GET /api/nav-counts` (`useNavCounts`), `useHubTime` / `formatHubDateTime` / `agoWords`, and the `warn` badge tone;
- 3a: `useInstances`, `instName`, `appName`, the GET-only checks on the five read-only prefix handlers (3a Task 3), and the `getUsage` / `UsageView` schema;
- 3b: the `getDoctor` / `DoctorReport` schema and the instance tab registry;
- 3d: `OP_WORDS` (`usage_measure`), `<OpResult>`, and `OpRecord.result` as `map[string]any`;
- 3e: `lib/usage/instance.ts` (`storageRows`, `isStale`), the instance `<UsageTab>`, and its LAN-only banner link.

3c and 3f aren't needed. This plan ships as one Hub PR, with its contract docs PR merged first.

**Architecture:**
- **Go:** additive fields on the doctor report, the op record, the storage view, the Live view and the session. A small `internal/uiroute` package turns the Hub's hash links into new-UI routes, checked against Plan 1's legacy table.
- **UI:** pure models in `ui/apps/hub/lib/{doctor,usage,live}/` and components in `components/{doctor,usage,live}/`. The Share donuts are React SVG built from numbers only. The op sheet learns the Hub's non-instance op keys.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Plans 1, 2, 4 and 3a/3b/3d/3e,** for their Interfaces.
- **Mockups** (approved as drawn on 2026-12-22, with every API change in notes §3, and Usage opening on Share): `.superpowers/brainstorm/plan45-backups-doctor/content/doctor.html`, `usage.html`, `live.html` and `notes.md` §1.10–1.27, §2.5–2.11, §3.4–3.12, §4.
- **The old UI:** `web/doctor.js`, `web/usage.js`, `web/share.js`, `web/donut.js` and `web/live.js`, plus their webui tests. Every webui test named in the Parity map is ported case for case: its fixtures and assertions become Vitest cases.
- **Contract:** §14.5–14.6, §11.11, §11.13, §11.7 "The op record", §5.1.

## Global Constraints

- Plan 1's, Plan 2's and Plan 4's Global Constraints apply unchanged: the CSP, no `dangerouslySetInnerHTML`, JSON writes, the secret rules, polling paused while hidden, direction B, fully mobile, three engines, the old-UI freeze, the repo rules, the contract page first, additive API changes only, Hub time and binary units.
- **Polling, at today's cadences:**
  - `GET /api/usage` every 15 s, and `GET /api/usage/storage` with it on Share and Storage;
  - `GET /api/live` every 10 s;
  - the Doctor doesn't poll: it reads on page load, after each action, and on *Run the doctor again*, with a 10 s `staleTime`;
  - the fix and scan op records every 1000 ms while they run.
  - Every interval pauses while the tab is hidden.
- **Server text is text.** Finding titles, whys, fix texts, steps and preview lines keep today's small markdown: `` `code` `` and `*emphasis*`, turned into React `<code>` / `<em>` nodes by `mdNodes()`. Everything else is a text node.
- **Routes from the server.** A link is shown only when its `open.route` is in `ROUTE_PATHS.hub` (`@portcullis/routes`). Otherwise there is no link, as `LINK_RE` did.
- **Colour:**
  - severity badges: problem `danger`, warning `warn`, note `info`, muted `secondary`, each with its word;
  - the donut slots are tokens `--pc-cat-1` … `--pc-cat-7` (the dataviz reference palette), `--pc-cat-core`, plus neutral `--pc-cat-more` / `--pc-cat-other` / `--pc-cat-free`; "Unused images" is the images slot, hatched;
  - an app keeps its slot in every donut (see Task 10);
  - memory bars are amber from 80 % and red from 90 % of the limit, and grey with no limit;
  - disk bars are amber from 90 % and red from 97 % used.
- **"not measured" is never 0.** A `null` reads "not measured" with its `why`, and a lower bound reads "≥ ".
- **Confirms:** Dismiss is a `confirm()` (Cancel focused, red Dismiss). Stop of a measurement is Plan 2's inline sheet confirm. There is no `window.confirm`.
- **Hooks.** Every `data-dr-*`, `data-share-*`, `data-usage-*` and `data-live-*` hook and id in the parity list stays on its equivalent element. Core e2e uses none of these pages.
- **Impersonation.** Fix Preview and Apply, Mute, Unmute, Dismiss, *Run disk checks*, Measure now, Measure and the sheet's Stop are `<Button write>`. Every read still works.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **A finding that changes while its fix runs or its panel is open.** A refetch (after another card's mute, or *Run the doctor again*) neither drops nor resets a card whose fix is busy. A finding that is gone keeps its busy card until the op ends, then shows "That finding is gone: what produced it changed since.". Pinned in Task 8.
2. **Server text that looks like HTML.** A finding title of `<img src=x onerror=alert(1)> *x* \`y\`` renders the tag as literal text, with only `<em>` and `<code>` nodes created, and an unbalanced backtick stays a backtick. Pinned in Task 6.
3. **Apps changing rank between polls.** With 9 apps whose memory order swaps on the next poll, no colour repeats within one donut, an app keeps its slot across polls and donuts while 7 or fewer apps are named, and the selected slice and its tooltip survive the poll. Pinned in Tasks 10 and 11.
4. **A Usage reply overtaken by a window or view switch.** Switching Share from "1 h average" to "Last sample" mid-request never shows the hour's figures as live ones, and leaving Share on "1 h" re-reads the last sample. Pinned in Task 12.
5. **Live refresh failures and a hidden tab.** After one good answer, a 502 keeps the sections and shows "The page couldn't be refreshed: 502 Bad Gateway (showing the last answer, from HH:MM:SS). Trying again in <n> s.". Hiding the tab stops the requests and the status line says "paused while this tab is hidden". Pinned in Task 14.

---

### Task 1: Doctor fixes describe themselves; links become routes (Go)

**Files:**
- Modify (first, as a separate docs PR, with Tasks 2–3's contract changes): contract §14.5 "Links" and "Findings", §14.6, and the Hub copy.
- Create: `internal/uiroute/uiroute.go` and `uiroute_test.go`.
- Modify: `internal/doctor/doctor.go` (`Finding.Fixes`, `Link.Open`), `internal/doctor/links.go` (labels), `internal/doctor/fixes.go` (new: the spec table), `internal/hub/doctor.go` (the per-server hints), `internal/doctor/links_test.go`, `internal/hub/doctor_test.go`.

**Interfaces:**
- Produces:

```go
package uiroute
// Link is a new-UI page: a fixed export path plus query parameters, and its words.
type Link struct {
	Route  string            `json:"route"`            // e.g. "/apps/instance/", "/settings/", "/usage/"
	Params map[string]string `json:"params,omitempty"` // e.g. {"id":"immich","tab":"settings"}
	Label  string            `json:"label"`
}
// FromHash maps a hash the Hub emits ("#apps/x/settings", "#usage/storage", …) to its route,
// exactly as ui/packages/routes/legacy.json does. false: not a known hash.
func FromHash(hash string) (route string, params map[string]string, ok bool)
```

```go
// doctor: Link gains  Open *uiroute.Link `json:"open,omitempty"` (set by Run beside Hash).
// Finding gains      Fixes []FixSpec    `json:"fixes,omitempty"` (one per fix_kind / more_fix_kinds, same order; one_click only).
type FixSpec struct {
	Kind   string     `json:"kind"`
	Label  string     `json:"label"` // "Rebind…", "Manage as shared folder…", "Apply again…", "Undo last fix…", "Revoke the password…", "Fix the owner…"
	Params []FixParam `json:"params,omitempty"`
}
type FixParam struct {
	Name        string   `json:"name"`
	Label       string   `json:"label"`
	Placeholder string   `json:"placeholder,omitempty"`
	Hint        string   `json:"hint,omitempty"`
	Choices     []string `json:"choices,omitempty"`
	Optional    bool     `json:"optional,omitempty"`
}
```

- **The spec table** is the old `FIX_LABEL` / `FIX_PARAMS`, verbatim:
  - `rebind_port`: `address` / "LAN address to bind to" / `192.168.1.10`;
  - `manage_as_folder`: `name` / "Folder name (optional)" / "Family media", and `id` / "Folder id (optional)" / `family-media`, both optional.
  - An unknown kind gets the label "Fix…".
  - `Hub.Doctor` sets `rebind_port`'s `hint` to "An address in <server>'s Local networks: <prefixes>" from `localNetworksOfLocked`. It sends no `choices`: the Hub knows the networks, not the host's addresses.
- **`Open.Label`** follows the old `linkOf`:
  - "Open " + the `PAGE_LABEL` entry, e.g. "Open Settings → Network" or "Open Backups → Core backups";
  - "Open setting" for an option;
  - "Open <Tab> tab" with the `TAB_LABEL` entry;
  - "Open app" otherwise.

- [ ] **Step 1: Write the failing tests.**
  - `TestFromHashMatchesLegacyTable` (replaces `TestDoctorLinkPattern`):
    - for every example in `ui/packages/routes/legacy.json` whose hash `doctor.LinkHashPattern` or `liveOpLink` can produce, `FromHash` gives the same path and query;
    - every hash `Link.Route()` can build from the `linkTabs` × `linkPages` sets maps (none falls through);
    - `#evil` → false.
  - `TestLinkOpenRouteAndLabel` (replaces `TestDoctorLinkOfNode`, case for case):
    - `{Instance:"immich", Tab:"settings"}` → `{route:"/apps/instance/", params:{id:"immich", tab:"settings"}, label:"Open Settings tab"}`;
    - `{Page:"usage/storage"}` → `{route:"/usage/", params:{view:"storage"}, label:"Open Usage → Storage"}`;
    - an option → "Open setting", with `opt`;
    - an invalid part → no `open` and no `hash`.
  - `TestFindingFixSpecs`: a `rebind_port` finding has `fixes:[{kind:"rebind_port", label:"Rebind…", params:[{name:"address", …, hint:"An address in this server's Local networks: 192.168.1.0/24"}]}]`; a `folder_owner` finding with `more_fix_kinds` lists both, in order; an explain-only finding has none.
- [ ] **Step 2:** Run `go test ./internal/uiroute/ ./internal/doctor/ -run 'LinkOpen|FixSpecs' ./internal/hub/ -run FindingFixSpecs`. Expected: FAIL.
- [ ] **Step 3: Implement.** `FromHash` is a table of regexes mirroring `legacy.json`'s entries the Hub emits, not a JSON read at run time: the test keeps the two equal.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(doctor): fixes carry their labels and parameters; links carry new-UI routes`.

### Task 2: Numeric scan results and steps for scans and fixes (Go)

**Files:**
- Modify: `internal/hub/ops.go` (`OpRecord.Scan`), `internal/hub/doctorscan.go`, `internal/hub/doctorfix.go` (`Fixer.Steps`), every fixer file, `internal/hub/async.go`.
- Test: `internal/hub/doctorscan_test.go`, `internal/hub/doctorfix_test.go`.

**Interfaces:**

```go
// OpRecord gains: Scan *ScanResult `json:"scan,omitempty"` (the doctor's scan only; result's strings stay).
type ScanResult struct {
	Targets, Scanned, Failed, Skipped int    // json: targets, scanned, failed, skipped
	SkippedPaths []SkippedPath               // json: skipped_paths
}
type SkippedPath struct{ Path, Why string } // json: path, why — e.g. {"/mnt/usb", "isn't mounted"}
// Fixer gains: Steps(f doctor.Finding, params map[string]string) []Step
```

- The scan op has one step per target (key `target:<n>`, label = the target path), so a running record reads "5 of 12 done".
- Each fixer's steps name what its Apply does, in its preview lines' words. `rebind_port` has `override` "Bind the port in the compose override", `restart` "Restart <instance>" and `audit` "Record the change". The folder fixes have one step per phase they already run.

- [ ] **Step 1: Write the failing tests.**
  - `TestDoctorScanResultNumbers`: a scan of 12 targets with one unmounted gives `scan:{targets:12, scanned:11, failed:0, skipped:1, skipped_paths:[{path:"/mnt/usb", why:"isn't mounted"}]}`, and `result.scanned` is still `"11"`.
  - `TestDoctorScanSteps`: mid-scan, 12 steps with 5 `done`.
  - `TestFixOpsReportSteps`: for every registered fixer, a successful apply's record has ≥ 1 step and all of them `done`; a failing rebind restart has `restart` `failed`.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'ScanResultNumbers|ScanSteps|FixOpsReportSteps'`. Expected: FAIL.
- [ ] **Step 3: Implement.** Pass the steps to `startAsync`, and mark them with `Progress.Start` / `Done` / `Fail`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(doctor): numeric scan results, and steps for scans and fixes`.

### Task 3: Storage `why`, measurement counts, the disk breakdown, `metrics_url`, Live labels (Go)

**Files:**
- Modify: `internal/hub/usage_view.go` (`StorageItem.Why`), `internal/hub/usage_storage.go` (`StorageView.RunningOp`, `DiskView.OtherIncludes` / `Reclaim`), `internal/hub/live.go` (`LiveOp` labels), `internal/httpapi/session.go` (`metrics_url`, Hub listener only).
- Test: `internal/hub/usage_storage_test.go`, `internal/hub/live_test.go`, `internal/httpapi/session_test.go`.

**Interfaces:**

```go
// StorageItem gains: Why string `json:"why,omitempty"` // Error without its "not measured" prefix(es), once
// StorageView.RunningOp becomes *StorageRunningOp:
type StorageRunningOp struct {
	AsyncOp          // op_id, op, instance (unchanged)
	Done  int `json:"done"`  // targets ended
	Total int `json:"total"` // targets planned
}
// DiskView gains:
//   OtherIncludes []string  `json:"other_includes"` // system | container_logs | writable_layers | build_cache | core_backups
//   Reclaim       []Reclaim `json:"reclaim"`
type Reclaim struct{ Cmd, What string } // json: cmd, what — what: unused_images | build_cache
// LiveOp gains:
//   TargetLabel string         `json:"target_label"` // "Nextcloud · Family", "the update batch", "shared folder Family photos", "server nas-2", "domain example.org", "storage", "the doctor’s scan", "the mail provider"
//   TargetKind  string         `json:"target_kind"`  // instance | updates | doctor | mail | usage | folder | server | domain | other
//   ActorLabel  string         `json:"actor_label"`  // actor, else "the maintenance window" (_updates), "the doctor" (_doctor), "schedule"
//   Open        *uiroute.Link  `json:"open,omitempty"` // from liveOpLink's hash, label "Open"; nil for an instance op
```

- The rules move verbatim from `web/donut.js:361–374`:
  - `other_includes` is `system` always; plus `container_logs`, `writable_layers` and `build_cache` on a `docker_data` disk; plus `core_backups` when `core_backups` is set.
  - `reclaim` is set only on the primary's `docker_data` disk with a non-Kubernetes runtime:
    - `{"<rt> image prune -a", "unused_images"}`, unless the images list says none are unused;
    - `{"docker builder prune", "build_cache"}` for Docker only.
- A folder's label uses its name, where the old UI used its id.
- `/api/session` gains `metrics_url`: `"https://metrics.<domain>/d/portcullis-usage"` on the Hub listener, and `""` on the people listener.

- [ ] **Step 1: Write the failing tests.**
  - `TestStorageItemWhy`: `error:"not measured: not measured on Kubernetes"` → `why:"not measured on Kubernetes"` (TestUsageJSNotMeasuredOnce's cases); `permission denied` stays as it is.
  - `TestStorageRunningOpCounts`: a measurement with 11 targets, 4 ended → `{done:4, total:11}`.
  - `TestDiskOtherAndReclaim` (TestShareDiskBreakdownNode's Go half):
    - Docker → both commands;
    - Podman → only `podman image prune -a`;
    - Kubernetes → none;
    - no unused images → no prune;
    - a worker's disk → none;
    - a `folder_root` disk → `other_includes:["system"]`.
  - `TestLiveOpLabels`: one record per key kind gives the table's labels; `_usage` → `open:{route:"/usage/", params:{view:"storage"}, label:"Open"}`.
  - `TestSessionMetricsURL`.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'StorageItemWhy|RunningOpCounts|OtherAndReclaim|LiveOpLabels' ./internal/httpapi/ -run SessionMetricsURL`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(usage,live): storage why and counts, disk breakdown, metrics_url, Live op labels`.

### Task 4: OpenAPI schemas and method checks for Doctor, Usage and Live

**Files:**
- Modify: `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Create: `internal/httpapi/doctor_usage_live_methods_test.go`.

| Operation | Request → response |
|---|---|
| `getDoctor` (3b's) | gains `Finding.fixes` (`FixSpec`, `FixParam`) and `Link.open` (`RouteLink`) |
| `postDoctorScan` | `{}` → 202 `OpAccepted` `{op_id, op, instance, poll}` (lift `opAcceptedBody` to a named type) |
| `getDoctorOp` | → `OpRecord` (with `scan`: `ScanResult`) |
| `postDoctorFindingsByFpPreview` | `{params}` → `FixPlan` (with `AssignPlan`) |
| `postDoctorFindingsByFpApply` | `{plan_hash, params}` → 202 `OpAccepted` |
| `postDoctorFindingsByFpMute` / `deleteDoctorFindingsByFpMute` | `{reason, token}` → `{}` / → `{}` |
| `getFoldersByIdOp`, `getDomainsByNameOp` | → `OpRecord` (a fix's `poll`) |
| `getUsageStorage` | → `StorageView` (`StorageRunningOp`, `DiskView`, `Reclaim`, `StorageGroup`, `StorageItem`, `FolderStorage`, `ImagesView`, `BackupsStorage`) |
| `postUsageStorageMeasure` | `{instance?}` → 202 `OpAccepted` |
| `getUsageStorageOp` / `postUsageStorageOpStop` | → `OpRecord` / `{}` → `OpRecord` |
| `getUsageExportCsv` | `?view=apps\|containers\|storage` → `text/csv` |
| `getLive` | → `LiveView` (every section type; `LiveOp.target_kind` an enum) |
| `getSession` | gains `metrics_url` |

**Interfaces:** `client.ts` exports each schema name above as an alias.

- [ ] **Step 1: Write the failing test** `TestOpenAPIDoctorUsageLiveSchemas`. It runs `checkSchema` for each row against its Go type.
- [ ] **Step 2: Write the failing test** `TestDoctorUsageLiveRefuseOtherMethods`:
  - on the old-UI handler, a wrong method on each path above answers 405 without calling the Hub fake (`/api/live` POST, `/api/doctor/scan` GET, `/api/usage/storage/op/stop` GET, …);
  - under `NextUI`, N1's JSON 404.
  - These patterns all carry methods. The PR description notes that the five parked read-only prefix handlers were done in 3a Task 3, and that this test asserts `/api/status` and `/api/templates` still answer POST with 405.
- [ ] **Step 3:** Run `go test ./internal/httpapi/ -run 'OpenAPIDoctorUsageLive|DoctorUsageLiveRefuse'`. Expected: FAIL.
- [ ] **Step 4:** Write the schemas and remove their `x-portcullis-schema: todo`. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 5:** Run the same tests and `cd ui && npm run typecheck`. Expected: PASS, and the todo count drops by 14.
- [ ] **Step 6: Commit** `feat(api): OpenAPI schemas for Doctor, Usage and Live`.

### Task 5: The op sheet for the Hub's own op keys, and records at a `poll` URL

**Files:**
- Create: `ui/apps/hub/components/op/op-endpoints.ts` and its test.
- Modify: `ui/apps/hub/lib/updates/queries.ts` (`fetchOpRecord`, `useOpRecord`, `useLastOpRecord` go through `opEndpoints`), `components/op/op-progress-sheet.tsx` (Stop URL), and their tests.

**Interfaces:**
- `opEndpoints(key: string): { record(opId?: string): string; stop?: string }`:

  | Key | `record` | `stop` |
  |---|---|---|
  | `_usage` | `/api/usage/storage/op` | `/api/usage/storage/op/stop` |
  | `_doctor` | `/api/doctor/op` | none |
  | `_folder.<id>` | `/api/folders/<id>/op` | none |
  | `_domain.<name>` | `/api/domains/<name>/op` | none |
  | `_server.<id>` | `/api/servers/<id>/op` | `/api/servers/<id>/op/stop` |
  | an instance id | `/api/instances/<id>/op?op_id=` | `/api/instances/<id>/op/stop` |

  Each segment is passed through `encodeURIComponent`. A key without a `stop` hides Stop in the sheet.
- `useOpRecordAt(poll: string | undefined, opId: string | undefined): UseQueryResult<OpRecord>` polls every 1000 ms while `running`. It accepts only a `poll` that starts with `/api/` and contains no `..`; anything else is an error, never a fetch.

- [ ] **Step 1: Write the failing tests.**
  - `op-endpoints.test.ts`, `every key kind maps` (TestOppStopUsageKey's assertions): `_usage` reads and stops at the storage routes, and never at `/api/instances/_usage/op/stop`.
  - `op-endpoints.test.ts`, `a foreign poll URL is refused`: `https://x/api/…` and `/api/../x` throw, and no fetch happens.
  - `op-progress-sheet.test.tsx`, `opens _usage and its Stop posts the storage stop`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/op`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): the op sheet follows the Hub's own op keys and poll URLs`.

### Task 6: The Doctor model, data hooks and nav counts

**Files:**
- Create in `ui/apps/hub/lib/doctor/`: `model.ts`, `md.tsx`, `queries.ts`, `badges.ts` (tests `ui/apps/hub/test/doctor-model.test.ts`, `doctor-md.test.tsx`, `doctor-badges.test.ts`).
- Modify: `ui/apps/hub/app/hub-shell.tsx`, `ui/apps/hub/test/layout.test.tsx`.

**Interfaces:**
- **`md.tsx`:** `mdNodes(text: string): React.ReactNode[]`. It uses the old regexes, `` /`([^`]+)`/ `` → `<code>` and `/\*([^*\s][^*]*)\*/` → `<em>`, and leaves every other character as text.
- **`model.ts`:**
  - `SEVERITIES = ['problem','warning','info']`, with the headings "Problems", "Warnings", "Notes" and the count words problem(s) / warning(s) / note(s) (notes §2.5);
  - `type SevFilter = 'all' | 'problem' | 'warning' | 'info' | 'muted'`;
  - `groups(report, filter): {sev, title, findings}[]`, and `muted(report)`;
  - `chips(report): {key: SevFilter, label: string, count: number}[]`: "All 6", "1 problem", "3 warnings", "2 notes", "1 muted";
  - `factsParts(f, folderNames): {kind: 'apps'|'folders'|'paths', items: string[]}[]`;
  - `lastScan(report): string | undefined`;
  - `scanLine(rec: OpRecord): string`: "Disk checks done: 11 of 12 scanned, 1 skipped (/mnt/usb isn't mounted)." with ", <n> failed" when set, from `rec.scan`;
  - `scanProgress(rec, now)`: "Scanning the shared folders and shared paths… 14 s · 5 of 12 done";
  - `fixProgress(rec, now)`: "Applying… 9 s · step 2 of 3: <label>";
  - `doctorFindingHref(fp, fix?)`: `/doctor/?fp=<fp>` plus `&fix=<kind>`;
  - `linkOf(f): {href, label} | null`, from `f.link.open`, only when `ROUTE_PATHS.hub` has its route.
- **`queries.ts`:**
  - `useDoctorReport()`: key `['doctor']`, `staleTime` 10000, no interval;
  - `useFolderNames()`: `getFolders`, giving id → name;
  - the mutations `usePreviewFix`, `useApplyFix`, `useMute`, `useUnmute`, `useDismiss` and `useScan`. Each invalidates `['doctor']` and `['nav-counts']` when it ends.
- **`badges.ts`:** `doctorNavBadges(n?: NavCounts): NavBadge[] | undefined` returns `[{key:'warning', tone:'neutral', count, label:'<n> warning(s)'}, {key:'problem', tone:'danger', count, label:'<n> problem(s)'}]`. The Doctor nav item gets `id: 'doctor-tab'` and these badges. Usage and Live get `id: 'usage-tab'` / `'live-tab'`.

- [ ] **Step 1: Write the failing tests.**
  - `doctor-md.test.tsx`, `code and emphasis only, everything else text` (Review Focus 2): `` "<img src=x onerror=alert(1)> *x* `y`" `` renders one `<em>`, one `<code>`, and the literal `<img` text, with no `img` element; `` "a `b" `` keeps the backtick.
  - `doctor-model.test.ts`, `groups, chips and the muted fold`.
  - `doctor-model.test.ts`, `scan and fix lines from structured records`.
  - `doctor-model.test.ts`, `links only for known routes` (TestDoctorLinkOfNode's UI half): an `open.route` of `/nope/` → null.
  - `doctor-badges.test.ts`, `two counts with labels`.
  - `layout.test.tsx`, `nav: Doctor shows grey warnings and red problems; Doctor, Usage and Live link to their pages` (TestUsageTabPlacement, TestLiveTabWired).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/doctor-model.test.ts apps/hub/test/doctor-md.test.tsx apps/hub/test/doctor-badges.test.ts apps/hub/test/layout.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Doctor model, markdown nodes, data hooks and two nav counts`.

### Task 7: The Doctor page: header, filters, groups and cards

**Files:**
- Create in `ui/apps/hub/components/doctor/`: `doctor-page.tsx`, `finding-card.tsx`, `doctor-focus.ts`, each with a test.
- Modify: `ui/apps/hub/app/doctor/page.tsx` (it renders `<DoctorPage />` in `<div id="doctor-root">`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<DoctorPage>`:**
  - The header has the title "Doctor" and the status line "Last disk scan: <date> · read <n> s ago" (`data-dr-last`), or "never". The primary action is *Run disk checks* (`data-dr-scan`, Task 8). Under it sits the drawn intro.
  - `data-dr-scan-result` is the inline note slot.
  - `data-dr-dns-unavailable` / `data-dr-mail-unavailable` are `warn` alerts with the old words.
  - The chips are toggle buttons with `aria-pressed`, preceded by "Show".
  - Then one `<section data-dr-sev="<sev>">` per non-empty group, headed "<Title> (<n>)". The muted ones go in `<details data-dr-sev="muted">` "Muted (<n>)".
  - Empty: "The doctor found nothing", then "Last disk scan <date>. <n> finding(s) is/are muted.".
  - `?instance=<id>` (3b's link) preselects an "Apps: <id> ×" filter.
- **`doctor-focus.ts`:** `useDoctorFocus(report)` reads `?fp=&fix=` once the report loads:
  - it opens the muted details if the finding is muted;
  - it scrolls to the card and rings it (`data-flash` for 2.5 s);
  - with `fix` naming one of its `fixes` kinds (or `fix=1`, its first), it opens that panel;
  - for a finding that is gone, it writes "That finding is gone: what produced it changed since." in `data-dr-scan-result`.
- **`<FindingCard f>`** (`data-dr-fp="<fp>"`, `data-dr-token`):
  - the severity badge and `data-dr-title`, both through `mdNodes`;
  - the why and the fix text;
  - the facts line: "Apps: <links to /apps/instance/?id=>", "Folders: <names>", "Paths: <Mono>";
  - the partial note "Based on a partial disk scan: the real counts can be higher.";
  - "Muted by <actor> on <date>: “<reason>”" (Hub time).
  - The action row, as drawn:
    - one teal button per `fixes` entry (`data-dr-fix="<kind>"`, its `label`), unless muted;
    - Explain (`data-dr-explain`, `aria-expanded`), which toggles `<ol data-dr-steps>`;
    - *Dismiss <user>…* per `dismiss` entry (`data-dr-dismiss`, `data-dr-dis-inst`, `data-dr-dis-comp`, `data-dr-dis-user`);
    - the link (`data-dr-link`, `linkOf`);
    - *Mute…* (`data-dr-mute`) or *Unmute* (`data-dr-unmute`) at the far right.
  - `data-dr-panel` holds the open fix or mute panel (Task 8).
  - On the phone the buttons wrap to full width.

- [ ] **Step 1: Write the failing tests.**
  - `doctor-page.test.tsx`, `renders in #doctor-root with groups, chips and muted fold`.
  - `doctor-page.test.tsx`, `chips filter by severity`.
  - `doctor-page.test.tsx`, `dns and mail unavailable alerts`.
  - `doctor-page.test.tsx`, `nothing found states the last scan and muted count`.
  - `finding-card.test.tsx`, `card parts and action row` (the `data-dr-*` hooks of `doctor.js:231–262`).
  - `finding-card.test.tsx`, `Explain toggles the steps`.
  - `finding-card.test.tsx`, `link label and route from open`.
  - `doctor-focus.test.tsx`, `?fp rings the card and opens the fix; a gone finding gets the note` (TestDoctorLinkPattern's UI half, and `data-doctor-fp` / `data-doctor-fix`).
  - `doctor-focus.test.tsx`, `fix=1 opens the first fix` (3e's LAN-only banner link).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/doctor`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page and card lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Doctor page with severity filters, finding cards and links to a finding`.

### Task 8: Fixes, mute, dismiss and the disk scan

**Files:**
- Create in `ui/apps/hub/components/doctor/`: `fix-panel.tsx`, `mute-panel.tsx`, `use-dismiss.tsx`, `scan-button.tsx`, `panel-store.ts`, each with a test.
- Modify: `finding-card.tsx`, `doctor-page.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **`panel-store.ts`:** `useDoctorPanels()`, a page-level store: fp → `{kind: 'fix', fix: string, plan?: FixPlan, params, busy, op?: {poll, opId}} | {kind: 'mute'}`. One panel is open per card. It survives every refetch, because the cards read it by fp. A busy card whose finding left the report keeps rendering its last finding until the op ends (Review Focus 1, H11 M7).
- **`<FixPanel fp fix: FixSpec>`** (`data-dr-fixkind`):
  - the title is the label without "…";
  - one `<Input data-dr-param="<name>">` per param, with its label, placeholder and `hint`;
  - *Preview* (`data-dr-preview`) when there are params; without params, it previews on open;
  - `data-dr-plan` holds "Loading the preview…", then `data-dr-lines` (`mdNodes`), the warnings, and "Downtime: <Mono ids> stopped for <downtime | a moment>, then started." (highlighted), plus the partial note;
  - `data-dr-op`;
  - *Apply* (`data-dr-apply`) is disabled until a preview loads, and again after any param edit;
  - *Cancel* (`data-dr-cancel`).
  - **Apply** POSTs `{plan_hash, params}`, then follows the 202's `poll` with `useOpRecordAt`. `data-dr-progress` shows `fixProgress`. The inputs, Preview and Cancel are disabled while busy.
  - **Done:** "Done in <dur>.", then 3d's `<OpResult>`, *Run the doctor again* (`data-dr-reload`), and *Close*.
  - **A 409:** the error, then "The setup changed since the preview. Nothing was changed. Preview again to see what the fix would do now." and *Preview again*. The plan is dropped.
  - **Another error** shows inline as `role="alert"`.
- **`<MutePanel fp token>`:**
  - "Why mute it?" `<Input data-dr-reason maxlength=200 placeholder="known, handled by the firewall">`, then Cancel and *Mute* (`data-dr-mute-go`);
  - the note "A muted finding comes back by itself when what produced it changes. Everyone with Hub access sees who muted it and why.";
  - an empty reason → "Give a reason.";
  - a 409 → "This finding changed since you opened it (its severity rose). It wasn't muted." and *Run the doctor again*.
  - Enter submits, as today.
- **`useDismiss()`:** `confirm({title:'Dismiss <user>?', body:'Only do this once <user>'s account was deactivated or deleted in <app name>: otherwise they keep their access to it.' + ' The finding goes away; it isn't muted, so it can't come back for the same account.', confirmLabel:'Dismiss <user>', danger:true})`. Its `onApprove` POSTs `/api/instances/{inst}/ai/dismiss {user, companion}`.
- **`<ScanButton>`:** POST `/api/doctor/scan`, then poll `/api/doctor/op` with `opId`. The header status line shows `scanProgress`. When it ends, `data-dr-scan-result` shows `scanLine` (or the error) plus the warnings, and the report is refetched.

- [ ] **Step 1: Write the failing tests.**
  - `fix-panel.test.tsx`, `params, preview lines and downtime; Apply off until previewed and after an edit`.
  - `fix-panel.test.tsx`, `apply follows the poll URL with step progress, then Run the doctor again and Close`.
  - `fix-panel.test.tsx`, `409 drops the plan and offers Preview again`.
  - `fix-panel.test.tsx`, `a busy card survives a refetch without its finding` (Review Focus 1).
  - `mute-panel.test.tsx`, `reason required, posts reason and token, 409 words` and `unmute deletes`.
  - `use-dismiss.test.tsx`, `styled confirm, Cancel focused, posts user and companion` (no `window.confirm`).
  - `scan-button.test.tsx`, `progress in the status line, then the numeric result note`.
  - Every panel passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/doctor`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the fix, mute, dismiss and scan lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Doctor fixes with preview and apply, mute, dismiss and the disk scan`.

### Task 9: Usage formats, rows and the sparkline

**Files:**
- Create in `ui/apps/hub/lib/usage/`: `format.ts`, `rows.ts`, `queries.ts` (tests `ui/apps/hub/test/usage-format.test.ts`, `usage-rows.test.ts`, `usage-queries.test.ts`).
- Create: `ui/apps/hub/components/usage/sparkline.tsx` and its test.
- Modify (3e): `lib/usage/instance.ts` (`storageRows` reads `why`; the regex goes), `components/usage-tab/usage-tab.tsx` (a "Last hour" section with the sparklines) and its test.

**Interfaces:**
- **`format.ts`:**
  - `fmtBytes`, `fmtRate`, `fmtCores`, `fmtPct` and `fmtNum` are the old helpers, returning `{text: string; nm: boolean}`. A null is `{text:'not measured', nm:true}`.
  - `ge(partial, v)` adds "≥ ".
  - `STATUS_WORDS`, `JOB_WORDS` and `jobsDoneText`: verbatim.
  - `STOP_WORDS` and `KIND_WORDS`: verbatim.
  - `OTHER_WORDS`, the `other_includes` keys in the old words: "the system and files outside Portcullis", "container logs", "the writable layers of containers Portcullis doesn't list", "the engine's build cache", "Portcullis core's own backups (<path>)".
  - `RECLAIM_WORDS`: `unused_images` → "Unused images. An app you turn on again pulls its own back."; `build_cache` → "The build cache (part of "Other used").".
- **`rows.ts`:**
  - `memBar(sample, host) → {pct, tone: 'ok'|'warn'|'bad'|'none', tail}`;
  - `cpuCell`;
  - `appRows(view, sort, dir)`: the old `sortKey`, with apps, then unknown projects, then core;
  - `containerRows(view, filter)`: the old filter, with `{n, total}` for "4 of 27 containers";
  - `stateText`, `doneJob`.
- **`queries.ts`:**
  - `useUsageView(window: 'last' | '1h')`: key `['usage', window]`, `usePoll` every 15000 ms;
  - `useUsageStorage({enabled})`: key `['usage','storage']`, every 15000 ms when enabled;
  - `useMeasure()`.
- **`<Sparkline values w h>`:** an `<svg aria-hidden>` with one `<polyline>` per run of numbers (a null breaks the line). Its points are `toFixed(1)` numbers only; "no history yet" when there are no numbers.

- [ ] **Step 1: Write the failing tests.**
  - `usage-format.test.ts`, `binary units` (TestUsageJSBinaryUnits): 1536 → "1.5 KiB", 1073741824 → "1.0 GiB", 150 GiB → "150 GiB".
  - `usage-format.test.ts`, `job words` (TestUsageJSJobWords).
  - `usage-rows.test.ts`, `memory bars amber at 80, red at 90, grey with no limit`.
  - `usage-rows.test.ts`, `sort keys and container filter`.
  - `usage-queries.test.ts`, `polls only when visible` (TestUsageJSPollsOnlyWhenVisible): a hidden document → no fetch in 30 s.
  - `sparkline.test.tsx`, `numbers only, gaps break the line` (TestUsageSparklineNumbersOnly): a string or NaN in the values gives no `NaN` in `points`.
  - `usage-tab.test.tsx` (3e's), `last hour sparklines while the tab is shown` (`data-ipane`): it doesn't poll after the tab is hidden.
  - `usage-instance.test.ts` (3e's), `not measured reads once from why` (TestUsageJSNotMeasuredOnce).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/usage-format.test.ts apps/hub/test/usage-rows.test.ts apps/hub/test/usage-queries.test.ts apps/hub/components/usage apps/hub/components/usage-tab apps/hub/test/usage-instance.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Usage formats, rows, queries and the sparkline`.

### Task 10: The Share model and donut geometry

**Files:**
- Create in `ui/apps/hub/lib/usage/`: `donut.ts`, `share.ts`, `colours.ts` (tests `ui/apps/hub/test/usage-donut.test.ts`, `usage-share.test.ts`, `usage-colours.test.ts`).
- Modify: `ui/packages/tokens/tokens.ts` and `theme.css` (the `--pc-cat-*` tokens), `ui/packages/tokens/contrast.test.ts`.

**Interfaces:**
- **`donut.ts`** is `web/donut.js`'s pure parts, ported:
  - `arcPath(cx, cy, r, a0, a1): string`, with `num()` 2-decimal numbers;
  - `sideOf(angle)`;
  - `layout(slices, {size, hole, total}) → {r, thick, paths: {key, d, side}[]}`, with a 2 px gap; a single 100 % slice is two half arcs;
  - `shares(values, total): string[]`: the largest-remainder rule, never "100 %" beside another non-zero row and never "0 %" for a non-zero one; "< 1 %";
  - `nm(why)`.
- **`share.ts`:**
  - `slices(view, metric: 'cpu'|'mem'|'io'|'net', server) → Donut`;
  - `diskDonut(view, storage, disk) → Donut`;
  - `drill(view, app, metric, storage?) → Donut`;
  - `disks(storage, server)`.
  - The rules are `donut.js`'s exactly: 7 named apps, then "<n> more apps", "Portcullis core", "Other use on the host" / "Other disk IO on the host", and "Free" for CPU and memory. Network has no host share ("of measured app traffic (no host-wide figure)"). There is a `missing` list, and a host `why` replaces the donuts. The disk slices are: apps, core, App backups, Shared between apps, Shared folders, App images, Core images, Other containers' images, Unused images with `upTo`, Other used, and Free. A note appears when the items exceed the disk's used figure.
  - Two changes: "Other used"'s hint is built from `disk.other_includes` with `OTHER_WORDS`, and the reclaim list is `disk.reclaim` (never client rules).
  - `type Donut = {slices: Slice[]; total; unit; caption; missing: {label, why}[]; why?; note?; reclaim?: Reclaim[]}`, and `Slice = {key, label, value, cls: string, app?: string, hint?, upTo?}`.
- **`colours.ts`:** `assignSlots(donuts: Donut[], sticky: Map<string, number>): Map<string, number>` (Review Focus 3). In each donut, a named app keeps its sticky slot if no other app of that donut holds it; otherwise it takes the lowest free slot 1–7 of that donut, which becomes sticky if it had none. `core` is always `cat-core`, and "more", "other" and "free" are neutral. The page keeps `sticky` in a ref for its life.
- **Tokens:** `--pc-cat-1..7`, `--pc-cat-core`, `--pc-cat-more`, `--pc-cat-other`, `--pc-cat-free`, in both themes, from the dataviz reference palette. Each reaches 3:1 against `--pc-surface`.

- [ ] **Step 1: Write the failing tests**, porting these node tests' fixtures and assertions case for case:
  - `usage-donut.test.ts`: `donut geometry` (TestDonutGeometry), `shares sum to 100` (from TestShareSlicesNode's share cases), `nm prefix once`.
  - `usage-share.test.ts`:
    - `metric slices` (TestShareSlicesNode);
    - `capacity and free` (TestShareCapacityNode);
    - `storage missing items` (TestShareStorageMissingNode);
    - `labels` (TestShareLabelsNode);
    - `drill by container` (TestShareDrillNode);
    - `servers and a worker's why` (TestShareServersNode);
    - `disk breakdown with other_includes and reclaim from the server` (TestShareDiskBreakdownNode, the UI half).
  - `usage-colours.test.ts`, `an app keeps its slot across donuts and polls; no repeat within a donut`: 9 apps with a swapped order on the second call.
  - `contrast.test.ts`, `categorical slots reach 3:1 on surface in both themes`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/usage-donut.test.ts apps/hub/test/usage-share.test.ts apps/hub/test/usage-colours.test.ts && npm test -w packages/tokens`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Share model, donut geometry and app-stable colours`.

### Task 11: The Share view

**Files:**
- Create in `ui/apps/hub/components/usage/`: `donut.tsx`, `share-card.tsx`, `share-view.tsx`, each with a test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<Donut donut slots selected onSelect tab>`:** an `<svg role="group" aria-label>`, with one `<path className="share-slice cat-<n>">` per drawn slice. Each path carries `data-share-key`, `data-share-tip`, `data-share-sub` and `data-share-side`. An app's slice is `role="button"` with `data-share-app` and the old `aria-label` ("<tip>, select it; again: open its containers"); the others are `role="img"`. Only the first donut puts its slices in the tab order. There are no `style` attributes, and no `<title>`. With nothing to draw it shows "nothing measured" or "not measured" with its reason.
- **`<ShareCard donut>`** (`data-share-card`): a two-up wide card, with the donut and its centre figure ("26 % used", "15.7 MiB/s"), beside the legend table.
  - Each legend row is `data-share-row="<key>"`: the colour swatch, the name (an app's is a button `data-share-app` that drills in), Use, and Share. The legend is always shown.
  - Missing items follow as "<label> · not measured: <why>" (`data-share-why`).
  - A storage card adds the slices' hints under their names, *Open Backups* on App backups, "(up to <size>)" for an `upTo`, and `data-share-reclaim`: "To free space, run on the host (the Hub deletes none of this)", then each `reclaim` entry as a copyable `<Mono>` command with its `RECLAIM_WORDS`. A disk at 97 % or more adds "Nearly full. Open the Doctor finding", linking to its finding when the report has one.
- **Selection and tooltip** (`data-share-tipbox`):
  - Hover, focus or tap on a slice shows the tooltip: its name, figure and share, and for an app "Click again: its containers". The box is placed by `data-share-side` classes.
  - A click, or the first tap, selects the slice: the others dim and its row is marked. A second click or tap drills in.
  - Escape clears the selection. The selection survives a poll (Review Focus 3).
- **`<ShareView view storage window server>`** (`data-share`):
  - the server picker (`data-share-server`, shown with more than one host);
  - the window toggle *Last sample* / *1 h average* (`data-share-window`, `aria-pressed`);
  - the CPU, Memory, Disk IO and Network cards, then "Storage", with "From the last storage measurement (<ago>). Measure again under Storage.", then one card per disk;
  - "Loading…" while storage is unread (`data-share-wait`);
  - a host `why` shows its text in place of the CPU, memory and IO cards.
  - **Drill:** "← All apps" (`data-share-back`) returns focus to that app's legend name. The heading is "<app> by container".

- [ ] **Step 1: Write the failing tests.**
  - `donut.test.tsx`, `slices carry the share hooks and names; no style attributes` (TestShareCSPFriendly).
  - `share-view.test.tsx`, `tooltip and selection by hover, focus and tap; second click drills` (TestShareTooltipSelectNode).
  - `share-view.test.tsx`, `drill and back restores focus`.
  - `share-view.test.tsx`, `window toggle and server picker`.
  - `share-view.test.tsx`, `selection survives a poll` (Review Focus 3).
  - `share-card.test.tsx`, `disk hints, upTo and reclaim commands render` (TestShareDiskHintsRenderNode).
  - `share-card.test.tsx`, `missing rows say why`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/usage`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the `data-share-*` lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Usage Share view with donuts, legends, tooltips and drill-down`.

### Task 12: The Usage page, By app and By container

**Files:**
- Create in `ui/apps/hub/components/usage/`: `usage-page.tsx`, `usage-head.tsx`, `by-app.tsx`, `by-container.tsx`, each with a test.
- Modify: `ui/apps/hub/app/usage/page.tsx` (it renders `<UsagePage />` in `<div id="usage-root">`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<UsagePage>`:**
  - `?view=share|apps|containers|storage`, defaulting to `share` (the user's ruling). A tab sets the view with `history.replaceState`.
  - The header has the title "Usage", the status line "sampled <n> s ago · every 15 s while this page is shown", the CSV menu, and "History in Grafana ↗" (`session.metrics_url`, `target="_blank" rel="noopener"`, shown only when `metrics_scraped`).
  - The CSV menu is a `DropdownMenu` of three `<a download>` links: apps.csv, containers.csv and storage.csv (`/api/usage/export.csv?view=`).
  - The view tabs are `data-usage-view="<k>"` buttons with `aria-pressed`: Share, By app, By container, Storage.
  - `<UsageHead>` (`data-usage-head`) is the old `headerHtml` strip in words, for the picked server: "This server: 8 CPUs, 31.3 GiB", Apps, Core, not shown and over limit. A stale sample is dimmed with its words, and an unverified engine shows the old warning.
  - The window applies to Share only. Leaving Share while it is on `1h` shows the `last` query, and never the hour's figures (Review Focus 4: the window is part of the query key, so an overtaken reply can't land).
- **`<ByApp>`:**
  - sortable header buttons `data-usage-sort="<k>"`, with `aria-sort`;
  - a caret `data-usage-toggle="<key>"` with `aria-expanded`, opening the app's container rows;
  - the status words under the name;
  - memory bars from `memBar`, and `ge` lower bounds;
  - the footer: "“not measured” means the Hub has no figure; “≥” marks a lower bound. Memory bars turn amber at 80 % and red at 90 % of the limit; grey means no limit (against the host's memory).";
  - below `md`, one card per app with a "Sort by" select.
  - Done job rows are dimmed and carry `data-usage-job`.
- **`<ByContainer>`:**
  - `<Input type="search" data-usage-filter placeholder="Filter by app or service">` and "4 of 27 containers";
  - a `DataTable` with column visibility and a *Columns…* menu. Net, Disk IO and PIDs are hidden by default below 1600 px (notes §1.23), with the note "Net and Disk IO columns are in the column menu (hidden by default at this width).";
  - the Limits text from the old words;
  - below `md`, cards;
  - "No container matches.".

- [ ] **Step 1: Write the failing tests.**
  - `usage-page.test.tsx`, `renders in #usage-root and opens on Share`.
  - `usage-page.test.tsx`, `view tabs and ?view=`; also, `the old hash #usage/containers lands on By container`.
  - `usage-page.test.tsx`, `CSV menu links` (TestUsageCSVLinks).
  - `usage-page.test.tsx`, `Grafana link from metrics_url only when scraped`.
  - `usage-page.test.tsx`, `leaving Share on 1 h shows the last sample; an overtaken reply is dropped` (Review Focus 4).
  - `usage-page.test.tsx`, `values are text nodes` (TestUsageJSEscapesAndDelegates: a container named `<b>x</b>` renders as text).
  - `by-app.test.tsx`, `sort, caret, status words, bars and lower bounds`.
  - `by-app.test.tsx`, `phone cards with Sort by`.
  - `by-container.test.tsx`, `filter keeps focus and counts; columns menu`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/usage`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, head, sort, toggle, filter and job lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Usage page with view tabs, CSV menu, By app and By container`.

### Task 13: The Storage view and Measure

**Files:**
- Create: `ui/apps/hub/components/usage/storage-view.tsx` and its test.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<StorageView storage>`:**
  - *Measure now* (`data-usage-measure=""`) is disabled while `running_op` is set;
  - "last full run <ago>";
  - while it runs, "measuring… <done> of <total>" with *Show progress*, which runs `useOpProgress().open('_usage')`;
  - **Disks:** bars at 90 / 97 %, then "546 GiB / 915 GiB · 59 % used, 369 GiB free" and the owners;
  - **Apps:** one group per app, with "total <size>", *Measure* (`data-usage-measure="<id>"`) and 3e's `storageRows` (kind words, mono targets, "shared, not in total", stop words, "measured <ago>", dimmed past 48 h with its words);
  - **Shared folders:** Folder, Size and Used by;
  - **Core**;
  - each with the old empty words.
  - Below `md`, stacked rows, as drawn.
- **Measure** POSTs `/api/usage/storage/measure` with `{instance?}`, opens the sheet on `_usage`, and shows the toast "Measuring storage". A refusal shows inline under the button. The sheet's Stop asks "Stop measuring? The targets done so far keep their new figures; the rest keep the old ones." with *Keep going* focused and *Stop* (Plan 2's inline confirm, with this question for `usage_measure`).

- [ ] **Step 1: Write the failing tests.**
  - `storage-view.test.tsx`, `disks, apps, folders and core sections` (TestUsageStorageView).
  - `storage-view.test.tsx`, `measuring shows done of total, Measure now off, Show progress opens _usage`.
  - `storage-view.test.tsx`, `measure posts the instance and a refusal shows inline`.
  - `storage-view.test.tsx`, `stop question for a measurement`.
  - The view passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/usage/storage-view.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `data-usage-measure` and the storage tests. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Usage Storage view with Measure and its progress`.

### Task 14: The Live page

**Files:**
- Create: `ui/apps/hub/lib/live/model.ts` (test `ui/apps/hub/test/live-model.test.ts`).
- Create in `ui/apps/hub/components/live/`: `live-page.tsx`, `live-sections.tsx`, each with a test.
- Modify: `ui/apps/hub/app/live/page.tsx` (it renders `<LivePage />` in `<div id="live-root">`), `ui/parity-ticks.json`.

**Interfaces:**
- **`model.ts`:**
  - `stripItems(v): {label, value: string}[]`: the old `stripHtml` rules, including "can't be read" and "≥ ";
  - `agoText(iso, now)`: verbatim;
  - `SHORT` and `signinWhat(e)`: verbatim;
  - `who(user, by): {as?: string; user}`;
  - `opLine(o, failed)`: "Updating <target_label>", "step 3 of 7: <step>", "started by <actor_label>", and "for 2 min" or "at HH:MM", with the action `{kind:'progress', key}` for a running instance op, otherwise `{kind:'open', href}` from `o.open`, or `/apps/instance/?id=` for an instance.
- **`<LivePage>`:**
  - `usePoll(['live'], …, 10000)`. TanStack keeps the last `data` on error.
  - The status line `data-live-head`: "updated <n> s ago · what is happening now, refreshed every 10 s while this page is shown". While hidden, it reads "paused while this tab is hidden" (`useDocumentVisible`).
  - `data-live-error`: "The page couldn't be refreshed: <msg> (showing the last answer, from <HH:MM:SS>). Trying again in <next interval> s." (Review Focus 5).
- **`<LiveSections v>`**, in the drawn order, each a `data-live-sec="<k>"` box:
  - `data-live-strip`: six tiles;
  - `data-live-imp` (`role="status"`): rows `data-live-imp-row`, each "<admin> as <person> since HH:MM, until HH:MM — “<reason>”" with "Stop it in Settings → Sign-in" (`/settings/?section=signin`);
  - People (`data-live-people`): rows `data-live-person`, with `data-live-by`, the amber eye tag "<by> as <user>", "being impersonated by <x>", the person linking to `/access/?section=signins&user=`, and `data-live-marks-partial` / `data-live-truncated`;
  - Operations (`data-live-ops`): rows `data-live-op-row`, *Show progress* (`data-live-op="<key>"`), and `<details data-live-details="failed">` (`data-live-failed`);
  - Apps (`data-live-apps`): rows `data-live-app`, `data-live-incomplete`, `data-live-partial`, and `<details data-live-details="quiet">` (`data-live-quiet`);
  - Sign-ins (`data-live-signins`): rows `data-live-signin="<kind>"`, `data-live-removed`, `data-live-unresolved`, `data-live-unknown`, and `<details data-live-details="ips">` (`data-live-ips`). A failed row is red, with an icon and its word.
  - A section that can't be read shows `data-live-cant` in a dashed box, "Can't be read right now: <why>". An empty one shows `data-live-empty` with the old words.
  - Every `<details>`' open state is React state keyed by its name, and the rows are keyed, so the open state and the focus survive the poll.
  - At `lg` and up, People and Operations sit side by side. Below `md`, every table becomes rows, as drawn.

- [ ] **Step 1: Write the failing tests.**
  - `live-model.test.ts`, `strip, words and op lines` (the word cases of TestLiveSectionsRender).
  - `live-sections.test.tsx`, `sections render with their hooks` (TestLiveSectionsRender).
  - `live-sections.test.tsx`, `a source that can't be read says so, never nobody` (TestLiveSectionsErrors).
  - `live-sections.test.tsx`, `details stay open and focus stays across a poll`.
  - `live-page.test.tsx`, `renders in #live-root and polls every 10 s only while visible` (TestLiveTabWired).
  - `live-page.test.tsx`, `failed refresh keeps the last answer with its time; hidden says paused` (Review Focus 5).
  - `live-page.test.tsx`, `Show progress opens the sheet for an instance op; Open links for the rest`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/live-model.test.ts apps/hub/components/live`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the Live lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Live page with sections, kept details and paused polling`.

### Task 15: Playwright suite for Doctor, Usage and Live, and the parity check

**Files:**
- Create: `ui/e2e/doctor.spec.ts`, `ui/e2e/usage.spec.ts`, `ui/e2e/live.spec.ts`, `ui/e2e/plan5-fixtures.ts`.
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/hub/`, with the mockups' data: `_api_usage.json` (extend 3a's), `_api_usage_storage.json`, `_api_live.json`, `_api_doctor.json` (extend), `_api_folders.json` (extend), and `metrics_url` in the session fixture.
- Modify: `ui/parity-ticks.json`.

**Interfaces:** `routePlan5(page, scenario: 'idle' | 'fix-rebind' | 'fix-409' | 'scanning' | 'measuring' | 'live-502' | 'impersonating')`, following Plan 2's pattern. Each test loops over the two themes.

- [ ] **Step 1: Write the failing specs.** For each project and theme:
  - `doctor page`: `/doctor/` loads; `#doctor-tab [data-badge=warning]` reads 3 and `[data-badge=problem]` reads 1; the chips filter; Explain opens; axe passes; no horizontal scroll.
  - `doctor fix`: *Rebind…* → type an address → Preview → the downtime callout → Apply → the step progress → *Run the doctor again*. The 409 scenario offers *Preview again*.
  - `doctor link`: `/doctor/?fp=<fp>&fix=rebind_port` rings the card with its panel open; `#doctor` lands on `/doctor/`.
  - `dismiss and mute`: Dismiss opens the styled dialog with Cancel focused; Mute requires a reason.
  - `usage share`: `/usage/` opens on Share; a slice's tap shows the tooltip and a second tap drills; ← All apps returns; the reclaim commands show; no horizontal scroll at 390 px.
  - `usage views`: By app sorts and expands; By container filters and the Columns menu shows Net; Storage → Measure now → the sheet on `_usage` → Stop → *Keep going* is focused.
  - `live page`: `/live/` shows the strip and sections; the quiet apps `<details>` stays open across a 10 s poll (advanced with `page.clock`); the 502 scenario keeps the sections with the note.
  - `impersonating`: every write in the three pages is disabled with the reason, and the reads work.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test doctor.spec.ts usage.spec.ts live.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with `| Doctor + Usage + Live (Plan 5) | 135 / 135 |`. Then run `grep -c '^- \[ \] Doctor + Usage + Live (Plan 5)' docs/superpowers/ui-parity.md`. Expected: `0`.
- [ ] **Step 6: Commit** `test(ui): Doctor, Usage and Live Playwright suites in three engines, two viewports and both themes`.

---

## Parity map (the 135 "Doctor + Usage + Live (Plan 5)" lines)

Keys are `Doctor + Usage + Live (Plan 5) | <item>`. A key that appears on two lines (the `data-share-*` hooks of `donut.js` and `share.js`) ticks both. `hook data-usage-age` is ticked by 3e. Paths are under `ui/apps/hub/` unless they say otherwise. "e2e" means `ui/e2e/<page>.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestDoctorLinkPattern` | 1 | `internal/uiroute/uiroute_test.go::TestFromHashMatchesLegacyTable` |
| test `TestDoctorLinkOfNode` | 1 | `internal/doctor/links_test.go::TestLinkOpenRouteAndLabel` |
| test `TestOppStopUsageKey` | 5 | `components/op/op-endpoints.test.ts::every key kind maps` |
| hooks `data-doctor-fp`, `data-doctor-fix`, `data-doctor-goto` | 7 | `components/doctor/doctor-focus.test.tsx::?fp rings the card and opens the fix; a gone finding gets the note` |
| hooks `data-tab`, value `data-tab="doctor"`, ids `#tab-doctor`, `#tab-usage`, `#tab-live` | 6 | `test/layout.test.tsx::nav: Doctor shows grey warnings and red problems; Doctor, Usage and Live link to their pages` |
| test `TestUsageTabPlacement`, test `TestLiveTabWired` | 6, 14 | the same layout test; `components/live/live-page.test.tsx::renders in #live-root and polls every 10 s only while visible` |
| id `#doctor-root`, hooks `data-dr-sev`, `data-dr-last` | 7 | `components/doctor/doctor-page.test.tsx::renders in #doctor-root with groups, chips and muted fold` |
| hooks `data-dr-dns-unavailable`, `data-dr-mail-unavailable` | 7 | `doctor-page.test.tsx::dns and mail unavailable alerts` |
| hooks `data-dr-fp`, `data-dr-token`, `data-dr-title`, `data-dr-fix`, `data-dr-dismiss`, `data-dr-dis-inst`, `data-dr-dis-comp`, `data-dr-dis-user`, `data-dr-mute`, `data-dr-unmute`, `data-dr-panel` | 7 | `components/doctor/finding-card.test.tsx::card parts and action row` |
| hooks `data-dr-explain`, `data-dr-steps` | 7 | `finding-card.test.tsx::Explain toggles the steps` |
| hook `data-dr-link` | 7 | `finding-card.test.tsx::link label and route from open` |
| hooks `data-dr-fixkind`, `data-dr-param`, `data-dr-preview`, `data-dr-plan`, `data-dr-lines`, `data-dr-apply`, `data-dr-cancel` | 8 | `components/doctor/fix-panel.test.tsx::params, preview lines and downtime; Apply off until previewed and after an edit` |
| hooks `data-dr-op`, `data-dr-progress`, `data-dr-reload` | 8 | `fix-panel.test.tsx::apply follows the poll URL with step progress, then Run the doctor again and Close` |
| hooks `data-dr-reason`, `data-dr-mute-go` | 8 | `components/doctor/mute-panel.test.tsx::reason required, posts reason and token, 409 words` |
| confirm `'Dismiss ' + user + '? …'` | 8 | `components/doctor/use-dismiss.test.tsx::styled confirm, Cancel focused, posts user and companion` |
| hooks `data-dr-scan`, `data-dr-scan-result` | 8 | `components/doctor/scan-button.test.tsx::progress in the status line, then the numeric result note` |
| route `/^doctor$/` | 15 | e2e doctor `doctor link` |
| test `TestUsageJSBinaryUnits` | 9 | `test/usage-format.test.ts::binary units` |
| test `TestUsageJSJobWords`, hook `data-usage-job` | 9 | `test/usage-format.test.ts::job words` |
| test `TestUsageJSPollsOnlyWhenVisible` | 9 | `test/usage-queries.test.ts::polls only when visible` |
| test `TestUsageSparklineNumbersOnly` | 9 | `components/usage/sparkline.test.tsx::numbers only, gaps break the line` |
| hook `data-ipane` | 9 | `components/usage-tab/usage-tab.test.tsx::last hour sparklines while the tab is shown` |
| test `TestUsageJSNotMeasuredOnce` | 9 | `test/usage-instance.test.ts::not measured reads once from why` |
| test `TestDonutGeometry` | 10 | `test/usage-donut.test.ts::donut geometry` |
| test `TestShareSlicesNode` | 10 | `test/usage-share.test.ts::metric slices` |
| test `TestShareCapacityNode` | 10 | `test/usage-share.test.ts::capacity and free` |
| test `TestShareStorageMissingNode` | 10 | `test/usage-share.test.ts::storage missing items` |
| test `TestShareLabelsNode` | 10 | `test/usage-share.test.ts::labels` |
| test `TestShareDrillNode` | 10 | `test/usage-share.test.ts::drill by container` |
| test `TestShareServersNode` | 10 | `test/usage-share.test.ts::servers and a worker's why` |
| test `TestShareDiskBreakdownNode` | 10 | `test/usage-share.test.ts::disk breakdown with other_includes and reclaim from the server` |
| test `TestShareCSPFriendly`, hooks `data-share-key`, `data-share-side`, `data-share-sub`, `data-share-tip` (both lines each) | 11 | `components/usage/donut.test.tsx::slices carry the share hooks and names; no style attributes` |
| test `TestShareTooltipSelectNode`, hooks `data-share-tipbox`, `data-share-row`, `data-share-app` (both lines) | 11 | `components/usage/share-view.test.tsx::tooltip and selection by hover, focus and tap; second click drills` |
| hook `data-share-back` | 11 | `share-view.test.tsx::drill and back restores focus` |
| hooks `data-share-window`, `data-share-server`, `data-share`, `data-share-wait` | 11 | `share-view.test.tsx::window toggle and server picker` |
| test `TestShareDiskHintsRenderNode`, hooks `data-share-reclaim`, `data-share-card` | 11 | `components/usage/share-card.test.tsx::disk hints, upTo and reclaim commands render` |
| hook `data-share-why` | 11 | `share-card.test.tsx::missing rows say why` |
| id `#usage-root`, hooks `data-usage-share`, `data-usage-head` | 12 | `components/usage/usage-page.test.tsx::renders in #usage-root and opens on Share` |
| hook `data-usage-view`, route `/^usage(?:\/(share\|apps\|containers\|storage))?$/` | 12 | `usage-page.test.tsx::view tabs and ?view=` |
| test `TestUsageCSVLinks` | 12 | `usage-page.test.tsx::CSV menu links` |
| test `TestUsageJSEscapesAndDelegates` | 12 | `usage-page.test.tsx::values are text nodes` |
| hooks `data-usage-sort`, `data-usage-toggle` | 12 | `components/usage/by-app.test.tsx::sort, caret, status words, bars and lower bounds` |
| hook `data-usage-filter` | 12 | `components/usage/by-container.test.tsx::filter keeps focus and counts; columns menu` |
| test `TestUsageStorageView` | 13 | `components/usage/storage-view.test.tsx::disks, apps, folders and core sections` |
| hook `data-usage-measure` | 13 | `storage-view.test.tsx::measuring shows done of total, Measure now off, Show progress opens _usage` |
| test `TestLiveSectionsRender`; hooks `data-live-strip`, `data-live-imp`, `data-live-imp-row`, `data-live-people`, `data-live-person`, `data-live-by`, `data-live-marks-partial`, `data-live-truncated`, `data-live-app`, `data-live-apps`, `data-live-incomplete`, `data-live-partial`, `data-live-quiet`, `data-live-op`, `data-live-op-row`, `data-live-ops`, `data-live-failed`, `data-live-unknown`, `data-live-ips`, `data-live-signins`, `data-live-signin`, `data-live-removed`, `data-live-unresolved`, `data-live-sec` | 14 | `components/live/live-sections.test.tsx::sections render with their hooks` |
| test `TestLiveSectionsErrors`, hooks `data-live-cant`, `data-live-empty` | 14 | `live-sections.test.tsx::a source that can't be read says so, never nobody` |
| hook `data-live-details`, values `data-live-details="quiet"`, `data-live-details="failed"`, `data-live-details="ips"` | 14 | `live-sections.test.tsx::details stay open and focus stays across a poll` |
| id `#live-root`, hooks `data-live-head`, `data-live-error` | 14 | `components/live/live-page.test.tsx::failed refresh keeps the last answer with its time; hidden says paused` |
| route `/^live$/` | 15 | e2e live `live page` |

## Done when

- Tasks 1–15 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with "Doctor + Usage + Live (Plan 5)" at 135 / 135.
- `TestOpenAPISchemaTodoCount` logs 14 fewer `todo` operations.
- With `HUB_DEV=1 HUB_UI=next`, `/doctor/`, `/usage/` and `/live/` work end to end on the fixture Hub, in three engines, two viewports and both themes.
