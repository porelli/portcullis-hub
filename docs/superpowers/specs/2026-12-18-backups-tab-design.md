# Backups tab — design

Status: accepted (2026-12-18, every recommendation); built on `feat/backups-tab` (Hub, core, docs). See "Rulings" and "As built" at the end.

Sources: Hub main eecb5ba5, core main 75b4127, docs main ca972ef. Hub: `web/index.html` (`renderApps`, `openAllBackups`, `loadBackups`, `restorePanel`, `deleteBackupPanel`, `runRestore`, `runDeleteBackup`, `deletedBackupLine`), `internal/httpapi/instances.go` (`handleBackups`, `handleDeleteBackup`, `handleRestoreInstance`, `handleRestoreAs`), `internal/hub/backup.go` (`ListBackups`, `BackupEntry`), `backup_delete.go` (`DeleteBackup`, `archiveNeededLocked`), `backup_schedule.go`, `doctor_ha.go` (`lastCoreBackup`), `internal/runtime/kube/backupstatus.go` (`LastCoreBackup`), `internal/hub/servers_api.go` (`backup_schedule`). Core: `docker-compose.yml` (the hub service's mounts), `scripts/lib/backup.sh` (`_backup_metrics`, the systemd unit). Contract §11.5, §11.6, §11.7, §14.5.

## Intent

Backups are spread over three places today: each instance's **Backups** tab, an **All backups** button on Apps that opens a modal (`openAllBackups` → `loadBackups(pane, '')` → `GET /api/backups`), and the server schedules under Settings → Servers. Core backups (`./portcullis backup`, restic `--offsite`) are not shown at all. An admin can't answer "is my data safe, and where are the copies?" in one place. A top-level **Backups** tab brings these together. It shows only what the Hub can actually see, and it says plainly what the Hub can't see.

## Goals and non-goals

Goals:
- one list of every instance archive (deleted instances' archives too), with filters;
- the core backup's last local and last offsite success, as far as the Hub can read them;
- the instance backup schedules per server, read-only, linking to where they are edited;
- restore and delete from the list, using the existing flows unchanged.

Non-goals:
- starting a core backup from the Hub. The core backup runs on the host with `secrets/`, which the Hub must never see;
- listing core backup directories or restic snapshots;
- a second editor for the schedules;
- new backup kinds;
- changes to archive format, retention or the delete rules (contract §11.5).

## What the admin sees

**Placement.** The tabs become: Apps · Updates · **Backups** · Doctor · Usage · Access · Settings · Audit. Backups sits next to Updates because every update makes a backup. Deep links: `#backups`, `#backups?instance=<id>` (filtered) and `#backups/core` (scrolls to the core card). The `LINK_RE` in `web/doctor.js` and the deep-link table gain these addresses.

**1. Core backups** (a card at the top):
- *Last local backup*: when, size and duration, or "never recorded".
- *Last offsite backup (restic)*: when, or "never recorded".
- A muted note: "The Hub reads only the times `./portcullis backup` records. It can't see the backups themselves, their schedule (the host's systemd timer), whether offsite is configured, the restic repository or its retention, or a backup that failed." A failed run writes no record, so a stale time is the only sign of a failure. That is said in words: "last success 9 days ago".
- On Kubernetes only the offsite time exists (the `portcullis-backup-status` ConfigMap). The local line says "not recorded on Kubernetes".
- An unreadable or malformed record shows "can't be read: <why>", never "never".

**2. Scheduled instance backups.** One row per server from `GET /api/servers` (`backup_schedule`: off / daily at H / weekly on D at H), the next slot (from `scheduleDue`'s rules), and **Change…** linking to `#settings/servers`. A server that isn't ready says so. The doctor's `server_no_recent_backup` findings are linked when present.

**3. Instance archives.** This is `loadBackups(pane, '')` moved from the modal into the tab, with:
- *Filters*: an instance picker (live and deleted ids), reason chips (`manual`, `scheduled`, `update`, `db_upgrade`, `delete`, `restore`, `move`, `core`) and "deleted instances only". Above the table, a total: archives, size, number of instances.
- *Columns*: the existing ones (created, instance + **deleted** pill, reason, size, archive), plus **In core backup**. That column is worked out in the browser from section 1:
  - "offsite" when the archive is older than the start of the last offsite run (`last_success − duration`);
  - "local" when it is older than the start of the last local run;
  - else "not yet".
  
  The tooltip says that this is "at least once": core and restic retention may have pruned it since.
- *Actions per row*, unchanged:
  - **Restore here** (only when `instance_exists`): `restorePanel`, then `runRestore`, which `POST`s `/api/instances/{id}/restore` through `runInstanceOp`, so the op panel shows progress and Stop;
  - **Restore as new…**: types the new id and calls `POST /api/instances/restore`;
  - **Delete…**: `deleteBackupPanel`, where the archive name is typed and the button stays disabled until it matches, then `DELETE /api/backups/{id}/{name}`. Its refusals are shown as the Hub sends them (the 409s from `archiveNeededLocked`: an unfinished delete or restore, a move, a pending core restore).
- A row whose instance has a backup, restore or delete running shows that op's chip from `opRunning` and **Show progress**.
- **Back up an instance…**: an instance picker and a button that calls `POST /api/instances/{id}/backups` through `runInstanceOp`.

**Empty and error states.**
- No archives: "No instance backups yet. Back up an app here, on its Backups tab, or turn on scheduled backups."
- An error from `GET /api/backups` replaces the table with `errorBox`. The core card loads on its own, so one failure never blanks the other.

**What changes elsewhere.**
- Apps loses its **All backups** button, and `openAllBackups` is removed.
- The instance page keeps its **Backups** tab as it is (that instance's list, **Back up now**, restore and delete). Its **All backups** button becomes a link to `#backups?instance=<id>`.
- `deletedBackupLine`'s text "listed under All backups on Apps" becomes "listed on the Backups tab".
- `web/docs/hub.md` and `backups.md` change in portcullis-docs first; `web/docs/` holds copies.

## Data sources (existing code)

- **Archives.** `Hub.ListBackups("")` reads every manifest under `<data>/backups/`. Its `BackupEntry` has archive, instance, template, `created_at`, reason, size and `instance_exists`.
- **Schedules.** `state.BackupSchedule` per server, from `GET /api/servers` (`servers_api.go`).
- **Core, Docker and Podman.** `./portcullis backup` calls `_backup_metrics local|offsite` (`scripts/lib/backup.sh`). That function writes `monitoring/textfile/backup_local.prom` and `backup_offsite.prom`, and it runs on every successful backup, with or without the monitoring profile (`metrics_textfile_write` creates the directory). The files hold `portcullis_backup_last_success_timestamp_seconds`, `portcullis_backup_duration_seconds` and `portcullis_backup_size_bytes`, labelled `kind`.
  - The Hub already mounts the core checkout read-only at `/project` (`- .:/project:ro`). Core masks only `/project/secrets` and `/project/backups`, both with tmpfs, so `/project/monitoring/textfile/` is readable today and no compose change is needed.
  - The Hub must **not** read `/project/backups`: it is masked on purpose, because it holds copies of `secrets/`.
- **Core, Kubernetes.** `kube.Backend.LastCoreBackup` (the offsite `last_success`), already read through `Hub.lastCoreBackup` for the doctor's `backup_stale`. `Config.BackupDestination` (`HUB_BACKUP_DESTINATION=set`) says whether a destination is configured, presence only. This is the only place the Hub knows that.
- **Running ops.** `GET /api/instances/ops` (`OpSummaries`) and the existing `opRunning` cache.

## API

Following §11.7's table. Hub listener only, admins only, `Cache-Control: no-store`.

| Route | Body | Answer |
|---|---|---|
| `GET /api/backups/core` | — | **NEW.** `{source: "textfile" \| "kubernetes" \| "none", local: {last_success, duration_s, size} \| null, offsite: {last_success, duration_s, size} \| null, destination: true \| false \| null, error: "<why>" \| ""}`. `null` = never recorded. `destination` is known only on Kubernetes (`null` elsewhere). An unreadable file is `error`, never `null`. |

- **Implementation.** A new `internal/hub/corebackup.go`, `Hub.CoreBackupStatus(ctx)`:
  - it reads the two files with `os.OpenInRoot(<HUB_CORE_TEXTFILE_DIR, default <PROJECT_DIR>/monitoring/textfile>)`, each at most 64 KiB, parsed with `prometheus/common/expfmt` (already in `go.mod`), and takes only the three families with `kind` = the file's;
  - on Kubernetes it calls `lastCoreBackup`;
  - nothing is cached, because the files are tiny.
- **MCP.** A read twin, `core_backup_status` (class R).
- `GET /api/backups`, the restore routes and `DELETE /api/backups/{id}/{name}` don't change. The AI still has no tool that deletes a backup.

## Security and privacy

- **Who.** The routes use `adminOnly`, as every backup route does (§11.7, "delegates 403"). Nothing is added to the people listener.
- **Nothing secret.** The textfiles hold Unix times, durations and byte counts. The Hub never learns `BACKUP_REPOSITORY`, `BACKUP_PASSWORD` or S3 credentials: they live in the core `.env`, which isn't mounted, and the Hub gets only `secrets/hub/core.env`. The core card shows no paths beyond "the host's core backups".
- **Fail closed.** These cases never read as "safe":
  - a missing or masked directory is `source: none` and shows "the Hub can't see core backups here";
  - a parse error, an oversized file, or a symlink out of the root (`OpenInRoot`) is `error`;
  - a time in the future, or before 2020, is `error`.
- **The flows are unchanged.** Delete still needs the archive name typed, is audited `instance.backup_delete` and keeps every refusal in `archiveNeededLocked`. Deleting an instance without a backup stays on the instance's Delete tab only (ruling 2026-11-26), and the Backups tab adds no route to it. Restore keeps its pre-restore backup and rollback.
- **Fresh auth.** None of these routes asks for a fresh sign-in today. This design adds none (see Q3).

## Tests

- **`internal/hub` (`corebackup_test.go`):**
  - no directory → `none`;
  - no files → both `null`;
  - valid files → values;
  - malformed, oversized, future time, or a family with the wrong `kind` → `error`;
  - a symlink escaping the root is refused;
  - Kubernetes through the `h.ha.lastBackup` hook: nil, a time, an error.
- **`internal/httpapi`:** `GET /api/backups/core`:
  - 403 for a non-admin and `no-store` on every answer;
  - the JSON shape;
  - the MCP twin is class R and is listed.
- **`web/web_test.go`:**
  - the tab button `data-tab="backups"` exists;
  - Apps has no `data-all-backups`;
  - `LINK_RE` accepts `#backups`.
- **UI smoke** (`internal/httpapi/testdata/uismoke/check.js`, with fixtures `_api_backups.json` and `_api_backups_core.json`), in Chromium **and** WebKit:
  - the tab renders, and the filters narrow the rows;
  - an instance id and a reason with markup stay text;
  - "In core backup" is right on both sides of the boundaries;
  - Delete stays disabled until the archive name is typed;
  - Restore opens the op panel;
  - a core error and a list error each show without blanking the other card.

## Rulings (user, 2026-12-18: "ok with all your recommendations")

1. **Placement**: the tab goes after Updates (Apps · Updates · Backups · Doctor · …).
2. **No shortcut on Apps**: the Apps "All backups" button is removed. The instance page's Backups tab links to the filtered view (`#backups?instance=<id>`).
3. **No fresh sign-in** for restore or delete in this change. The gate stays admins + typed archive name + audit (2026-11-26 ruling).
4. **Core follow-up: yes.** Core publishes whether offsite is configured and the backup timer's next run. The Hub shows "not reported" when an older core doesn't.
5. **No offsite-gap warning** ("archive not offsite after a day"). The "In core backup" column ships alone.

## As built (deviations from the text above)

- **A second route.** `GET /api/backups/schedules` (MCP `backup_schedules`) lists each server's schedule and its next slot. `GET /api/servers` doesn't carry `backup_schedule`, and the next slot has to be computed in the Hub's time zone. Cluster nodes and revoked servers are left out.
- **Core file.** Core writes `monitoring/textfile/backup_config.prom` (from `portcullis backup` and `status --textfile`): `portcullis_backup_config_timestamp_seconds`, `portcullis_backup_offsite_configured`, and `portcullis_backup_timer_next_run_timestamp_seconds` (that sample only when a run is scheduled). `GET /api/backups/core` returns them as `config_reported`, `destination`, `next_run` and `config_at`. If the file is missing, `config_reported` is false and the UI says "not reported". Any read or parse error fails closed: only `source` and `error` are set.
- **"In core backup" is conservative.** The offsite start also covers the start of the local run it uploaded. On Kubernetes no duration is recorded, so a run is taken to have started 2 hours (the unit's timeout) before it ended.
- **Doctor links.** `LINK_RE` / `LinkHashPattern` gain `#backups` and `#backups/core` only, not `?instance=` (the rule is "every hash Route can build"). `backup_stale` now links to `#backups/core`.
- **Pills.** The core card shows **stale** past 26 h, and **overdue** when the next run is in the past. Neither is the rejected offsite-gap warning.
- **Restore.** A successful restore doesn't reload the tab, so the progress panel's **Open** button stays.
- **CI.** The UI smoke also runs the Backups checks in WebKit, so CI installs Playwright's WebKit too.
