# Database major upgrades, plan 1: app Postgres — Implementation Plan

> **For agentic workers:** implement task by task, test first (each test named below fails before its code exists, and a mutation of the guarded line makes it fail again). Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** an administrator upgrades an app instance's PostgreSQL server to a new major from the Hub (or the AI does, with a typed human confirmation), as one guided operation: preflight, a verified backup that can't be skipped, the upgrade with PostgreSQL's own pg_upgrade in our helper image, start, verification and automatic rollback. Template updates that move a Postgres major no longer break instances: the instance keeps working on its old server (pinned) or on its previous template version until it is upgraded. The pg16 and pg17 templates move to 18.

**Spec:** `docs/superpowers/specs/2026-12-08-database-major-upgrades-design.md` (this repo), its "Rulings (2026-12-08)" first.

**Repos and merge order:** Hub `pg-upgrade` helper (PR A: the image must be published before anything pins it) → docs (contract, guides) → Hub (PR B: wait for its main build, `edge`) → templates (PR C: the block, validator, guard, tests; PR D: the 16/17 → 18 bumps) → core (nothing in plan 1, see P1-R8). Squash merges; main CI green before the next.

## Rulings made while planning (P1-R*)

- **P1-R1 — where the helper is built.** In the Hub repo (`images/pg-upgrade/`, workflow `pg-upgrade.yml`), not core's `images.yml`: the Hub owns the engine catalogue that pins it, and the merge order (Hub before core) would otherwise need a core release before the Hub could pin. Plan 4's core path runs the same image. Signed keyless like every first-party image, scanned by grype (pinned by digest; fails on a critical vulnerability that has a fix; the high-and-above list in the run summary). `aquasecurity/trivy-action` is not used: its tags were rewritten in the March 2026 supply-chain incident.
- **P1-R2 — one image per pair, two majors each** (ruling 2): `ghcr.io/porelli/portcullis-pg-upgrade:<old>-to-<new>` (and `…-<sha12>`); plan 1 ships `16-to-18` and `17-to-18`. The target is always 18 or later: the target layout is the official images' 18+ layout (`<major>/docker` under `/var/lib/postgresql`), so a pair to 17 is never offered (a template moves to 18). Same Alpine on both stages (the data's musl and ICU); `test.sh` checks it.
- **P1-R3 — runtimes.** The op runs on Docker and rootless Podman on the primary. On Kubernetes and for placed (worker) instances the detection and the kept version work (a pending upgrade there keeps the previous template version instead of a pin: the image allowlist and the translation see only template files), and the op refuses with 409 "database upgrades run on Docker and Podman servers for now (Kubernetes and workers: plan 4)" — fail closed, nothing changed.
- **P1-R4 — the engine logic lives in the helper's script** (`portcullis-pg-upgrade`: layout journal, initdb matching, `--check`, `--link`/`--clone`, statistics, collations, `pg_amcheck`, reverse, finalize, trial). The Hub orchestrates (backup, verify, stop, job, start, verify, rollback). That is the "one implementation" of ruling 6: core (plan 4) runs the same image through the Hub's `hub dbupgrade` code.
- **P1-R5 — pending vs kept** (ruling 9): old major ∈ the new template's `runs_with` → **pending**: the Hub override pins the service (and its `clients:`) to the recorded old image and, when the layout changed, its old mount target (`volumes: !override`). Old major ∉ `runs_with` → at the source sync the instance **keeps its previous template version**: a snapshot of the template's directory at the previous commit (`git archive`) under `<data>/kept/<instance>/<template>/`, recorded in `state.yaml` `kept_templates`; its view is built from that snapshot until the upgrade's finalize drops it. **Held** (every up refused, 409) only when there is nothing to keep: data newer than the template, no recorded old image, an old archive restored. No path at all (old ∉ `upgrade_from`, or no helper pair) → the source sync keeps the previous commit for the whole source (the existing "no valid template" revert, with the database message).
- **P1-R6 — method `dump` is not in plan 1.** immich (extension image) declares no block yet; its upgrade (dump through its own images) comes with the plan that bumps it. The validator accepts only `method: pg_upgrade` (the default) for now.
- **P1-R7 — the data check** (ruling 7): `pg_amcheck --heapallindexed` on every database before and after, inside the job. `skip_data_check: true` is accepted only when the database volumes measure ≥ 20 GiB (`usage_storage`'s figure; unknown = not skippable), is recorded as a warning on the op and in the audit (`data_check=skipped`), and is never offered to the AI.
- **P1-R8 — core in plan 1:** nothing. Core's `./portcullis upgrade` already pulls the Hub `edge` and sends SIGHUP; the core database is plan 4.
- **P1-R9 — the typed confirmation** (ruling 3): the browser's dialog and the AI's confirmation page both ask for the plan line, exactly: `upgrade <instance-id> <service> postgres <from> to <to>` (several services: one line, `<service> postgres <a> to <b>` parts joined by `, `; `dbupgrade.TypedRe`, which the MCP confirmation accepts as a typed check). Plus the Hub's fresh sign-in (contract §15.6 for the AI; `†` for the route).
- **P1-R10 — the backup scope** (ruling 4): `backup: "instance"` (default) or `"database"`; `"database"` is accepted only when every upgraded service declares `database_only_backup: true`. A database-only archive (`MANIFEST.json` `scope: "database"`) restores only its volumes: a manual restore of it keeps the instance's other volumes as they are (never emptied), with a warning.
- **P1-R11 — the Postgres "(verify)" facts, checked 2026-12-08** against the PostgreSQL 18 `pg_upgrade` page: old clusters back to 9.2; statistics carried over in 18 (`vacuumdb --all --analyze-in-stages --missing-stats-only`, then `vacuumdb --all --analyze-only`); before 18 `--analyze-in-stages`; link mode's old cluster is unusable once the new one has started, and before that `global/pg_control.old` renamed back makes it usable; `--clone` leaves the old cluster untouched; `--check` changes nothing; logs in `pg_upgrade_output.d` of the new data directory; extension updates produce a script (`update_extensions.sql`). PG 18's initdb enables data checksums by default (the helper passes `--no-data-checksums` for old data without them). `reg*` columns other than regclass/regrole/regtype block the upgrade (the refusal test uses `regproc`).

## Global constraints

- No secret on argv, in logs or in CI output; the helper needs none (a temporary trust-only `pg_hba.conf` on a private socket, no network).
- Fail closed: anything unknown refuses with nothing changed; a failure after the stop rolls back; the backup is never skipped and never deleted by the op.
- Contract sections (docs, first): §13.19 "Databases and major upgrades" (new), §11.5 (reason `db_upgrade`, `scope`), §11.6 (database-only restore), §11.7 (op `db_upgrade`, steps, Stop table, routes, audit), §6 (the upgrade job's shape), §14.5 (doctor kinds), §15.10 (tools).

## Task A — the helper image (Hub repo, PR A)

- [x] `images/pg-upgrade/Dockerfile`: stages `pg16`, `pg17`, `pg18` (official `postgres:<v>-alpine3.24`, by digest); targets `from16-to18`, `from17-to18` (the new image + the old `/usr/local/{bin,lib,share}` at `/opt/pg/<old>`).
- [x] `images/pg-upgrade/portcullis-pg-upgrade` (POSIX sh): `upgrade | reverse | finalize | trial | status | version`, the journal `.portcullis-upgrade/state`, exit codes 0/2/3/4/5, `PCU ` lines.
- [x] `images/pg-upgrade/test.sh <image> <from> <to>` — real upgrades under the job's isolation: plain (checksums off), checksums + ICU locale, a `--check` blocker refused with nothing changed, crashes at `moved` / `initdb` / `linking` / `linked` reversed with the same content and the old image starting, the commit point (`started`) refusing the reverse, the trial restore, root and a wrong target refused.
- [x] `.github/workflows/pg-upgrade.yml`: per pair build → test.sh → grype → (main) push amd64+arm64, sign, print the pin. `.github/dependabot.yml`: `/images/pg-upgrade` (no majors).

## Task D — docs (portcullis-docs, first)

- [x] `integration-contracts.md`: §13.19 (block, validator rules, data versions, probes, pending / kept / held, the sync rules, the job, the helper's interface and exit codes, the hook trigger `db_upgraded`), §11.5/§11.6/§11.7, §6, §14.5, §15.10 as above.
- [x] `docs/operations/database-upgrades.md` (admin guide) and nav; `docs/guides/manifest-reference.md` "Declaring databases" (author guide: the block, accepting a Dependabot major, the 18 layout, checksums, extension images).

## Task H1 — the manifest block (Hub `internal/templates`)

- [ ] `databases.go`: `Database{Service, Engine, Major, Volume, DataPath, RunsWith, UpgradeFrom, Method, Clients, DatabaseOnlyBackup, Verify[]{Hook}}` (strict decode), `ValidateDatabases(t, compose)`; the `db_upgraded` hook trigger.
- [ ] Tests: `TestDatabasesVectors` (the shared `testdata/dbupgrade_vectors.json`, a byte copy of the templates' `tests/dbupgrade_vectors.json`: `TestDBUpgradeVectorsCopy`), `TestDatabasesUnlistedServer`, `TestDatabasesImageMajor`, `TestDatabasesLayout`, `TestDatabasesClientsLockstep`, `TestDatabasesVerifyHook`.

## Task H2 — the engine catalogue and planner (Hub `internal/dbupgrade`, pure)

- [ ] `catalog.json` (embedded): the helper pins per pair; `Helper(engine, from, to)`; `ParseMajor(engine, imageRef)`; `Plan(decl, dataMajor)` → `{Hops, Status}`; `PlanHash`; `TypedLine`; the job spec (argv, env, user, mounts, tmpfs); `ParseOutput` (the `PCU ` lines); `ExitMeaning`; `ParsePGVersion`.
- [ ] Tests: `TestPGUpgradePins` (every pin `ghcr.io/porelli/portcullis-pg-upgrade:<a>-to-<b>@sha256:…`, pairs = the vectors' pairs), `TestPlanVectors`, `TestPlanHashStable`, `TestJobSpecIsolation` (no network, caps none, read-only root, tmpfs, non-root user, only the volume), `TestParseOutput`, `TestParsePGVersion`.

## Task H3 — runtime (Hub `internal/runtime`, `internal/docker`)

- [ ] `VolumeRead(ctx, instance, volume, paths, max)` (a never-started helper, archive GET per path: content, uid, gid) and `RunJob(ctx, JobSpec, onLine)` (a started one-shot: the volume read-write, the given uid:gid, no network, caps none, no-new-privileges, read-only root, tmpfs, pids/memory limits, streamed output lines, killed on ctx). Kubernetes and agent backends: `ErrUnsupported`.
- [ ] Tests: `TestRunJobSpecChecks`, fake runtime support; docker-tagged `TestDockerDBUpgrade*` (Task H9).

## Task H4 — data versions, pin, kept versions, held (Hub)

- [ ] `state.Instance.DataVersions[svc] = {engine, major, image, data_path, source, at}`; `state.KeptTemplates[id] = {template, source, commit, since}`.
- [ ] `dbversions.go`: the probe before every up (`PG_VERSION`, flat or versioned), record after a successful up, `dbStatusLocked`; the override pin (`image:` and `volumes: !override`) in `renderOverrideIn`; the held gate in `prepareUpCtx`; the sync step (snapshot, kept, no-path revert) in `syncSources`; the kept view in `rebuildLocked`.
- [ ] Tests: `TestDBPinRendered`, `TestDBPinClients`, `TestDBPinMountOverride`, `TestDBHeldRefusesUp`, `TestDBNewerDataHeld`, `TestDBSyncKeepsPreviousVersion`, `TestDBSyncNoPathRevertsSource`, `TestDBSyncPendingKeepsSource`, `TestDBRecordAfterUp`, `TestDBProbeCorrectsRecord`, `TestDBInactiveProfileSkipped`.

## Task H5 — the op `db_upgrade` (Hub)

- [ ] `dbupgrade.go`: `DBUpgradePreview`, `StartDBUpgrade(id, req, actor)` with steps `preflight` → `pull` → `backup` → `verify-backup` → `upgrade:<svc>:<a>-<b>` → `start` → `healthy` → `verify` → `finalize`; the backup (reason `db_upgrade`, scope, never pruned, kept stopped); verify (sha256 of every member, every inner tar walked, trial start of the old major on a scratch volume); the job; start without the pin; engine check (version, databases) and `db_upgraded` hooks; finalize (CloseStop, `finalize` job, records, kept dropped, audit). Stop and failure: reverse (journal) before the commit point, the database volumes restored from the archive after it, the old records and kept version back, started again; a failed rollback holds the instance (`db_upgrade_failed`). Marker `<data>/dbupgrade/<id>.json` and `RecoverDBUpgrades` at start.
- [ ] Tests: `TestDBUpgradeSteps`, `TestDBUpgradeBackupNotSkippable` (unknown body field 400; no parameter anywhere), `TestDBUpgradePlanHashMismatch409`, `TestDBUpgradeRefusedJobStartsOld`, `TestDBUpgradeCommittedFailureRestores`, `TestDBUpgradeStopDuringJob`, `TestDBUpgradeStopAfterFinalize409`, `TestDBUpgradeRollbackFailureHolds`, `TestDBUpgradeRecoverAfterCrash`, `TestDBUpgradeDatabaseScope`, `TestDBUpgradeSkipDataCheckSize`, `TestDBUpgradeAudit`, `TestRestoreDatabaseScopeKeepsOtherVolumes`.

## Task H6 — API, UI, doctor, MCP

- [ ] `GET/POST /api/instances/{id}/db-upgrade` (admins, `†` fresh sign-in, strict body `{plan_hash, typed, backup, skip_data_check, code, code_verifier, nonce}`), instance view `databases[]`; UI "Database" card and dialog (typed line, backup choice, data-check skip only when offered); doctor `db_upgrade_pending` (warn), `db_upgrade_kept` (warn), `db_upgrade_held` / `db_upgrade_failed` (error); MCP `preview_database_upgrade` (R) and `upgrade_database` (D, args `{instance, plan_hash, backup?}`, typed check = the plan line, no data-check skip, no backup skip).
- [ ] Tests: `TestDBUpgradeRoutesAdminOnly`, `TestDBUpgradeRouteNeedsFresh`, `TestDBUpgradeTypedMismatch`, `TestMCPUpgradeDatabaseIsD`, `TestMCPUpgradeDatabaseNoSkip`, `TestMCPParity` (existing, extended), `TestDoctorDBKinds`, `TestWebDatabaseCard` (UI smoke).

## Task H9 — engine e2e in CI (Hub build.yml, docker-tagged)

- [ ] `TestDockerDBUpgrade`: a real instance-shaped compose project on the runner's Docker (postgres 16 flat, seeded), the Hub's op through its functions with the pinned helper: `result=ok`, data digest equal, 18 layout; `TestDockerDBUpgradeRollback`: a forced failure after the commit point (a verify that fails) → the database volume restored from the archive, data digest equal, the old image runs.

## Task T — templates (PR C, then PR D)

- [ ] Schema `databases` def; `validate.py` `check_databases` = the Hub's rules; `tests/dbupgrade_vectors.json`; `tests/test_validate.py` cases.
- [ ] `databases:` on every Postgres template (firefly-iii, gitea, litellm, matrix, wiki: 16; firefox-sync, firefox-sync-fxa, mattermost, mealie, nextcloud, oxicloud, vikunja: 17; paperless: 18) with their `clients:`.
- [ ] `tests/db_major_guard.py` + lint job: a PR changing a declared database image's major must bump `major` and list the old one in `upgrade_from` (or warn: a template that refuses old data), and its upgrade test must run.
- [ ] `tests/dbupgrade.sh <template>` in test-apps: the base commit's database service seeded by the app at base, the pinned helper as the Hub runs it, then the head app's own test on the upgraded data.
- [ ] Dependabot: the `postgres` major ignore removed (ruling 10); the "never bump database majors" notes updated.
- [ ] PR D: pg16 → 18 (firefly-iii, gitea, litellm, matrix, wiki) and pg17 → 18 (firefox-sync, firefox-sync-fxa, mattermost, mealie, nextcloud, oxicloud, vikunja), 18 layout, `runs_with` honest (`[<old>, 18]` when the app's image is unchanged).

## Done in plan 1 / parked

- Shipped: everything above, tests as named (the real-Docker e2e is `TestDockerDBUpgrade` / `TestDockerDBUpgradeRollback`, the per-template test runs on PR D's bumps).
- Parked (follow-ups): method `dump` (immich); upgrades on Kubernetes and workers (plan 4); the weekly drift run of every declared path; an automatic pin refresh after a helper rebuild (today the pin is updated by hand from pg-upgrade.yml's summary; the old digest stays pullable); an Apps-list badge for pending upgrades (the doctor and the instance page show them); a downtime estimate in the preview.

## Test server (after the merges)

`git pull --ff-only`, `./portcullis upgrade` (ACME_STAGING=true kept); then each pg instance shows pending; upgrade vikunja (17 → 18) and matrix (16 → 18) from the Hub; check the apps.
