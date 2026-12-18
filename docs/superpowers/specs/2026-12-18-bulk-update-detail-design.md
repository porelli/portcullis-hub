# Bulk update detail — design

Status: draft for the user's review (2026-12-18). Design only; nothing is built.

Sources: Hub main eecb5ba5, docs main ca972ef.
- `web/updates.js`: `fleetHtml`, `batchSteps`, `batchCell`, `nowCell`, `renderFleet` (its 3 s poll), `databasesHtml`.
- `web/index.html`: the operation progress panel (`renderOpPanel`, `oppStepHtml`, `oppErrorHtml`, `oppPhase`, `oppTitle`, `OP_WORDS`, `openOpPanel`, `opRecordURL`).
- `internal/hub/updates_auto.go` (`startUpdateBatch`, `batchStepKey`) and `updates.go` (`UpdateNow`, `updateNow`).
- `internal/hub/dbupgrade_batch.go`, `async.go` (`startOp`, `runOpSync`), `progress.go` (`Step`) and `ops.go` (`OpRecord`, `keepHistoryLocked`).
- Contract §11.7 ("The op record", "Op history", the `update_batch` row) and §11.12.

## Intent

A single update, install, backup or restore opens the progress panel. That panel shows every step with its state, duration, percent and detail lines, then the error with compose's output, or the result and warnings. A batch ("Update all minors", "Update all (majors too)", "Upgrade all databases") shows far less. While an app updates, its row has a spinner with "step n of total" and a tooltip (`nowCell`). After that the row keeps only one detail string: "updated (minor)" or "failed: <why>" (`batchCell`). When an app fails inside a batch, the admin can't see which step failed or read the output without opening that app's page. This design lets each app's row in the batch open the **same** step view, live while the update runs and kept afterwards, and adds a batch summary.

## Goals and non-goals

Goals:
- every app in the current or last batch can be expanded inline into the progress panel's body: steps, notes, error with Output, result and warnings;
- the view updates while the app runs and stays readable after the batch;
- a summary of the batch: who or what started it, when, how long it took, and the counts;
- the same treatment for the database batch (`db_upgrade_batch`).

Non-goals:
- a history of past batches. The `_updates` key keeps only its current record; `keepHistoryLocked` keeps history only for instance ids;
- a new streaming channel (SSE, websocket) or faster polling;
- changes to how a batch runs, stops or skips apps.

## What the admin sees

**The summary** replaces the one-line `data-upd-batch` text above the table.
- While running: "Update all minors — started by <actor> at 14:02 · running 6 min · 3 of 9 apps done (2 updated, 1 failed)". **Stop after the current app** stays where it is.
- After the batch: "Last batch: Update all minors — started by the maintenance window at 03:00, ended 03:41 (41 min). 6 updated · 1 failed · 1 skipped · 1 not started (stopped by <actor> at 03:30)."
- Each count is a link that expands the matching rows and scrolls to the first one.
- When the batch took backups (the children's `result.archive`), a line says "N backups taken" and links to that app's Backups tab, or to `#backups` once that tab exists.

**Each row** that has a batch step, or a running update, gets a disclosure button, **Details**, with `aria-expanded` and `aria-controls`. It sits next to today's status text (spinner and step, "queued", "updated (minor)", "failed: …"), which stays.

Expanding a row opens a second `<tr>` under it (the pattern of `data-bk-panel` in `loadBackups`). That row shows:
- **Queued**: "Waiting for its turn (n apps before it)."
- **Checking** (the batch's own step is running and the child op hasn't started): "Checking that <id> can be updated…".
- **Running**: the progress panel's body for the child update op: steps with icons and text states, percent bar, detail lines, and the notes "past the point of no return" and "finishing — it can't be stopped any more". It also has a link-button, **Open progress panel**, which calls `openOpPanel(id)` and gives the existing per-app Stop with its confirm step. The inline view has no Stop button of its own.
- **Ended**: the same body for the ended record. A failure shows the error, the hint, "rolled back" and Output in `<details>`. A success shows the result (Archive) and any warnings. A stop shows "stopped by X; the previous version is back".
- **Skipped / not started**: the detail sentence alone. No child op exists.
- **Record no longer kept** (404, because the app has run 20 ops since): the panel's existing "gone" note.

Up-to-date apps are hidden behind **Show them**. When an app in the last batch ends up current, it is listed in `upd-batch-rest` under the table, as today, and gets the same **Details**.

What stays expanded is a per-page `Set` of instance ids. It survives the 3 s re-render, the way `bypassOpen` does on Apps. By default nothing opens on its own (see Q1).

## Data sources (existing code)

- **The batch record.** `LastOp("_updates")`, served as `batch` in `GET /api/updates`. Its parts:
  - `steps`, one per app (`instance:<id>` or `database:<id>`), with `state`, `started_at`, `ended_at` and `detail`;
  - `result` `{updated, failed, skipped}` as comma lists;
  - `warnings`, `actor`, `at`, `stopped_by` and `stopped_at`.
  
  No actor means the window started it (§11.12 "The maintenance window").
- **A running child.** `UpdateView.updating` (`UpdateNow`) already carries `op_id` and the full `steps`, so a running row needs **no extra request**.
- **An ended child.** `GET /api/instances/{id}/op?op_id=<op_id>` answers the kept record (op history, last 20 per instance).
- **The missing piece.** The batch record doesn't say which op id each app's update had. `startUpdateBatch` calls `runOpSync`, which throws away the `AsyncOp` that `startOp` returns. `dbupgrade_batch.go` does the same. Once an update ends, its op id is gone from everything `GET /api/updates` returns.

## API and record change

Following §11.7 "The op record":
- **`Step` gains `op_id`** (`json:"op_id,omitempty"`, 16 lowercase hex). It is set only on a batch's per-app step, and only once that app's own operation has been accepted (`update` or `db_upgrade`). It is absent for an app skipped before its op started, an app another op held (busy), and "not started".
- **Implementation:**
  - `runOpSync` gains an `accepted func(opID string)` callback, called after `startOp` returns;
  - `Progress` gains `Link(key, opID)`, which writes it under the progress lock;
  - both batches call it.
  
  The record format is otherwise unchanged. Old records without the field show as today, with no inline detail ("details aren't kept for this batch").
- **No new routes.** `GET /api/updates` carries the field inside `batch.steps`. The child's record comes from the existing `GET /api/instances/{id}/op?op_id=`.
- **Contract.** §11.7's `update_batch` and `db_upgrade_batch` rows gain "each per-app step carries `op_id` once that app's op is accepted". The MCP's `get_op` / `wait_for_op` on `_updates` show it with no change.

## UI implementation notes

- **One step renderer.** Lift the body that `renderOpPanel` builds into `oppBodyHtml(rec, app, opts)` (notes, forward and undo step lists, the undo-failed note, `oppErrorHtml`, result and warnings). The dialog and the inline row both call it. Expose it, with `oppTitle` and `oppPhase`, as `window.PortcullisOpView`. `updates.js` is a separate script and already uses `window.*` helpers.
- **Words.** Add `update`, `db_upgrade`, `update_batch` and `db_upgrade_batch` to `OP_WORDS`; today they fall back to "Running update on".
- **Polling stays as it is.** `renderFleet` polls every 3 s while a batch or update runs and the tab is visible.
  - A running expanded row renders from `updating.steps` in that same response.
  - An ended expanded row fetches its record **once** and caches it by `op_id`; an ended record doesn't change.
  - It fetches again when a row is collapsed and reopened, which picks up a Stop resumed later.
  - Nothing polls once the batch ends.
- **No lost state on re-render.** Re-render an expanded panel only when its signature changes (the record's JSON), as `opp.sig.body` does, so an open Output `<details>`, the scroll position and focus survive the 3 s re-render.
- **Live region.** One polite announcement when a row's phase changes (running → ok or failed), not on every poll.

## Security and privacy

- **Who.** `GET /api/updates` and the op route are admin-only (`adminOnly`), no-store, Hub listener only. Delegates get 403, as today.
- **Nothing new is exposed.** The inline view shows exactly what the progress panel already shows for the same record. Records are redacted when written: `RedactErr`, and compose output with secrets redacted. An `op_id` isn't a secret; it is already in every 202 body.
- **Fail closed.** A failed fetch shows "can't be read right now: <why>", never "ok". A 404 shows "record no longer kept". Everything rendered goes through `escapeHtml`, and percents are clamped (`oppPct`), as in the panel.

## Tests

- **`internal/hub`** (`updates_auto_test.go`, `dbupgrade_batch_test.go`):
  - an updated app's step and a failed app's step carry the child op's `op_id`;
  - a preview refusal, a busy skip and "not started" carry none;
  - `GET …/op?op_id=` returns the child record after the batch ends;
  - `loadOps` keeps `op_id` across a restart;
  - an old record without it still loads.
- **`internal/httpapi`:** the shape of `GET /api/updates` includes `steps[].op_id`. The contract row and the code agree (the same assertion style as the existing `update_batch` tests).
- **UI smoke** (`check.js`, with fixtures for a running batch, an ended batch and a 404 record), in Chromium **and** WebKit:
  - **Details** expands a running row from `updating.steps` with no extra request;
  - the row stays expanded across two polls, and an open Output `<details>` stays open;
  - an ended failed row shows the failing step, the error and Output;
  - a 404 shows the "no longer kept" note;
  - a step detail containing markup stays text;
  - the summary counts match the fixture;
  - **Open progress panel** opens the dialog on that app.
- **`web/web_test.go`:** `OP_WORDS` has the four new ops, and `updates.js` uses `PortcullisOpView`, not a copy of the step markup.

## Open questions (each with a recommendation)

1. **Open rows on their own?** *Recommend:* auto-expand the app being updated while the batch runs, and the failed apps when it ends. An admin's own collapse or expand always wins for the rest of the page's life.
2. **Stop inside the inline view?** *Recommend* no. **Open progress panel** gives the existing Stop with its confirm step, so there is one Stop implementation. "Stop after the current app" stays the batch-level control.
3. **Keep a history of past batches?** *Recommend* not now. The last batch stays until the next one, and each app's own history keeps 20 ops. Revisit if the admin asks "what did last week's window do?" The Audit tab already has `update_batch` entries.
