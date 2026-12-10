# App updates — design

Status: approved decisions from the user (2026-12-09), the rest decided while building (marked **(B)**). This supersedes the never-built draft `2026-11-02-app-updates-design.md`: templates pin `tag@sha256` themselves, every revision on templates `main` is CI-tested, database majors have their own guided flow (`2026-12-08-database-major-upgrades-design.md`, contract §13.19), and the Hub already keeps per-instance template snapshots for that flow ("kept versions").

Sources: Hub main 6d30eeb (#51), templates main b22a5f4, docs main 48b1300; `internal/hub/sources.go`, `dbkept.go`, `dbupgrade_op.go`, `backup.go`, `restore.go`, `startprogress.go`, `mail_hold.go`; the memory notes on apps and instances, operation progress, delete and backups, database upgrades and the 2026-12-08 requests.

## Intent

The admin decides, per instance, when a template's new image pins reach a running app. Until then the instance keeps running exactly what it ran: its **recorded** template revision and pins. A sync of the template source never silently changes what an instance uses, and a restart re-uses the recorded pins. Every update is backed up first, health-checked after, and rolled back on failure.

## Today

- The Hub's template sources are git checkouts. A sync (Hub start, SIGHUP from `./portcullis upgrade`, `POST /api/sources/sync`) runs `git pull --ff-only` and re-discovers templates (contract §11.8).
- An instance's view is built from the catalog's template, so **the next `composeUp`** (a restart, an enable, a settings restart, a doctor fix, the AI switch) runs the new compose with its new `tag@sha256` pins. There is no choice, schedule, notice, backup or rollback.
- Exceptions already exist:
  - a version that leaves an enabled instance without a valid template resets the source (`git reset --keep`);
  - the database flow (§13.19): `no_path` resets the source, `keep` (and `pending` off the primary) keeps the instance on a **kept version** — `git archive <previous commit> -- <template>` unpacked into `<data>/kept/<instance>/`, recorded in `state.yaml` `kept_templates`, the view built from it until the database upgrade moves it to the catalog's version;
  - the wired mail provider is held when its template tree changes (§19.9), until an admin re-confirms on its Mail tab.

## Decisions

### Given by the user

1. **Per-instance update mode** (admins, audited): `manual`; `auto_minor` (automatic patch and minor, **the default**); `auto_all` (automatic including majors). A major is an image major or a template major. Database majors always go through the database-upgrade flow and never run automatically.
2. **Maintenance window** for automatic updates: default 03:00–05:00 server time, set in Hub Settings.
3. **"Update available"** per instance: what changes (service, from → to tag and digest, patch/minor/major), from template syncs and on demand.
4. **Held update:** an instance keeps running its recorded revision and pins until it is updated. **Security updates** (patch/minor flagged by the template) held for more than N days get a doctor warning. The database "pending" pin follows the engine catalogue's current patch of its major (another agent's work; untouched here).
5. **Every update:** backup (never skippable, the AI never skips it) → pull → recreate → health check. On failure: restore, restart on the previous pins, record the failure, and stop automatic updates for that instance until an admin looks. Progress and Stop through the operation panel; MCP tools under the existing confirmation rules.
6. **Fleet view:** an Updates list across instances and a bulk "update all minors" for admins.
7. **Kubernetes, Podman and workers** use the same flow.
8. **Migration:** existing instances record their current pins at the first start after this ships. No other back-compat code.

### Made while building (B)

1. **The hold reuses kept versions.** A held update *is* a kept version with `kind: update` (the database flow's entries get `kind: database`). The snapshot, its loading, the view built from it, its removal on delete and the database op's move to the catalog are one mechanism. Every place that reads `kept_templates` keeps working: the database view's target is the catalog's version for every kept instance, so a database upgrade of an update-held instance also applies its app update (one flow, nothing duplicated).
2. **The record.** `state.yaml` `revisions.<instance>` = `{template, source, commit, tree, images: {service: ref}, recorded_at}`: the commit of the source the instance's files come from, the git tree id of `<template>/` at that commit, and every service's image as its compose names it. Recorded for every instance that has none — at the Hub's start (before the start-up sync's pull), at every sync before the pull, and at the end of every update. That is the migration (decision 8): the test server's instances record what they run at the first start of the new Hub. Path sources (no git URL: tests, local development) record no commit and are never held.
3. **A sync holds instead of moving.** After the existing sync logic (pull, Discover, the reverts and the database rules, unchanged), for each instance whose source moved and whose record is on that source: when the tree id of `<template>/` at the new HEAD equals the recorded one, only `commit` moves (nothing the instance uses changed); otherwise the instance is kept on its recorded commit (`kind: update`). A held instance whose catalog tree comes back to its own tree (a revert) is released. A template the new version removes leaves its held instances working from their snapshots (disabled ones too; enabled ones still reset the source, as today). The sync result lists `held_for` per source.
4. **Classification** per service image `repo:tag@digest` (the shared vectors `updates_vectors.json`, used by the Hub's unit tests and the templates' validator):
   - same ref: no change; same repository and tag, another digest: **patch**;
   - tags parsed as `[v]N[.N[.N…]][-variant]`: the first number differs → **major** (for `0.x`, the second); the second → **minor**; a later one → **patch**; the variant's letters differ (alpine → bookworm) → **major**; only the variant's numbers (alpine3.23 → alpine3.24) → **minor**;
   - another repository, an unparsable tag that changes, a service added or removed → **major**;
   - a template change without image changes → **minor** (the files changed);
   - the template's own major (`updates.major`, below) raised → **major**;
   - a declared database whose major changes is a **database** change: it never counts as the app's major. The target's database verdict decides (§13.19): `current` / `pending` with a pin the Hub can render (Docker or Podman on the primary, a recorded image) → the update may run, the database becomes pending; `keep`, `pending` without a pin, `no_path`, `newer` → the update is refused "the database must be upgraded first: run the database upgrade, it applies this update too" (never automatic).
   The update's kind is the highest of its changes.
5. **Template metadata** (manifest, contract §13.21), optional:

   ```yaml
   updates:
     major: 2                 # the template's own major (default 1): raise it for a breaking template change
     security:                # updates that fix advisories
       - service: vikunja
         fixed_in: "2.8.1"    # a tag version: an update that moves the service from below it to it or later fixes them
         advisories: [GHSA-xxxx-xxxx-xxxx, CVE-2026-12345]
   ```

   Entries survive later Dependabot bumps (they name a version, not a digest). **Dependabot metadata:** the squash commit's `updated-dependencies` trailer carries `update-type` but no advisory, and the templates' auto-merge admits only Dependabot's own single commit, so no bot can add the entry into a Dependabot PR. The author adds it (to the PR before merging, or after). A workflow that opens the follow-up PR from `dependabot/fetch-metadata`'s `ghsa-id` is parked.
6. **What runs automatically:** an enabled instance in mode `auto_minor` with a patch/minor update, or `auto_all` with any, not paused by a failure, not the wired mail provider, not busy, not on a server that is offline; one at a time (each a full op with its backup), during the window only (an update starts before the window's end; it may finish after). An instance is tried once per window and day (a busy one again on the next tick). Disabled instances are never updated automatically.
7. **The window** is `HH:MM`–`HH:MM` of the Hub's local time zone (TZ, as scheduled backups), may cross midnight, start ≠ end. Hub Settings → Updates also holds the security delay **N = 7 days** (1–90).
8. **The op `update`** (contract §11.7): `preflight` → `pull` (the target's images, the app still up) → `backup` (cold, the app stops and stays down; reason `update`, never pruned by the op, deletable by admins) → `switch` (the hold dropped, the record set to the target; the stored settings the target no longer declares are pruned as after a sync — the backup holds them) → `start` → `healthy` → `verify` → `finalize` (the Stop gate closes: 409 "finishing"; the old snapshot removed, audit). A disabled instance skips start/healthy/verify.
   - **Health is strict for an update:** every service the project renders ready (its healthcheck healthy, or running without one; a one-shot exited 0) within the update bound (default 10 min; a failed job fails at once), then every hook with the new trigger `when: [updated]` exits 0. A start's ordinary healthy step only warns; an update's fails.
   - **The sign-in check:** a browser sign-in can't run in the Hub, and the Hub has no network path to every app on every runtime. Every revision on templates `main` passed the template's `tests.signin` in CI, so the Hub's part is the health above and the `updated` hooks (a template can declare an HTTP check there). An in-network HTTP probe of `tests.signin.path` is parked.
   - **Failure or Stop after the backup:** compose down, the kept version and record put back, the backup restored into the instance (the same-instance restore internals: volumes, files, settings) and the app started on its old pins if it ran; the record `rolled_back`; `update_failed.<instance>` = `{at, error, archive, target}` pauses automatic updates until an admin resumes them (`POST …/update/resume`, audited) or updates it by hand successfully. A rollback that fails leaves the failure record naming the backup to restore by hand. A Hub crash mid-way is finished or rolled back at the next start from the marker `<data>/updates/<id>.json` (like database upgrades).
   - **Stop:** before the backup nothing to undo; during the backup the backup's own undo (the app started again); from the switch on the rollback above; at finalize 409.
9. **The fleet batch** is one op under the key `_updates` (op `update_batch`), with one step per instance; each instance's update is its own op record, Stop-able on its own. A Stop of the batch ends it after the instance that runs. The automatic window run is the same batch with no actor ("updates").
10. **Kept-mail exception:** the wired mail provider is not held by this feature: §19.9's template hold already refuses every up after a change until its re-confirm on the Mail tab, so nothing changes silently. It is listed as "updates through its Mail tab" and the op refuses it (409). Folding the re-confirm into the update op is parked.
11. **Shared support files.** Support files stay per template (`<core>/templates/<template>/`, contract §11): each up publishes its own revision's files, as kept versions already do. Two instances of one template on different revisions see the files of the one that started last. The Updates list flags such templates ("instances on different revisions share support files: update them together"). Per-revision support directories are parked.
12. **Classes and confirmations.** HTTP routes are admin-only, without a fresh sign-in (like restart and backup: an update always backs up first and rolls back). MCP: `list_updates`, `preview_update` (R); `update_instance` — W for a patch/minor update, D for a major (the browser confirmation types the instance id); `update_all_minors`, `resume_auto_updates` (W); `set_update_mode` — W, D for `auto_all`; `set_update_window` (W). No tool or route has a field that skips the backup.
13. **Placed instances** (workers) and Kubernetes run the same op through `rtOf`; the pull step pre-pulls on the instance's runtime; a placed instance's images keep the digest rule. A worker that is offline refuses the update (409) and the window skips it.
14. **Restore of an older archive** doesn't move the instance's record (the restore keeps today's rules); its next update compares against the record.

## Contract changes (docs first)

- **§11.8 sync:** "Held updates": the record, the hold rule, `held_for`, the release on a revert.
- **§11.12 App updates (new):** state (`revisions`, `update_modes`, `update_failed`, `updates` settings), classification, what runs automatically, the window, the security delay, the API, the audits.
- **§11.7:** op `update` (steps, Stop table, audit `instance.update` / `instance.update_mode` / `instance.update_resume` / `settings.updates`), op `update_batch` under `_updates`.
- **§11.5:** backup reason `update`.
- **§13.8:** hook trigger `updated` (like `db_upgraded`: not exclusive, it may be combined with `start`).
- **§13.21 (new):** the manifest `updates:` block and its validator texts.
- **§14:** doctor kinds `update_failed` (problem) and `update_security_held` (warning).
- **§15.10:** the MCP tools and their classes.
- **operations/hub.md:** "App updates" for admins.

## API

| Route | Body | Answer |
|---|---|---|
| `GET /api/updates` | — | `{window: {start, end}, security_days, last_sync, instances: [UpdateView]}` |
| `GET /api/instances/{id}/update` | — | `UpdateView` + `{plan_hash, refusals, steps, dropped_settings}` |
| `POST /api/instances/{id}/update` | `{"plan_hash": "…"}` | `202` op `update`; `409` plan changed / refusals |
| `PUT /api/instances/{id}/update-mode` | `{"mode": "manual"\|"auto_minor"\|"auto_all"}` | the view |
| `POST /api/instances/{id}/update/resume` | `{}` | the view |
| `POST /api/updates/apply` | `{"kind": "minor"}` | `202` op `update_batch` under `_updates` |
| `GET/PUT /api/settings/updates` | `{"window_start": "03:00", "window_end": "05:00", "security_days": 7}` | the settings |

`UpdateView` = `{instance, template, mode, status (current | available | database | mail | failed), kind (patch | minor | major), automatic (would the window run it), security: {advisories, since, overdue}, failed: {at, error, archive}, current: {commit, recorded_at, images}, target: {commit, images}, changes: [{service, change (patch | minor | major | added | removed | database), from, to}], template_major: {from, to}, shared_files_mixed}`.

## Testing

- **Unit (Hub):** the classifier and version comparisons (shared vectors), the security matcher, the window (crossing midnight, DST), the record at start and before a pull, the hold (tree equal, tree changed, revert releases, removed template), the eligibility rules, the op's steps, Stop at each step, rollback, the failure pause, recovery from the marker, the batch, the MCP classes (W/D per call), the audits, the routes' strict bodies; mutations checked (each guard's removal fails a test).
- **Real (build tag `docker`, CI's `TestDocker` step):** a git-backed source; an instance on an old pin (alpine 3.23); a template bump to 3.24 (minor): held, a restart keeps 3.23; the window run (clock inside the window) updates it with a backup; a manual major (template `updates.major` 2): the window skips it, the admin's update runs; a forced failure (a revision whose `updated` hook fails) rolled back from the backup with the data and the old pins, automatic updates paused; and a restart that keeps the recorded pins after all of it.
- **Templates:** the validator's `updates:` rules and vectors.

## Parked

- A workflow that writes `updates.security` from Dependabot security PRs (fetch-metadata `ghsa-id`).
- An in-network HTTP probe of `tests.signin.path` in the update's verify step.
- Per-revision support-file directories.
- The mail provider through the update op (its re-confirm inside the op).
- A restore that also moves the record to the archive's revision.
- Registry checks for new digests of a tag (the old draft's "immediate" channel): not needed while templates pin digests.
