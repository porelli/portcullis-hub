# Next.js UI — Plan 4: Backups — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build `/backups/` (the core backup card, the scheduled-backups card and every instance archive, with Back up, Restore here, Restore as new and Delete), plus the sidebar's Backups count. Every one of the 46 "Backups (Plan 4)" lines of `docs/superpowers/ui-parity.md` is ticked and pinned by a test. Move the client-side backup logic to the server, as the approved notes ask:
- `in_core` per archive;
- `stale` / `overdue` on the core backup, and `skipped` on a schedule;
- one `GET /api/nav-counts` read for the sidebar;
- per-volume progress on backup and restore steps;
- restore warnings with a `code`;
- the Hub's time zone in `/api/session`.

**Starts after Hub PR #98 (Plan 2) is merged, and after Plan 3's sub-plans 3a, 3d and 3e are merged.** It consumes:
- 3a: `useInstances`, `useInstanceOps`, `instName`, `<Button write>` usage, the `DataTable` `renderCard` pattern;
- 3d: the op sheet for every op (`OP_WORDS.backup` / `restore`), `<OpResult>`, and `OpRecord.result` as `map[string]any`;
- 3e: the inline panels `<RestorePanel>`, `<RestoreAsPanel>` and `<DeleteBackupPanel>` (`components/backups-tab/`), and their OpenAPI schemas (`getInstancesByIdBackups`, `postInstancesByIdBackups`, `postInstancesByIdRestore`, `postInstancesRestore`, `deleteBackupsByIdByName`).

3b, 3c and 3f aren't needed. Plan 5 starts after this plan, because it consumes `GET /api/nav-counts` and the Hub-time helpers. This plan ships as one Hub PR, with its contract docs PR merged first.

**Architecture:**
- **Go:** the archive list, the core status and the schedules gain computed fields. A new `GET /api/nav-counts` sums the Backups and Doctor states. The backup and restore steps report `volumes[]`, and restores report `warning_details[]`. All of it is additive: the string fields stay, because MCP tools and the frozen old UI read them.
- **UI:** pure helpers in `ui/apps/hub/lib/backups/` and `lib/time/`, TanStack Query hooks, and components in `ui/apps/hub/components/backups/`. The restore and delete panels are 3e's, mounted under the page's rows.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Plans 1, 2 and 3a/3d/3e,** for their Interfaces: `api`, `usePoll`, `NavItem.badges` / `NavBadge`, `confirm`, `Sheet`, `DataTable`, `Mono`, `Badge`, `Button write`, `useQueryParam`, `toast`, `useMediaQuery`, `useOpProgress`, `OpSteps`, `useOpRecord`, `parity-ticks.json`, `expectNoA11yViolations`, `expectNoHorizontalScroll`, `settle`.
- **Mockups** (approved as drawn on 2026-12-22, with every API change in notes §3): `.superpowers/brainstorm/plan45-backups-doctor/content/backups.html` and `notes.md` §1.1–1.9, §2.1–2.4, §3.1–3.3, §3.11 (workspace root). Their words are the copy.
- **The old UI:** `web/backups.js`, and the restore and delete flows in `web/index.html` (5090–5240). Also `internal/httpapi/webui_backups_test.go`.
- **Contract:** §11.5–11.7, §5.1.

## Global Constraints

- Plan 1's and Plan 2's Global Constraints apply unchanged:
  - static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes;
  - the secret rules;
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the old-UI freeze (`web/` isn't touched);
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; after Go changes `go vet ./... && go test -race ./... && gofmt -l .`; after UI changes `make ui && make ui-check`).
- **The contract page first.** Every API change below goes in `portcullis-docs/docs/guides/integration-contracts.md` and its Hub copy `web/docs/integration-contracts.md`, in one docs PR that merges before the Hub PR.
- **API changes are additive.** Keep every existing field. Nothing an MCP tool or the CLI reads changes shape. `GET /api/nav-counts` has no MCP tool.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use `web/backups.js`'s words verbatim. Reasons read in words: `manual`, `scheduled`, `update` → "before update", `db_upgrade` → "before DB upgrade", `delete` → "before delete", `restore` → "before restore", `move`, `core`. The chips still filter on the API keys.
- **Times.** Instants are shown in the Hub's time zone (`session.time_zone`), formatted `22 Dec 2026, 02:30`, with relative words from the old `ago()` ("9 hours ago", "in 15 hours", "just now"). The schedules card says "(the Hub's time zone)", as drawn. Never `toLocaleString()` with the browser's zone.
- **Sizes** use binary units from the old `fmtSize`: B, KiB, MiB, GiB, TiB, with one decimal above B.
- **Confirms and refusals:**
  - Back up uses `confirm()` (Cancel focused, a teal primary);
  - restore and delete are 3e's inline panels, and only one is open at a time;
  - a refusal shows inline as `role="alert"`, never as a toast.
- **No colour or tooltip alone.** The "In core backup" badge carries its word. The old `title` text moves to the table's footer.
- **Each section loads on its own.** A failing section shows its error in place, with *Try again*, and the others still render.
- **Hooks.** Every `data-bk-*` hook and id in the parity list stays on its equivalent element: `#backups-root`, `#backups-core`, `data-bk-row="<archive>"`, `data-bk-incore="<word>"`, and the rest.
- **Impersonation.** *Back up an instance…*, *Back up …*, *Restore here…*, *Restore as new…* and Delete are `<Button write>`. The lists still read.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

## Review Focus

1. **A browser in another time zone.** The Hub runs in `Europe/Rome` and the test sets `TZ=Pacific/Auckland`. "daily at 03:00", the next run and every Created time still read in Rome time, and nothing shifts by the browser's offset. Pinned in Task 4.
2. **A finished backup hidden by the filters.** A backup of an instance the current filters hide (another instance is chosen, or "Deleted instances only" is on) still shows its "Backup … written" note, followed by "It's hidden by the filters." and *Clear the filters*. Nothing is highlighted until the filters are cleared. Pinned in Task 8.
3. **A backup that is stopped or fails.** The sheet's Stop, or a failed copy, writes no archive. The inline note says "No backup was written: <the op's error or stop words>", no row is highlighted, and the list is still refetched. Pinned in Task 8.
4. **A 63-character instance id and a long archive name on a phone.** The card's id and its mono file name truncate with a `title`, and the page never scrolls sideways at 390 px. Pinned in Task 9.
5. **Impersonation.** Every write in the list above is disabled with "Read-only while impersonating". The three sections and the filters still work. Pinned in Task 9.

---

### Task 1: Server-computed backup states, `GET /api/nav-counts`, and the Hub's time zone (Go)

**Files:**
- Modify (first, as a separate docs PR): contract §11.5 (`in_core`, the 2 h run bound), §11.7 (the `backups/core` and `backups/schedules` rows, and the new `nav-counts` row), §5.1 (`time_zone`); the Hub copy too.
- Modify: `internal/hub/backup.go` (`BackupEntry.InCore`), `internal/hub/corebackup.go` (`CoreBackupRun.Stale`, `CoreBackupStatus.Stale` / `Overdue`, `BackupScheduleView.Skipped`, `InCoreOf`), `internal/httpapi/instances.go` (`listBackups` fills `in_core`), `internal/httpapi/backups_tab.go` (`handleNavCounts`), `internal/httpapi/session.go`, `cmd/hub/main.go` (`TZ` → `Config.TimeZone`), `api/openapi.yaml` (the new route).
- Test: `internal/hub/corebackup_test.go`, `internal/httpapi/backups_tab_test.go`, `internal/httpapi/session_test.go`.

**Interfaces:**
- Produces:

```go
// In core backup, from the core status (web/backups.js inCore, moved here).
const (
	InCoreOffsite = "offsite"
	InCoreLocal   = "local"
	InCoreNotYet  = "not_yet"
	InCoreUnknown = "unknown"
)
// CoreRunMax is a run's assumed length when duration_s isn't recorded (Kubernetes):
// the backup unit's TimeoutStartSec.
const CoreRunMax = 2 * time.Hour
func InCoreOf(createdAt time.Time, core CoreBackupStatus) string
// BackupEntry gains:    InCore string `json:"in_core"`
// CoreBackupRun gains:  Stale bool `json:"stale"`   // now − last_success > doctor.BackupStaleAfter (26 h)
// CoreBackupStatus gains:
//   Stale   bool `json:"stale"`   // Local.Stale || Offsite.Stale
//   Overdue bool `json:"overdue"` // config_reported && next_run != nil && next_run < now (never on Kubernetes)
// BackupScheduleView gains: Skipped bool `json:"skipped"` // next_run != nil && state != "ready"
```

- **`GET /api/nav-counts`** is on the Hub listener only, admins only. Its body is `navCounts`:

```go
type navCounts struct {
	Backups *navBackups `json:"backups"` // nil when the caller can't read Backups
	Doctor  *navDoctor  `json:"doctor"`  // nil when the caller can't read the doctor (folderAdmin)
	// BackupsError / DoctorError: that source couldn't be read (its badge is then not shown).
	BackupsError string `json:"backups_error,omitempty"`
	DoctorError  string `json:"doctor_error,omitempty"`
}
type navBackups struct{ CoreStale, CoreOverdue bool; SkippedSchedules int } // json: core_stale, core_overdue, skipped_schedules
type navDoctor struct{ Problems, Warnings int }                             // json: problems, warnings (unmuted, Report.Counts)
```

  It answers `Cache-Control: no-store`, with each source read with its own handler's rules. A failing source never fails the whole answer.
- **`/api/session`** gains `time_zone`: the `TZ` value when `time.LoadLocation` accepts it, otherwise `"UTC"`. It is sent on both listeners.

- [ ] **Step 1: Write the failing tests.**
  - `TestBackupInCore` (it replaces the old node `TestBackupsInCore` case for case). Use a fixture core with local at 02:30 (duration 6 min) and offsite at 02:41 (14 min):
    - an archive from 02:00 → `offsite`;
    - one from 02:35 → `local`;
    - one from 03:00 → `not_yet`;
    - an offsite run whose local copy came just before it: the earlier local start bounds it;
    - no `duration_s` → the 2 h bound;
    - `source: "none"`, or an `error` → `unknown`.
  - `TestCoreBackupStaleOverdue`:
    - local 9 h ago → `stale` false; offsite 2 days ago → `stale` true, so the status is stale;
    - `next_run` 1 day ago with `config_reported` → `overdue`;
    - `source: "kubernetes"` is never overdue.
  - `TestBackupSchedulesSkipped`: an `unreachable` server with a `next_run` → `skipped: true`; a `ready` one → false; one that is off → false.
  - `TestListBackupsInCore`: `GET /api/backups` and `GET /api/instances/{id}/backups` carry `in_core` on every entry.
  - `TestNavCounts`:
    - the fixture gives `{"backups":{"core_stale":true,"core_overdue":false,"skipped_schedules":1},"doctor":{"problems":1,"warnings":3}}`;
    - a doctor read error gives `doctor: null` with `doctor_error` set, and backups still answers;
    - the people listener answers 404;
    - a non-admin gets 403.
  - `TestSessionTimeZone`: with `TZ=Europe/Rome`, `time_zone` is `"Europe/Rome"`; unset or invalid → `"UTC"`.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'InCore|StaleOverdue|Skipped' ./internal/httpapi/ -run 'ListBackupsInCore|NavCounts|SessionTimeZone'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `InCoreOf` is `inCore` from `web/backups.js:84–97`, in Go: the same comparisons, with `CoreRunMax` in place of `RUN_MAX_S`.
  - `listBackups` reads `CoreBackupStatus` once per list.
  - `doctor.BackupStaleAfter` is the one 26 h constant: the UI never repeats it.
  - Register `GET /api/nav-counts` on the Hub mux only. Add it to the OpenAPI route list and the route recorder's expectations.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS, and no gofmt output.
- [ ] **Step 5: Commit** `feat(backups): server-computed in_core, stale, overdue and skipped; GET /api/nav-counts; the Hub's time zone in the session`.

### Task 2: Per-volume progress and coded restore warnings (Go)

**Files:**
- Modify (in Task 1's docs PR): contract §11.7 "The op record" (a step's `volumes`, and the record's `warning_details`).
- Modify: `internal/hub/progress.go` (`Step.Volumes`, `Progress.Volumes`), `internal/hub/ops.go` (`OpRecord.WarningDetails`), `internal/hub/backup.go` (`writeBackup`), `internal/hub/restore.go` (the volume fill loop and every `res.Warnings = append` site), `internal/hub/async.go`.
- Test: `internal/hub/backup_test.go`, `internal/hub/restore_test.go`.

**Interfaces:**
- Produces:

```go
// VolumeProgress is one volume of a backup or restore step (Step.Volumes).
type VolumeProgress struct {
	Volume     string `json:"volume"`      // the engine volume name, e.g. pc-nextcloud-family_data
	DoneBytes  int64  `json:"done_bytes"`
	TotalBytes int64  `json:"total_bytes"` // 0 = unknown
}
// Step gains:  Volumes []VolumeProgress `json:"volumes,omitempty"`
func (p *Progress) Volumes(key string, pct int, detail string, vols []VolumeProgress) // throttled like Percent

// OpWarning is a warning with what it concerns (OpRecord.WarningDetails, beside Warnings).
type OpWarning struct {
	Text    string `json:"text"`              // the same text as in Warnings
	Code    string `json:"code"`              // volume_emptied | database_only | folder_ref_dropped | path_shared | archived_rows | placeholder_rows | rolled_back | other
	Setting string `json:"setting,omitempty"` // the option key it concerns
	Path    string `json:"path,omitempty"`    // a host path
	Volume  string `json:"volume,omitempty"`
}
// OpRecord gains: WarningDetails []OpWarning `json:"warning_details,omitempty"`
```

- **Backup:** each `volume:<key>` step gets one entry. Its `total_bytes` is the storage cache's last `alloc_bytes` for that volume, or 0 when it isn't measured.
- **Restore:** the `volumes` step gets one entry per planned volume, with `total_bytes` = its tar's size.
- `Warnings` stays the list of texts, in the same order.

- [ ] **Step 1: Write the failing tests.**
  - `TestBackupStepVolumes`: mid-copy, step `volume:data` has `volumes:[{volume:"pc-x_data", done_bytes:>0, total_bytes:<the cache figure>}]` and its detail is still `"<n> MiB copied"`. An unmeasured volume has `total_bytes: 0`.
  - `TestRestoreStepVolumes`: the `volumes` step lists every volume with its tar size, and a finished restore has `done_bytes == total_bytes` on each.
  - `TestRestoreWarningCodes`:
    - an archive lacking a volume → `{code:"volume_emptied", volume:"pc-x_cache"}`;
    - a database-only archive → `database_only`;
    - a restore-as of a template with a `path` setting → `{code:"path_shared", setting:"data_dir", path:"/srv/nextcloud"}`;
    - an unknown append site → `other`;
    - in every case, `WarningDetails[i].Text == Warnings[i]`.
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'StepVolumes|RestoreWarningCodes'`. Expected: FAIL.
- [ ] **Step 3: Implement.**
  - `writeBackup`'s count callback calls `p.Volumes`.
  - The restore loop keeps a per-volume slice.
  - Each warning append site appends through a helper `res.warn(code, text, opt OpWarning)`, so the text and the detail can't drift apart.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(backups): per-volume progress on backup and restore steps; coded restore warnings`.

### Task 3: OpenAPI schemas and method checks for the Backups page

**Files:**
- Modify: `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Create: `internal/httpapi/backups_methods_test.go`.

| Operation | Request → response (Go type) |
|---|---|
| `getBackups` | → `BackupEntry[]` (`hub.BackupEntry`, with `in_core` as the enum `offsite\|local\|not_yet\|unknown`) |
| `getBackupsCore` | → `CoreBackupStatus` (with `CoreBackupRun`; `source`: `textfile\|kubernetes\|none`, from the Go constants) |
| `getBackupsSchedules` | → `BackupScheduleView[]` (`schedule.mode`: `off\|daily\|weekly`) |
| `getNavCounts` | → `NavCounts` |
| `getSession` | gains `time_zone` |

3e's `OpStep` and `OpRecord` schemas gain `volumes` (`VolumeProgress[]`) and `warning_details` (`OpWarning[]`, `code` an enum).

**Interfaces:** `client.ts` exports `BackupEntry`, `InCore`, `CoreBackupStatus`, `CoreBackupRun`, `BackupScheduleView`, `NavCounts`, `VolumeProgress` and `OpWarning`.

- [ ] **Step 1: Write the failing test** `TestOpenAPIBackupsSchemas`. It runs `checkSchema` for each row against its Go type, and checks `OpStep.volumes` and `OpRecord.warning_details`.
- [ ] **Step 2: Write the failing test** `TestBackupsOperationsRefuseOtherMethods`.
  - On the old-UI handler, POST, PUT and DELETE on `/api/backups`, `/api/backups/core`, `/api/backups/schedules` and `/api/nav-counts` answer 405 without calling the Hub fake.
  - GET on `/api/backups/{id}/{name}` answers 405.
  - Under `NextUI` they answer parked item N1's JSON 404. Assert that, and name N1 in a comment.
  - These patterns all carry a method, so no handler needs its own check. The read-only prefix handlers Plan 1 parked are 3a's (Task 3), and none of them is a Backups route.
- [ ] **Step 3:** Run `go test ./internal/httpapi/ -run 'OpenAPIBackups|BackupsOperations'`. Expected: FAIL.
- [ ] **Step 4:** Write the schemas, and remove their `x-portcullis-schema: todo`. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 5:** Run the same tests and `cd ui && npm run typecheck`. Expected: PASS, and the todo count drops by 4.
- [ ] **Step 6: Commit** `feat(api): OpenAPI schemas for the Backups page and nav counts`.

### Task 4: Hub time, the Backups model and data hooks

**Files:**
- Create: `ui/apps/hub/lib/time/hub-time.ts` (test `ui/apps/hub/test/hub-time.test.ts`).
- Create in `ui/apps/hub/lib/backups/`: `model.ts`, `queries.ts` (tests `ui/apps/hub/test/backups-model.test.ts`, `backups-queries.test.ts`).
- Create: `ui/apps/hub/lib/nav/queries.ts` (`useNavCounts`).

**Interfaces:**
- **`hub-time.ts`:**
  - `useHubTime(): { zone: string; dateTime(iso): string; hhmm(iso): string; ago(iso, now?): string }`. It reads `useSession().time_zone`.
  - It formats with `Intl.DateTimeFormat('en-GB', {day:'numeric', month:'short', year:'numeric', hour:'2-digit', minute:'2-digit', hourCycle:'h23', timeZone: zone})`, giving `22 Dec 2026, 02:30`.
  - `ago` is the old `ago()` verbatim.
  - It also exports the pure functions `formatHubDateTime(iso, zone)` and `agoWords(iso, nowMs)`, which Plan 5 reuses.
- **`model.ts`:**
  - `REASONS`: the old list. `REASON_WORDS`: as in Global Constraints.
  - `fmtSize(n)` and `fmtDur(s)`: the old helpers verbatim.
  - `IN_CORE`: `{offsite: {word:'offsite', variant:'success'}, local: {word:'local', variant:'info'}, not_yet: {word:'not yet', variant:'warn'}, unknown: {word:'unknown', variant:'secondary'}}`.
  - `schedText(s)`: "daily at 03:00", "weekly on Sunday at 04:00", "off".
  - `type Filters = {instance: string; reasons: Set<string>; deleted: boolean}`.
  - `filtered(list, f)`: the old rule.
  - `totals(rows) → {archives, bytes, instances}`, and `totalLine(t)`: "14 archives · 38.2 GiB · 6 instances", using the singulars "archive" and "instance".
  - `headerStatus(t, core, now, short)`. Desktop: "14 archives · 38.2 GiB · 6 instances · core: local 9 hours ago, offsite 2 days ago". Phone: the same without "· 6 instances". A core it can't read reads "core: can't be read".
  - `instanceOptions(list, current)`: sorted ids, each with "(deleted)" when no entry of it exists; an unknown `current` is listed first (notes §2.3).
  - `filterSummary(f)`: "Reason: before restore · Deleted instances only".
  - `lastSize(list, id)`: the newest archive's size, or undefined.
  - `expectWords(bytes)`: under 1 GiB "expect under a minute", under 10 GiB "expect a minute or two", otherwise "expect several minutes".
  - `PAGE_SIZE = 8`.
- **`queries.ts`:**
  - `useCoreBackup()` (`['backups','core']`), `useBackupSchedules()` (`['backups','schedules']`) and `useBackups()` (`['backups','list']`). Each is its own query, so one failing never blanks another.
  - `useBackupDoctorFindings()` reads `['doctor']` once, with no polling, and returns the unmuted `backup_stale` and `server_no_recent_backup` findings. An error gives `[]`: the Doctor page says why.
  - `invalidateBackups(qc)` invalidates the three, plus `['nav-counts']`.
- **`lib/nav/queries.ts`:** `useNavCounts()` reads key `['nav-counts']` once per page load, with no interval.

- [ ] **Step 1: Write the failing tests.**
  - `hub-time.test.ts`, `formats in the Hub's zone, not the browser's` (Review Focus 1): with `process.env.TZ='Pacific/Auckland'` set in the file's setup, `formatHubDateTime('2026-12-22T01:30:00Z','Europe/Rome')` is `"22 Dec 2026, 02:30"`.
  - `hub-time.test.ts`, `ago words`: 9 h → "9 hours ago"; −15 h → "in 15 hours"; 1 s → "just now"; 3 days → "3 days ago".
  - `backups-model.test.ts`, `filtered by instance, reasons and deleted` (TestBackupsFilters, case for case).
  - `backups-model.test.ts`, `reason words and schedText`.
  - `backups-model.test.ts`, `header status desktop and phone`: the mockup's two lines.
  - `backups-model.test.ts`, `unknown instance filter is listed first`.
  - `backups-model.test.ts`, `expectWords thresholds`: 2.4 GiB → "expect a minute or two".
  - `backups-queries.test.ts`, `each section fails on its own`: core answers 500, and schedules and the list still resolve.
  - `backups-queries.test.ts`, `nav counts read once`: no refetch within 30 s under fake timers.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/hub-time.test.ts apps/hub/test/backups-model.test.ts apps/hub/test/backups-queries.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Hub time formatting, Backups model and data hooks, nav counts`.

### Task 5: The Backups nav count

**Files:**
- Create: `ui/apps/hub/lib/backups/badges.ts` (test `ui/apps/hub/test/backups-badges.test.ts`).
- Modify: `ui/apps/hub/app/hub-shell.tsx`, `ui/apps/hub/test/layout.test.tsx`, `ui/packages/ui/src/shell/app-shell.tsx` (the `warn` tone), `ui/packages/tokens/contrast.test.ts`.

**Interfaces:**
- `backupsNavBadges(n?: NavCounts): NavBadge[] | undefined`. It returns undefined when `n?.backups` is null. Otherwise it returns `[{key:'backups', tone:'warn', count, label}]`, where:
  - `count = (core_stale || core_overdue ? 1 : 0) + skipped_schedules`;
  - the label joins its parts with "; ": "the core backup is stale" / "the core backup is overdue" / "<n> scheduled run(s) skipped".
- `NavBadge.tone` gains `'warn'` (`bg-warn text-warn-fg`, with its contrast checked in `contrast.test.ts`). This is a small change to Plan 2's `app-shell.tsx`.
- The Backups nav item gets `id: 'backups-tab'` and `badges: () => backupsNavBadges(useNavCounts().data)`.

- [ ] **Step 1: Write the failing tests.**
  - `backups-badges.test.ts`, `counts and label`: the fixture gives count 2 and the label "the core backup is stale; 1 scheduled run skipped". All false and 0 gives count 0, which renders nothing.
  - `layout.test.tsx`, `nav: #backups-tab [data-badge=backups] is amber with its label`.
  - `contrast.test.ts`, `warn badge text reaches 4.5:1 in both themes`.
- [ ] **Step 2:** Run `cd ui && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `cd ui && npm test`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): amber Backups count in the sidebar from /api/nav-counts`.

### Task 6: The page, the core backup card and the schedules card

**Files:**
- Create in `ui/apps/hub/components/backups/`: `backups-page.tsx`, `core-card.tsx`, `schedules-card.tsx`, `section-error.tsx`, each with a `*.test.tsx`.
- Modify: `ui/apps/hub/app/backups/page.tsx` (it renders `<BackupsPage />` in `<div id="backups-root">`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<BackupsPage>`:**
  - It reads `?instance=` and `?section=core` (Plan 1's legacy table maps `#backups/core` to it). With `section=core`, the core card is scrolled into view once, after it loads.
  - The header has the title "Backups", `headerStatus` as its status line, and the primary action *Back up an instance…* (Task 8). Below it sits the drawn intro sentence.
  - The layout: at `lg` and up, the core card and the schedules card sit side by side; below `lg` they stack. The archives (Task 7) come below both.
- **`<SectionError error onRetry>`:** "Can't be read: <message>. The other sections still load." and *Try again*, which refetches only that query. It is `role="alert"`.
- **`<CoreCard>`** (`#backups-core`, `data-bk-core`):
  - It has the title "Core backup" and the sub-line "What ./portcullis backup records on this server.".
  - It is a `<dl>` with rows "Last local backup", "Last offsite (restic)", "Offsite" (`data-bk-dest`) and "Next core backup" (`data-bk-next`). Each run row shows its date, an age badge (`data-bk-age`: `warn` when `run.stale`, otherwise `success`, with the word "<ago>"), then "18.4 GiB, took 6 min".
  - The states:

    | State | What shows |
    |---|---|
    | Kubernetes | "not recorded on Kubernetes" for local; no Next row |
    | never | "never recorded" |
    | offsite off | a `warn` badge "not configured", then "the backups stay on this server" |
    | not reported | "not reported by this core" |
    | no timer | "no backup timer is scheduled" plus `<Mono>./portcullis backup schedule --systemd</Mono>` |
    | overdue | a `warn` badge "overdue", then "was due <date> (<ago>); core last reported <ago>" (from `core.overdue`, never a client clock check) |
    | `error` | `data-bk-core-error`, `role="alert"`: "Core backup records can't be read: <error>" |
    | `source: none` | `data-bk-core-none`: "The Hub can't see core backups here: core's backup records aren't where the Hub reads them." |

  - A `backup_stale` finding gives the line "Doctor · <title> · Open in the Doctor →", linking to `/doctor/?fp=<fp>`.
  - `<details>` "What the Hub can't see" holds the old `coreNote` text (`data-bk-core-note`), with its list depending on `config_reported`, as today.
- **`<SchedulesCard>`** (`data-bk-scheds`):
  - It has the title "Scheduled instance backups" and the drawn sentence.
  - It lists one row per server (`data-bk-sched="<server>"`): the name ("This server" for `primary`), a `warn` badge with the state when it isn't `ready`, then "<schedText> · next <date> (<ago>) · <n> instances", with ", skipped while the server isn't ready" when `skipped`, and *Change…* linking to `/settings/?section=servers`.
  - `data-bk-sched-findings` holds "Doctor · <n> server(s) has/have no recent scheduled backup. · Open the Doctor →" (`/doctor/`), built from the `server_no_recent_backup` findings.

- [ ] **Step 1: Write the failing tests.**
  - `backups-page.test.tsx`, `renders in #backups-root with three sections` (TestBackupsTabWired).
  - `backups-page.test.tsx`, `section=core scrolls to the core card`.
  - `backups-page.test.tsx`, `a failing section shows its error and Try again refetches only it`.
  - `core-card.test.tsx`, `core card states` (TestBackupsCoreCard, case for case, plus the table above). Also: the overdue badge comes from the server's flag, and a fixture with `overdue:false` and a past `next_run` shows no badge.
  - `core-card.test.tsx`, `stale run badge is warn with its words`.
  - `core-card.test.tsx`, `doctor backup_stale line links to the finding`.
  - `core-card.test.tsx`, `what the Hub can't see folds into details`.
  - `schedules-card.test.tsx`, `rows, skipped words and Change links` (the schedule half of TestBackupsRowsAndSchedules).
  - `schedules-card.test.tsx`, `doctor findings line`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/backups`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, core and schedules lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Backups page with the core backup and schedules cards`.

### Task 7: Instance archives: filters, the list, restore and delete

**Files:**
- Create in `ui/apps/hub/components/backups/`: `archives-section.tsx`, `archive-filters.tsx`, `archives-table.tsx`, each with a test.
- Modify (3e's panels, small): `components/backups-tab/delete-backup-panel.tsx` gains the deleted-instance line.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- **`<ArchivesSection>`** (`data-bk-archives`):
  - It has the title "Instance archives" and the drawn sentence, then `<ArchiveFilters>` (shown when the list isn't empty), then `data-bk-list`.
- **`<ArchiveFilters>`** (`data-bk-filters`):
  - an instance `<select data-bk-f-instance>` from `instanceOptions`, with "every instance" first;
  - the checkbox "Deleted instances only" (`data-bk-f-deleted`);
  - the chips (`data-bk-f-reasons`), each a toggle button `data-bk-f-reason="<key>"` with `aria-pressed` and its word.
  - A chosen `?instance=` shows as a removable chip, "Instance: <id> ×", and updates the URL with `history.replaceState`.
- **`<ArchivesTable>`** (`data-bk-table`):
  - `data-bk-total` holds `totalLine` of the filtered rows.
  - A `DataTable` with the columns Created, Instance, Reason, Size and In core backup, plus actions:
    - **Created:** the date, with the archive's file name under it in `<Mono>`;
    - **Instance:** the `<Mono>` id (`data-bk-instance`). A deleted instance gets a `warn` badge "deleted". While `useInstanceOps()[id]` runs a backup, restore or delete, it adds the badge "Backing up…" / "Restoring…" / "Deleting…" (`data-bk-op`) and *Show progress* (`data-op-show="<id>"`), which opens the sheet;
    - **In core backup:** `<Badge>` with `data-bk-incore="<word>"`.
  - The actions:
    - *Restore here…* (`data-bk-restore="<archive>"`), only when `instance_exists`;
    - *Restore as new…* (`data-bk-restore-as="<archive>"`, `data-bk-template`);
    - Delete, an icon button with `aria-label="Delete backup <archive>"` (`data-bk-delete`, `data-bk-instance`, `data-bk-exists="1"|""`).
  - Each row is `data-bk-row="<archive>"`. Under it, a panel row `data-bk-panel="<archive>"` mounts 3e's `<RestorePanel>`, `<RestoreAsPanel>` or `<DeleteBackupPanel>` with the row's `BackupEntry`. One panel is open at a time, and a panel's success calls `invalidateBackups`.
  - `<DeleteBackupPanel>` with `!instance_exists` adds the danger line "<instance> was deleted: this may be the only copy of its data.".
  - The first `PAGE_SIZE` rows show, then "Showing 8 of 14" and *Show all* (phone: *Show all 14*). A panel's row is always kept visible.
  - The footer reads "In core backup: the archive was in a core backup at least once (offsite = restic). Core and restic retention may have pruned it since." The phone reads "In core backup: in a core backup at least once (offsite = restic); retention may have pruned it since."
  - Below `md`, each archive is a card, as drawn: the id and size, "<date> · <reason> · <in-core badge>", the mono file name, and full-width buttons, with *As new…* for *Restore as new…*.
- **Empty states:**
  - `data-bk-empty`: "No instance backups yet" / "Back up an app here, on its Backups tab, or turn on scheduled backups." / *Back up an instance…* and *Turn on scheduled backups* (`/settings/?section=servers`);
  - no match: "No archive matches the filters", then `filterSummary`, then *Clear the filters*.

- [ ] **Step 1: Write the failing tests.**
  - `archives-table.test.tsx`, `rows carry their hooks, words and in-core badges` (the row half of TestBackupsRowsAndSchedules): reasons in words; `data-bk-incore="not yet"`; a deleted instance has no Restore here.
  - `archives-table.test.tsx`, `op chip with Show progress opens the sheet`.
  - `archives-table.test.tsx`, `one panel at a time; delete of a deleted instance's archive says it may be the only copy`.
  - `archives-table.test.tsx`, `a restore success invalidates the lists and nav counts`.
  - `archives-table.test.tsx`, `shows 8, then Show all; an open panel's row stays visible`.
  - `archives-table.test.tsx`, `phone: cards with full-width buttons` (`matchMedia` at 390 px).
  - `archive-filters.test.tsx`, `chips toggle aria-pressed and send API keys`.
  - `archive-filters.test.tsx`, `instance filter from the URL, with an unknown id listed`.
  - `archive-filters.test.tsx`, `deleted only`.
  - `archives-section.test.tsx`, `empty list and no-match states`.
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/backups apps/hub/components/backups-tab`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the filter, row, panel and list lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): instance archives with filters, in-core badges, restore and delete panels`.

### Task 8: Back up an instance, the op sheet's volume lines and restore warnings

**Files:**
- Create: `ui/apps/hub/components/backups/backup-now-dialog.tsx` and its test.
- Modify: `ui/apps/hub/components/op/op-steps.tsx` (the `volumes` lines) and `op-result.tsx` (3d: `warning_details`), with their tests. Also `archives-section.tsx` (the result note and the highlight) and `ui/parity-ticks.json`.

**Interfaces:**
- **`useBackupNow(): { open(): void }`.**
  - It opens a `confirm()`, with `hooks: {dialog: 'data-bk-now-row'}`, titled "Back up an instance". The body has:
    - the picker `<select data-bk-now-pick>` of `useInstances()` ids, labelled with `instName`, sorted by id;
    - the sentence "A running instance is stopped while its volumes are copied (databases at rest), then started again. <name> was about <size> last time: expect <expectWords>.", or "<name> has no archive yet." when `lastSize` is undefined. It updates as the pick changes.
  - The approve button reads "Back up <id>" (`data-bk-tab-now`, teal). Its `onApprove` POSTs `/api/instances/{id}/backups`. A refusal shows in the dialog. On a 202 it opens the sheet with `op_id`.
  - Below `md` the dialog is a bottom sheet, as drawn.
  - When the op ends:
    - **ok:** `data-bk-tab-result` reads "Backup <archive> written (<size>).", the lists are invalidated, and the new row gets `data-bk-new`. It is ringed for 2.5 s and scrolled to once.
    - **The new row is filtered out** (Review Focus 2): the note adds "It's hidden by the filters." and *Clear the filters*.
    - **failed or stopped** (Review Focus 3): "No backup was written: <error | the op's stopped words>". Nothing is highlighted, and the lists are invalidated.
- **`<OpSteps>`** renders `step.volumes` like Plan 2's image lines: the volume in `<Mono>` (truncated with a `title`), then "1.4 of 2.2 GiB", or "done · 180 MiB", or "<n> copied" when the total is 0, with a bar when the total is known.
- **`<OpResult>`** lists `warning_details` in place of `warnings` when present. A `path_shared` or `folder_ref_dropped` warning with a `setting` links "Setting <setting>" to `/apps/instance/?id=<instance>&tab=settings&opt=<setting>`.

- [ ] **Step 1: Write the failing tests.**
  - `backup-now-dialog.test.tsx`, `picker, last size and expect words; Cancel focused`.
  - `backup-now-dialog.test.tsx`, `approve posts and opens the sheet with the op id`.
  - `backup-now-dialog.test.tsx`, `a refusal stays in the dialog`.
  - `backup-now-dialog.test.tsx`, `done: written note and the new row ringed`.
  - `backup-now-dialog.test.tsx`, `done but filtered out: hidden note and Clear the filters` (Review Focus 2).
  - `backup-now-dialog.test.tsx`, `stopped or failed: no backup written, nothing ringed` (Review Focus 3).
  - `op-steps.test.tsx`, `volume lines with of / done / copied`.
  - `op-result.test.tsx`, `coded warnings link the setting`.
  - The dialog passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/backups/backup-now-dialog.test.tsx apps/hub/components/op`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the back-up lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Back up an instance dialog, per-volume progress and coded restore warnings`.

### Task 9: Playwright suite for Backups, and the parity check

**Files:**
- Create: `ui/e2e/backups.spec.ts`, `ui/e2e/backups-fixtures.ts`.
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/hub/`: `_api_backups.json`, `_api_backups_core.json`, `_api_backups_schedules.json` and `_api_nav-counts.json`, with the mockup's data (14 archives and 6 instances). Extend `_api_doctor.json` with the `backup_stale` and `server_no_recent_backup` findings, and set `time_zone: "Europe/Rome"` in the session fixture.
- Modify: `ui/parity-ticks.json`.

**Interfaces:** `routeBackups(page, scenario: 'idle' | 'backing-up' | 'core-states' | 'schedules-502' | 'empty' | 'impersonating')` follows Plan 2's `routeX` pattern. Each test loops over the two themes.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `backups page`: `/backups/` loads; `#backups-tab [data-badge=backups]` is there; both cards and 8 rows show; axe passes; no horizontal scroll; no console or CSP errors.
  - `old hashes land`: `#backups` → `/backups/`, `#backups?instance=grafana` → `/backups/?instance=grafana` with the chip, and `#backups/core` → `/backups/?section=core`, scrolled to `#backups-core`.
  - `back up flow`: *Back up an instance…* → pick → *Back up nextcloud-family* → the sheet shows volume lines; Stop → *Keep going* is focused; the op ends → the written note, and the new row is ringed.
  - `restore here and delete`: *Restore here…* opens the panel under its row; Delete on gitea's archive shows the only-copy line; the typed name enables *Delete this backup*.
  - `one section failing`: the schedules 502 shows *Try again*, and the core card and list are there.
  - `long ids on the phone` (Review Focus 4): a 63-character id and its archive name give `scrollWidth <= clientWidth` at 390 px.
  - `impersonating` (Review Focus 5): every write is disabled with the reason, and the filters still filter.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test backups.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with `| Backups (Plan 4) | 46 / 46 |`. Then run `grep -c '^- \[ \] Backups (Plan 4)' docs/superpowers/ui-parity.md`. Expected: `0`.
- [ ] **Step 6: Commit** `test(ui): Backups Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (all 46 "Backups (Plan 4)" lines)

Keys are `Backups (Plan 4) | <item>`. Paths are under `ui/apps/hub/components/backups/` unless they say otherwise. "e2e" means `ui/e2e/backups.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestBackupsInCore` | 1 | `internal/hub/corebackup_test.go::TestBackupInCore` |
| test `TestBackupsFilters` | 4 | `ui/apps/hub/test/backups-model.test.ts::filtered by instance, reasons and deleted` |
| test `TestBackupsCoreCard` | 6 | `core-card.test.tsx::core card states` |
| test `TestBackupsRowsAndSchedules` | 6, 7 | `archives-table.test.tsx::rows carry their hooks, words and in-core badges` |
| test `TestBackupsTabWired`; ids `#tab-backups`, `#backups-root`; hook `data-bk` | 6 | `backups-page.test.tsx::renders in #backups-root with three sections` |
| hooks `data-bk-age`, `data-bk-core`, `data-bk-dest`, `data-bk-next`, `data-bk-core-error`, `data-bk-core-none`; id `#backups-core` | 6 | `core-card.test.tsx::core card states` |
| hook `data-bk-core-note` | 6 | `core-card.test.tsx::what the Hub can't see folds into details` |
| hooks `data-bk-scheds`, `data-bk-sched` | 6 | `schedules-card.test.tsx::rows, skipped words and Change links` |
| hook `data-bk-sched-findings` | 6 | `schedules-card.test.tsx::doctor findings line` |
| hooks `data-bk-filters`, `data-bk-f-instance` | 7 | `archive-filters.test.tsx::instance filter from the URL, with an unknown id listed` |
| hook `data-bk-f-deleted` | 7 | `archive-filters.test.tsx::deleted only` |
| hooks `data-bk-f-reason`, `data-bk-f-reasons` | 7 | `archive-filters.test.tsx::chips toggle aria-pressed and send API keys` |
| hooks `data-bk-row`, `data-bk-incore`, `data-bk-instance`, `data-bk-restore`, `data-bk-restore-as`, `data-bk-template`, `data-bk-exists`, `data-bk-table`, `data-bk-total` | 7 | `archives-table.test.tsx::rows carry their hooks, words and in-core badges` |
| hooks `data-bk-op`, `data-op-show` | 7 | `archives-table.test.tsx::op chip with Show progress opens the sheet` |
| hooks `data-bk-delete`, `data-bk-panel` | 7 | `archives-table.test.tsx::one panel at a time; delete of a deleted instance's archive says it may be the only copy` |
| hooks `data-bk-empty`, `data-bk-archives`, `data-bk-list` | 7 | `archives-section.test.tsx::empty list and no-match states` |
| hooks `data-bk-now-row`, `data-bk-now-pick` | 8 | `backup-now-dialog.test.tsx::picker, last size and expect words; Cancel focused` |
| hook `data-bk-tab-now` | 8 | `backup-now-dialog.test.tsx::approve posts and opens the sheet with the op id` |
| hook `data-bk-tab-result` | 8 | `backup-now-dialog.test.tsx::done: written note and the new row ringed` |
| routes `/^backups(?:\?instance=…)?$/`, `/^backups\/core$/` | 9 | e2e `old hashes land` |

## Done when

- Tasks 1–9 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with "Backups (Plan 4)" at 46 / 46.
- `TestOpenAPISchemaTodoCount` logs 4 fewer `todo` operations.
- With `HUB_DEV=1 HUB_UI=next`, `/backups/` works end to end on the fixture Hub, in three engines, two viewports and both themes.
