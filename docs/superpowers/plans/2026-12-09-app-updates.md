# App updates — plan

Design: `docs/superpowers/specs/2026-12-09-app-updates-design.md`. Test first: each task's tests are written and seen failing before the code; after each task, the guards it adds are mutated (removed or inverted) once to see a test fail.

Merge order: docs → Hub (wait for main's build) → templates. Core is not touched.

## Task 1 — docs (portcullis-docs, branch `appupd-docs`)

- Contract: §11.8 "Held updates"; new §11.12 "App updates"; §11.7 ops `update` / `update_batch` (steps, Stop table, audits) and the routes; §11.5 reason `update`; §13.8 trigger `updated`; new §13.21 `updates:`; §14 kinds `update_failed`, `update_security_held`; §15.10 tools.
- operations/hub.md: "App updates".
- The Hub's copies (`go generate ./web`) follow in Task 9.

## Task 2 — templates package (Hub)

- `internal/templates/updates.go`: `UpdatesSpec{Major int; Security []SecurityFix{Service, FixedIn, Advisories}}`, `Manifest.Updates`, validation (texts in §13.21), `HookUpdated = "updated"` in `HookTriggers` and the "at least one trigger" text.
- `internal/templates/imageref.go`: `ParseImageRef(ref) → {Repo, Tag, Digest}`, `ParseTagVersion(tag) → {Nums, Variant, VariantNums}`, `ClassifyImage(from, to) → Change`, `CompareVersions`, `FixedBy(sec, from, to)`.
- Shared vectors `internal/templates/testdata/updates_vectors.json` (copied byte for byte to templates `tests/updates_vectors.json`; a test compares when `PORTCULLIS_TEMPLATES_DIR` is set).

## Task 3 — state (Hub)

- `state.Revision{Template, Source, Commit, Tree, Images, RecordedAt}`, `AppState.Revisions`, `UpdateModes map[string]string`, `UpdateFailed map[string]UpdateFailure{At, Error, Archive, Target, OpID}`, `Updates UpdateSettings{WindowStart, WindowEnd, SecurityDays}` (defaults `03:00`, `05:00`, 7 when empty), `KeptTemplate.Kind` (`database` | `update`) and `SecuritySince *time.Time`; ensure() maps.

## Task 4 — record and hold (Hub `internal/hub/updates_hold.go`)

- `recordRevisionsLocked()` for every instance view without a record (git sources only): commit = the source HEAD (or the kept commit), tree = `rev-parse <commit>:<tid>`, images = the view's compose. Called in Init after the first Discover, and in `syncSources` before the pull.
- `holdAfterSync(results)`: per moved source, per recorded instance not kept: tree equal → commit moved; different → `keepPrevious(..., kind update)`; a held one whose catalog tree equals its own → released. `SourceSyncResult.HeldFor`. Deleted instances drop their record, mode and failure (delete.go).
- `dbkept.keepPrevious` gets the kind; the DB keeps pass `database`.
- Tests: record at start / before the pull, tree equal / different, revert releases, removed template, path sources never held, DB-kept unaffected, the mail provider excluded.

## Task 5 — the view (Hub `internal/hub/updates.go`)

- `UpdateViewOf(id)`, `Updates()`: status, kind, changes, template major, database verdicts of the target, security (since/overdue), automatic, shared files mixed; the preview with plan hash, refusals, steps, dropped settings.
- Tests: classification wiring, every refusal, security overdue, mixed support files.

## Task 6 — the op (Hub `internal/hub/updates_op.go`)

- `StartUpdate(id, req{PlanHash, ViaAI}, actor)`, `runUpdate` (steps as the design), the strict health check (`updateHealthy`, bound `updateHealthWait`), the `updated` hooks, `rollbackUpdate`, `undoUpdate` (undoerFor), marker + `RecoverUpdates` (Init), `ResumeAutoUpdates`, `SetUpdateMode`, `SetUpdateSettings` (audits).
- Tests (fakes): success records/drops the hold/keeps the backup; failure at start, healthy, verify rolls back (record back, volumes restored, started on old pins, failure recorded, auto paused); Stop at each step; recovery from the marker (finalizing → finish, else roll back); a resume clears; DB refusal; mail refusal; offline worker refusal.

## Task 7 — the window and the batch (Hub `internal/hub/updates_auto.go`)

- `inWindow(settings, now)`, `RunAutoUpdates(ctx, every)` (main.go), `autoUpdatesTick(now)`, `StartUpdateBatch(kind, actor)` under `_updates`.
- Tests: window edges and midnight, once per window/day, busy retried, paused/disabled/mail/major-in-auto_minor skipped, batch Stop.

## Task 8 — routes, MCP, doctor (Hub `internal/httpapi/updates.go`, `internal/doctor/updates.go`)

- Routes of the design (strict bodies, admin only), MCP tools with per-call classes, parity rows, doctor kinds.
- Tests: route bodies, 409s, audit lines, MCP W/D per call and the no-skip shape, doctor findings.

## Task 9 — UI and docs copies (Hub `web/updates.js`)

- Instance page "Updates" card (mode, changes, Update now → op panel, Resume), Apps → Updates list (Check for updates, Update all minors), Settings → Updates (window, delay). `go generate ./web` for the docs copies.
- Tests: the webui smoke tests pattern (rendered markers, no inline handlers, escaping).

## Task 10 — real e2e (Hub, build tag `docker`)

`TestDockerAppUpdates` with a git-backed source (bare repo + clone): old pin → bump (held; restart keeps) → window run (minor, backup) → manual major (window skips) → forced failure (an `updated` hook fails) rolled back, paused → restart keeps the pins.

## Task 11 — templates (portcullis-templates, branch `appupd-templates`)

- `schema/manifest.schema.json`: `updates`, the `updated` trigger; `tests/validate.py`: the rules and texts, the vectors file, unit tests.

## Task 12 — merge and the test server

- PRs squashed in order with main CI green; then `git pull --ff-only` + `./portcullis upgrade` (ACME_STAGING=true kept) on the test server and the records checked (`state.yaml` `revisions` for every instance, `GET /api/updates`).
