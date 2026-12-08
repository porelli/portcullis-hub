# Database major-version upgrades — design

Status: approved (2026-12-08). The user's rulings and the coordinator's decisions on the open questions are in "Rulings (2026-12-08)" below; they win over the text of the sections where they differ. Plans: `docs/superpowers/plans/2026-12-08-dbup-plan1-app-postgres.md` and its successors.

The user asked: "we should support and help databases major version upgrades". Later they added: "elasticsearch should be supported too".

Sources:
- Hub main 3c5f6a1, core main 9f7e0c1, templates main 1dec5e4.
- The memory notes on apps and instances, operation progress, delete and backups, Kubernetes, HA phase 1, and the Dependabot goal.
- CloudNativePG's "PostgreSQL major version upgrades" page. Its 1.28 text was read. The 1.30 page could not be fetched, so the behaviour is re-checked against 1.30.2 in Task C1.
- The READMEs of pgautoupgrade/docker-pgautoupgrade and tianon/docker-postgres-upgrade.

Upstream facts marked **(verify)** come from memory or second-hand pages. The plan re-checks each one against the vendor's documentation before any code relies on it.

## Intent

A template update, or a core update, can move a database server to a new major version. Today that update has to be held back. With this feature, an admin applies it from the Hub (or from the CLI for core) as a guided operation:

- the Hub checks that the upgrade can work;
- it takes a verified backup that the admin can't skip;
- it upgrades the data with the engine's own tool, one supported step at a time;
- it proves that the database and the app work afterwards;
- on any failure, it puts everything back as it was.

Template authors declare which majors their template runs and can upgrade from. CI proves each declared path with a real upgrade. Dependabot majors arrive as PRs that the author either marks as supported or closes.

This is a forward feature: a tool that ships with the product. It is not legacy compat code. It adds no shim for any old install. The test server's instances get their database versions recorded from the data on disk, the same way every new install does (see Detection).

## Rulings (2026-12-08)

**The user's rulings:**

1. **Four plans, shipped one at a time** (this replaces the split of §8):
   - **plan 1: app Postgres** (detection, the manifest block, validator and guard, probes, pending and kept versions, the helper image, the Postgres engine, the op, UI and MCP, the template tests, and the first real upgrades);
   - **plan 2: MariaDB and MySQL**;
   - **plan 3: MongoDB** (Redis/Valkey and Meilisearch, which have no data step, ride with plans 2–3 as they need them);
   - **plan 4: core databases**, Kubernetes/CloudNativePG and HA included (and app databases on Kubernetes and on workers, see P1-R3).
   Elasticsearch upgrades ship with the Nextcloud full-text search feature, which another agent builds now (Hub branch `design-fulltext-search`). The two meet in the docs contract (§13.x `databases:`, method `rebuild`); Elasticsearch is added as an engine when that template lands.
2. **The Postgres tool** is our own small pg_upgrade image: two majors (old and new) plus pg_upgrade, built and published by our CI, pinned by digest and scanned. The community images are not used (Q2).
3. **The AI/MCP may start an upgrade** (Q6), but only with a full typed confirmation (the human types the whole plan line, not just the instance id), and the backup can never be skipped.
4. **Backups** (Q7): the whole instance by default. Big apps (immich, nextcloud and the like) may offer a database-only backup, declared by the template; the admin chooses it per upgrade.

**The coordinator's decisions on the other questions:**

5. **Verified restore point** (Q3): the backup is verified by its checksums and a trial start of the old database on a copy, so it can really be restored.
6. **Core orchestration** (Q4): core reuses the Hub's code — one implementation (the helper image's upgrade script, and the Hub's Go orchestration through a `hub dbupgrade` subcommand). No bash re-implementation.
7. **Data checks** (Q5): `pg_amcheck` (and the engine equivalents) run by default before and after the upgrade. They can be skipped only for very big databases, with a warning.
8. **`./portcullis upgrade` meeting a core major** (Q8) asks for confirmation and runs it inline; `./portcullis db upgrade` exists too.
9. **Held vs pending** (Q9): when the app can't run on the old major, the instance **keeps the previous template version** until its upgrade is done, rather than refusing restarts. "Held" remains only for the cases with no previous version to keep (data newer than the template, an old archive restored).
10. **Dependabot majors** (Q10): each engine's major ignore is removed only when its plan ships.
11. **First real upgrades** (Q11): plan 1 includes them — Postgres 16/17 → 18 in the templates that bundle them. (MySQL 8.4 → 9.7 moves to plan 2.)
12. **"(verify)" facts** are checked against the current docs and versions (for example CloudNativePG 1.30) before code relies on them; each plan records what it checked.

## Goals

- **Detection.** Portcullis knows, for every instance, which engine and major each database service's data is in. It also knows which major the current template wants. An update never starts a database server on data it can't read.
- **Guided flow.** Preflight, mandatory backup, stop, upgrade (stepwise), start, verify, and automatic rollback. The operation has progress, a Stop button, an audit entry, and runs only for admins.
- **Engines.** PostgreSQL, MariaDB, MySQL, MongoDB, Redis and Valkey, Elasticsearch and OpenSearch. Meilisearch counts as a rebuildable index.
- **Core.** Core's Postgres on Docker and Podman, and CloudNativePG on Kubernetes, HA included, through the CLI.
- **Contract.** A manifest block declares each database, and CI checks it. Upgrade tests run per engine and per template in CI.

## Non-goals

- Changing engines, such as MariaDB to Postgres, Redis to Valkey, or SQLite to Postgres. That is a different feature (Nextcloud's `occ db:convert-type`, a new instance).
- Online or zero-downtime upgrades (logical replication, blue/green). The app is down for the operation. Core sign-in is down for the core upgrade.
- Downgrades. A major is never lowered. Going back means restoring the pre-upgrade backup.
- Upgrading the app's own schema. The app migrates its schema when it starts, as today. Only the data format of the database server changes.
- Databases embedded inside an app image, such as GitLab Omnibus's Postgres or Stalwart's RocksDB. The app upgrades those itself, and the template documents it. SQLite has no major-format break to handle.
- Automatic upgrades. The admin always starts one, because every upgrade means downtime.

## Anti-goals: failure even if it works

- **A restart that silently starts a new-major server on old data.** Postgres refuses this, which leaves the app down. MariaDB and MySQL "upgrade" the data in place without a backup, so it can't be downgraded. Mongo refuses if the FCV is too old.
- **An upgrade without a backup that has just been verified.** No API, UI, CLI flag or AI tool may skip it.
- **A rollback that relies on the half-upgraded data.** Rollback uses either untouched original files, when the engine guarantees them, or the backup.
- **Running a third-party tool that wasn't pinned and reviewed** against the data: an unpinned helper image, `latest`, or a script fetched at run time.
- **A core upgrade that holds back credential revocation**, or that leaves sign-in down for longer than it says.
- **A green CI** while a template's declared path was never actually exercised.

## Today (research)

### How app updates land

- **No explicit update operation.** A source sync (at Hub start, on SIGHUP from `./portcullis upgrade`, or through `POST /api/sources/sync`) runs `git pull --ff-only` on the template sources and re-discovers templates.
- **When new images run.** They run on the next `composeUp`: restart, enable, reconcile, a doctor fix, a settings save that needs a restart, or the AI on/off switch. `composeUp` → `prepareUpCtx` → `startUp` pre-pulls `pullRefs` and runs compose up.
- **The sync already holds back some updates:**
  - a source whose new commit leaves an enabled instance without a valid template is reset to its previous commit (`git reset --keep`);
  - the mail provider is held when its template changes (`checkMailHold`).
  - Database majors get the same kind of gate (below).
- **Backups** (`backup.go`, contract §11.5) are cold.
  - The instance is stopped (compose down, volumes kept), and every volume is copied through a helper container that is created but never started (the daemon's archive endpoint).
  - The tar is `MANIFEST.json` (sha256 of every member) plus `config/…` plus `volumes/<key>.tar`.
  - The template commit is recorded.
  - Reasons: manual, delete, restore, move, scheduled, core.
  - `backupCtx(…, keepStopped)` can leave the instance down after the copy.
- **Restore** (`restore.go`): a same-instance restore takes a pre-restore backup first. It has recovery markers (`markRestoring`, `RecoverRestores`) and a rollback (`stagedRollback`).
- **Operations** (contract §11.7): background ops with steps (`Progress`, `Step` states waiting, running, done, failed, stopped, undone), a `Created` list that Stop undoes, and a CloseStop commit gate ("finishing" = 409). `stop_op` uses per-call D when the undo turns something back on.
- **The AI channel.** The AI's `delete_instance` always backs up. `backup_instance` and `restore_instance` exist as MCP admin tools.

So today, a template PR that bumps `postgres:17` to `postgres:18` would break every instance on its next restart. This is why Dependabot ignores the majors.

### Databases bundled by templates (survey of every `compose.yml`, main 1dec5e4)

| Engine | Major | Templates (DB service) | Notes |
|---|---|---|---|
| PostgreSQL | 16 | firefly-iii (`firefly-db`), gitea (`gitea-db`), litellm (`litellm-db`), matrix (`matrix-db`), wiki (`wiki-db`) | flat layout, mounted at `/var/lib/postgresql/data` |
| PostgreSQL + extensions | 16 | immich (`immich-db`, `ghcr.io/immich-app/postgres:16-vectorchord0.4.3-pgvectors0.2.0`) | VectorChord and pgvecto.rs extensions; Dependabot ignores the image entirely |
| PostgreSQL | 17 | firefox-sync (`firefox-sync-db`), firefox-sync-fxa (`firefox-sync-fxa-db`), mattermost, mealie, nextcloud (`nextcloud-postgres`, profile `db-postgres`), oxicloud, vikunja | flat layout |
| PostgreSQL | 18 | paperless (`paperless-db`) | 18+ layout: mounted at `/var/lib/postgresql`, PGDATA `18/docker` |
| MariaDB | 11.8 | nextcloud (`nextcloud-mariadb`, profile `db-mysql`) | manifest: "never bump the database servers' major versions in place" |
| MySQL | 8.4 (LTS) | guacamole (`guacamole-db`) | |
| MySQL | 9.7 (LTS) | firefox-sync-fxa (`fxa-db`) | `fxa-db-users` and `fxa-access-sync` are client jobs on the same image |
| MongoDB | 7.0 | ai-chat (`mongodb`) | Dependabot note: 8.x refuses Linux kernels 6.19 to 7.0.13 |
| Redis | 7.4 | immich (`immich-redis`, no volume) | cache |
| Redis | 8.12 | paperless (`paperless-redis`, volume `paperless-redis-data`: the Celery broker), firefox-sync-fxa (`fxa-redis`, tmpfs, no persistence) | |
| Meilisearch | 1.35 | ai-chat (`meilisearch`) | data format changes per minor; LibreChat re-syncs it from Mongo **(verify)** |
| Elasticsearch / OpenSearch | — | **none** | searched every compose and manifest. Mattermost, Nextcloud full-text search and GitLab advanced search would use it, but none is bundled. |

The same DB images also run as one-shot tools (`vikunja-perms`, `wiki-init`, `oxicloud-init`, `firefox-sync*-init`, `gitea-auth`, `immich-lock-local-users`, `fxa-db-users`, `fxa-access-sync`). They are clients, not servers, and they move in lockstep with their server's image.

### Core

- **Docker and Podman.** `postgres` is `postgres:18.7-alpine3.24`, mounted at `/var/lib/postgresql` (18+ layout). It holds the `keycloak` database only (LLDAP is SQLite on Docker). `./portcullis upgrade` runs `backup_create` (a `pg_dump -Fc` of keycloak, taken online), then `rt_pull`, …, `rt_up`. A Postgres major in the core compose would therefore fail at `rt_up`. Core's Dependabot ignores `*postgres` majors.
- **Kubernetes.** CloudNativePG operator 1.30.2. The Cluster `portcullis-pg` runs `ghcr.io/cloudnative-pg/postgresql:18.7-system-trixie` and holds the `keycloak` and `lldap` databases.
  - In HA it has up to 3 instances, synchronous `any 1`, `dataDurability: preferred`, and HA replication slots bounded by `max_slot_wal_keep_size`.
  - Barman Cloud plugin v0.16.0 is the WAL archiver, with a `serverName` that must match `portcullis-pg-<8 hex>`.
  - The chart refuses an `images.postgres` that isn't `images.json`'s pin.
- **Valkey.** `sessions` (and Sentinel in HA) keep data in memory only, so there is nothing to upgrade.

### What CloudNativePG offers (1.28 page; re-check for 1.30.2 in C1)

- **Three methods:**
  - logical dump and restore through `bootstrap.initdb.import` (a new cluster, with downtime);
  - logical replication (a new cluster, online);
  - **offline in-place `pg_upgrade`**, which runs when `imageName` (or the image catalogue) asks for a higher major.
- **How the in-place upgrade runs:**
  - every pod is stopped, and the old image is recorded in `.status.pgDataImageInfo`;
  - a `<primary>-major-upgrade` Job checks the binaries against the data, makes new directories and runs `pg_upgrade --link`;
  - it swaps the directories on success, and the replica PVCs are destroyed and re-cloned under new names.
- **Rollback:** set the image back. The operator deletes the failed Job and starts the old version, because "no data is modified during the upgrade".
- **Constraints:**
  - the same OS distribution on both sides;
  - extensions are the user's problem;
  - statistics are not carried over (run ANALYZE);
  - PITR doesn't work across majors (take a new base backup);
  - with the Barman Cloud plugin, change `serverName` together with `imageName`;
  - 17.0–17.5 needs `max_slot_wal_keep_size = -1` (not relevant: core is on 18).

## Concepts

- **Database service:** a compose service of a template that the manifest declares in `databases:` (contract below). It has an **engine** (`postgres`, `mariadb`, `mysql`, `mongo`, `redis`, `valkey`, `elasticsearch`, `opensearch` or `meilisearch`), a **data volume** and a **major**.
- **Data version:** the engine and major that a database service's data is in, per instance. It is stored in the instance state (`state.Instance.DataVersions[service] = {engine, major, image, recorded_at, source: probe|op}`). Where the engine writes its version into the data directory, the Hub reads it from there; that file is the source of truth (see probes).
- **Target:** the major the instance's current template declares for the service.
- **Path:** the chain of hops from the data version to the target, such as `16 → 18` or `7.0 → 8.0 → 9.0`. The engine's rules and the template's declarations compute it. The **engine catalogue** pins the images of intermediate majors.
- **Pending upgrade:** data version < target. The instance shows "Database upgrade available". If the template still lists the old major as one its app runs with (`runs_with`), the instance keeps working on the old server image, pinned. If not, it is **held**: every up is refused until the upgrade is done (running containers are not touched).

## 1. Detection

### 1.1 Manifest `databases:` (templates contract, new §13.x)

```yaml
databases:
  - service: vikunja-db          # a compose service; its image's engine must match
    engine: postgres
    major: 18                    # what this template version runs (must match the image tag)
    volume: vikunja-db-data      # the data volume (compose key)
    data_path: /var/lib/postgresql   # the mount target (18+: versioned layout)
    runs_with: [17, 18]          # majors the app version works with (default [major])
    upgrade_from: [16, 17]       # majors this version can upgrade from (CI-tested)
    method: pg_upgrade           # engine default when omitted; see §2
    credentials:                 # only engines that need a login for checks (mongo, es)
      user_env: …                # env variable names, never values
      password_env: …
    clients: [vikunja-perms]     # services on the same image that must move in lockstep
    verify:                      # optional app checks after the upgrade (§3.6)
      - hook: db-check           # a manifest hook with when: [db_upgraded]
```

Validator rules (`tests/validate.py`, with shared vectors `dbupgrade_vectors.json` read by the Hub's unit tests, the way other `*_vectors.json` files are shared today):

- Every service whose image is a known engine image (by repository) and that mounts a named volume at that engine's data path must be listed. Otherwise it must be a client (`clients:` of a listed database) or disposable (`persistence: disposable` with no volume, or a tmpfs).
- `major` equals the major parsed from the image tag (Postgres `18.7-alpine` → 18; MariaDB `11.8.10` → 11.8; MySQL `9.7.4` → 9.7; Mongo `7.0.48` → 7.0; Elasticsearch `9.2.1` → 9). The `major` granularity is the engine's own unit: Postgres N; MariaDB, MySQL and Mongo X.Y release series; Elasticsearch and OpenSearch N; Meilisearch X.Y.
- `upgrade_from` majors are older than `major`, and every hop is allowed by the engine rules (§2.6). `runs_with` contains `major`.
- The 18+ Postgres layout (`data_path: /var/lib/postgresql`) is required for `major ≥ 18`.
- The clients' images equal the server's image.
- `persistence: disposable` services (caches) have no upgrade. The Hub empties them before the first start on the new major.

### 1.2 Template changes in CI (templates repo)

- **A Dependabot major is a PR, not an ignore.** Remove the `postgres`, `mysql`, `mariadb` and `mongo` semver-major ignores (Redis majors too; keep the Meilisearch minor ignore until it is declared `rebuild`). Majors already get `major-update` and wait for a manual merge.
- **New lint `db-major-guard`.** On a PR whose diff changes the major of a declared database image, the job fails unless the same PR:
  - bumps `databases[].major`;
  - lists the old major in `upgrade_from` (or, on purpose, leaves it out: a breaking template that refuses old data, which the validator reports as a warning in the PR summary);
  - passes the template's upgrade test (§6.2).
  
  The job's summary says what to do: "To support this major, set `major: 18`, add 17 to `upgrade_from`, run the upgrade test; otherwise close the PR."
- **How the author marks a major as supported:** the author pushes the manifest change to the Dependabot branch. Dependabot stops rebasing a branch that has foreign commits, which is fine for a hand-merged major. A comment command or label workflow is possible later.
- The same guard applies to a manual PR.

### 1.3 Hub probes (no process runs)

The probe reads one file through the same never-started helper container that backups use (the daemon's archive GET). On Kubernetes it reads it through the existing volume helper Job path.

| Engine | Probe |
|---|---|
| postgres | `PG_VERSION` (flat: the volume root; 18+: `<major>/docker/PG_VERSION`, the highest directory with a `PG_VERSION`) |
| mariadb | `mariadb_upgrade_info` (or `mysql_upgrade_info`): the version that last ran the upgrade **(verify)** |
| mysql | `mysql_upgrade_history` (a JSON list of server versions that started the data dir) **(verify, 8.0.x+)** |
| mongo | no reliable file; recorded state from the op or first healthy start, plus `featureCompatibilityVersion` read with `mongosh` in the running container before an upgrade |
| elasticsearch / opensearch | recorded state; `GET /` and `GET _nodes` in the running container before an upgrade |
| redis / valkey / meilisearch | recorded state only (no hard break, or rebuild) |

When the probe runs:
- before every up of an instance with `databases:`;
- after a source sync, for enabled instances whose template's `major` changed.

A probe that answers wins over the recorded state, and a mismatch with the state is logged and corrected.

If there is no data yet (a fresh volume), the template's `major` is recorded at the first healthy start. That is how the test server's existing instances get their versions: from their data, not from a migration.

### 1.4 What the Hub does with the result

For each database service of an instance, after a sync or before an up:

| Data version vs target | Effect |
|---|---|
| equal | normal |
| older, path exists, old ∈ `runs_with` | **pending**: the Hub override pins the service's `image:` (and its `clients:`) to the recorded image ref (by digest), so ups keep working on the old server; banner "Database upgrade available" |
| older, path exists, old ∉ `runs_with` | **held**: every `composeUp` refuses (409 "upgrade the database first: <svc> PostgreSQL 16 → 18"); running containers are left alone; disable, backup, restore and delete still work; banner in red |
| older, no path | the source sync **keeps the previous template commit** for that source, with the same rule and message shape as "no valid template for enabled …": "version X can't upgrade <id>'s database from 15 (it upgrades from 16, 17) — kept Y" |
| newer (the data is ahead of the template) | held; message "the data is PostgreSQL 19 but the template runs 18; restore a backup or update the template". Never a downgrade. |

The pin is written into the Hub override, which compose-go merges. So it applies the same way to Docker, Podman, workers and the Kubernetes translation. It is in the image-ref allowlist for placed instances, because the ref was already allowed when it first ran.

A pending upgrade never blocks the rest of a source sync, and other instances on the same template are unaffected.

The recorded image is kept pullable:
- Docker and Podman keep the image locally (a backup's undo already keeps images);
- on Kubernetes and workers it is pulled by digest from the registry.

If a pull fails, the instance falls back to held.

## 2. Per-engine methods

All engine work runs in **upgrade jobs**:
- one-shot containers (Kubernetes Jobs) created by the Hub in the instance's project;
- the engine's own images: the template's image for the target, the catalogue's pins for intermediate hops, and the Postgres helper below;
- they run as the database service's uid:gid, with no network (`network_mode: none`, or a deny-all policy on Kubernetes), every capability dropped, `no-new-privileges`, and a read-only root filesystem with tmpfs `/tmp` and `/var/run/postgresql`;
- they mount only the data volume, plus a scratch path in the same volume (never a host path).

This is the same model as template one-shot jobs. The rule "volume I/O never runs a process" stays true for backups and restore. The upgrade is the one place where the engine's own binary runs against the data, and it runs in the engine's own image.

### 2.0 The engine catalogue (Hub repo)

`internal/dbupgrade/engines.compose.yml` is a compose file whose only job is to let Dependabot keep these pins current. It has one service per engine and major: `postgres-16`, `postgres-17`, …, `mongo-7.0`, `mongo-8.0`, `elasticsearch-8.19`, and so on, each pinned by digest. A Go `catalog.go` embeds it, together with the rules table (§2.6) and per-major host requirements (kernel ranges, CPU flags).

- Dependabot moves the patch and minor digests. Majors are ignored on purpose, because each service is one major.
- A test keeps the catalogue's entries and the rules table in step.
- Intermediate hops (Mongo, MariaDB, Elasticsearch) use these images, with the template's service definition and the image swapped. CI proves every template's declared path, so the template's config has to work on every hop.

### 2.1 PostgreSQL

**Default method: `pg_upgrade --link`**, in a Portcullis-built helper image.

- **Why pg_upgrade.** It is PostgreSQL's own tool. It is minutes for any size in link mode, with almost no extra disk. It can skip majors in one hop (16 → 18 directly; pg_upgrade supports old clusters back to 9.2 **(verify for 19)**).
- **The helper: `ghcr.io/porelli/portcullis-pg-upgrade:<new>-alpine<ver>`.**
  - Built in core's `images.yml`, the same way as the other first-party images: signed and scanned.
  - A multi-stage `Dockerfile` copies `/usr/local` (binaries and libraries) of each supported older official `postgres:<old>-alpine<same alpine>` image into `/opt/pg/<old>` on top of the official `postgres:<new>-alpine<same alpine>`, plus the union of their run-time apk packages.
  - Old majors kept: the last 3 (for 19: 16, 17, 18).
  - A build test runs `pg_upgrade --check` across every pair.
  - The same build, on `-trixie`, covers Debian-based images if a template ever needs one.
- **Why not the community images** (evaluated):

  | Candidate | What it is | Verdict |
  |---|---|---|
  | `pgautoupgrade/pgautoupgrade` | Upgrades automatically at container start (`pg_upgrade --link`, reindex by default); alpine and trixie tags; `PGAUTO_ONESHOT`; tested from 9.5–18 to latest; MIT; one GitHub org, ~1.2k stars | The best design to learn from (one-shot mode, the 18→19 lock file, reindex). But as a runtime dependency it means: a single-org image that is not signed; it runs as 999 by default (our alpine data is uid 70, so permission fix-ups would run as root); it auto-upgrades on start, which is the wrong trigger. **Read it; don't run it.** |
  | `tianon/postgres-upgrade` | `OLD-to-NEW` tags (15→16 … 18→19); documents the shared-parent `--link` layout | The author calls it "a proof of concept". **Debian only**, while our data is initdb'd on musl (alpine): moving the libc risks collation-order changes and corrupt text indexes. **Rejected.** |
  | Portcullis helper (above) | Official binaries only, same distro and libc as the data, our pins and signing | **Chosen** (question Q2). |

- **Alternative method: `dump`.** `pg_dumpall` from a job running the old image on the old data, into a scratch file in the volume. Then `initdb` with the new image in the new layout directory, `psql -f` the dump, and swap.
  - This needs ~1× the database size free in the volume, and takes longer.
  - Used when pg_upgrade can't work: extension shared libraries missing from the helper (**immich**: VectorChord and pgvecto.rs are only in immich's image, so immich declares `method: dump`; Immich's own docs recommend a dump to change majors **(verify)**), or a change of distro or libc.
- **Steps of one pg_upgrade hop** (in the job, the old cluster stopped cleanly; the Hub stops the service with its normal stop and checks `pg_controldata` "shut down"):
  1. **Layout.** Flat (`/var/lib/postgresql/data` = the volume root): move the volume's entries into `<vol>/<old>/docker/`. This is a rename in the same filesystem, journalled as `<vol>/.portcullis-upgrade.json` (step, old and new majors, moved names) so a crash can be resumed or reversed. The 18+ layout is already there.
  2. **Matching initdb.** Read `pg_controldata` (encoding, locale or ICU, data checksums on or off, WAL segment size). Run `initdb` for the new cluster at `<vol>/<new>/docker` with the same settings. PG 18's initdb turns checksums on by default, so for old data without checksums it passes `--no-data-checksums`. Templates add `--data-checksums` for new installs, as vikunja does.
  3. **Check.** `pg_upgrade --check` (also reports extensions, reg* types and other blockers). A failure leaves the old cluster untouched, so Stop or rollback is a rename back.
  4. **Upgrade.** `pg_upgrade --link` (`--clone` when the filesystem supports reflinks: then the old cluster stays usable, and the job reports which one it used).
  5. **Post.**
     - PG 18+ keeps optimizer statistics, so the job runs `vacuumdb --all --analyze-in-stages --missing-stats-only`; before 18 it runs a full `--analyze-in-stages` **(verify the flag)**.
     - It compares `datcollversion` and reindexes the affected databases if the collation provider's version changed.
     - It runs pg_upgrade's `update_extensions.sql` when it is produced.
  6. **Commit point.** Once the new server has started on linked files, the old cluster is unusable. From here, rollback is the backup restore (§3.5).
  7. **Cleanup** after verification: `delete_old_cluster.sh`, or remove `<vol>/<old>/`.
- **Mount change.** A flat template moving to ≥18 changes its `volumes:` target to `/var/lib/postgresql`. The volume name stays the same, so no copy is needed. The pin (§1.4) keeps the old mount together with the old image until the upgrade, because the Hub override sets both.

### 2.2 MariaDB

- **Method `server_upgrade`** with the catalogue's or the template's image for each hop. The job starts the new server on the data with `--skip-networking` (socket only; grant tables stay on), with the official image's `MARIADB_AUTO_UPGRADE=1`. The entrypoint runs `mariadb-upgrade`; it first backs up the system tables into the data directory **(verify: `MARIADB_DISABLE_UPGRADE_BACKUP`)**. The job waits for "upgrade finished" in the log and a ping, then shuts down cleanly.
- **Then** `mariadb-check --all-databases --check-upgrade` (mysqlcheck) and a ping on a normal start.
- **Version rules.** MariaDB supports upgrading through every release series. Portcullis allows one hop from one **LTS** release series to the next LTS, and between consecutive series. Anything else goes stepwise along the template's `upgrade_from` and the catalogue, with every hop CI-tested. For the example 11.8 → 13.1, the path is 11.8 (LTS) → the next LTS → 13.1. **Verify** against MariaDB's release and upgrade notes for 12.x and 13.x which LTS lies between, and whether 11.8 → 13.x is a documented single step.
- **Rollback:** the backup. MariaDB doesn't support downgrades of upgraded system tables.

### 2.3 MySQL

- **Method `server_upgrade`.** Since 8.0.16 the server upgrades its data dictionary and system tables itself at start (`--upgrade=AUTO`; `mysql_upgrade` is deprecated, then removed **(verify which version)**). The job starts the target image on the data with networking off, waits for "ready for connections" after the upgrade messages, and shuts down cleanly.
- **Preflight:** MySQL Shell's upgrade checker (`util.checkForServerUpgrade`) against the running old server, from a pinned catalogue `mysql-shell` image, inside the instance's network (for this check only) and with the template's root credential env. Errors refuse the upgrade; warnings are shown.
- **Version rules** (MySQL's release model): within an LTS series, any version; LTS → the **next** LTS in one hop (8.4 → 9.7: guacamole); Innovation → the next Innovation or the next LTS. Skipping an LTS is not supported. Downgrade isn't supported across series, so rollback is the backup.

### 2.4 MongoDB

- **Method `fcv_stepwise`: one major at a time,** with `featureCompatibilityVersion`. For each hop `A → B`:
  1. Before the first hop, with the old server still running, read FCV. It must equal A. If not, set it: `setFeatureCompatibilityVersion: "A"`, with `confirm: true` on 7.0+.
  2. Stop. Start B's image on the data (job, socket only, auth with the template's root credential env).
  3. Wait healthy. Set FCV to B.
  4. Stop.
- **Version rules:** 5.0 → 6.0 → 7.0 → 8.0 → …, no skipping; the intermediate images come from the catalogue.
- **Host requirements** in the catalogue, checked by preflight: AVX on x86-64 for 5.0+; the 8.x kernel exclusion recorded in templates' Dependabot notes (kernels 6.19 to 7.0.13); vm.max_map_count advice. The Hub reads the kernel and CPU of the host or worker that runs the instance.
- **Rollback:** before FCV is raised, the old binary can read the data **(verify)**. Portcullis still always restores the backup, because that path is simpler and tested.

### 2.5 Redis, Valkey, Meilisearch, Elasticsearch, OpenSearch

- **Redis and Valkey (`method: none`).**
  - Newer servers read older RDB and AOF files, so a major bump within one engine needs no data step. The flow is still backup → stop → start → verify (`PING`, `INFO persistence` shows the RDB loaded).
  - Disposable services (immich-redis, fxa-redis on tmpfs) are emptied and skip the backup step for that service.
  - Redis ↔ Valkey is an engine change and out of scope. A Redis 7.4+ RDB (format 12) is not readable by Valkey 8 **(verify)**, so a template moving to Valkey declares the service disposable or uses its own export.
- **Meilisearch (`method: rebuild`).** The index format changes between minors, and Meilisearch's path is a dump on the old version and `--import-dump` on the new. ai-chat's index is derived from Mongo, so the template declares `rebuild`: the volume is emptied (it is in the backup), and the app re-syncs on start, checked by a `db_upgraded` hook. If it ever holds primary data, the method would be `dump` (create a dump through the API before the stop, then import it on the new version).
- **Elasticsearch (`method: snapshot_stepwise`).** No template bundles it today; the engine is built and CI-tested with a test-only fixture template (§6.1), ready for the first template that needs it.
  - **Rules:**
    - one major at a time, from the **last minor** of the previous major (7.17 → 8.19 → 9.x **(verify current lasts)**), so an older minor first hops to that last minor;
    - indices created two majors back can't be read: preflight lists `index.version.created` older than N−1 and refuses unless the template declares the index rebuildable (`reindex: rebuild`, done by an app hook) or the admin runs the reindex step (below);
    - plugins must match the server version exactly.
  - **Preflight**, on the running old cluster:
    - `GET _cluster/health` must be **green**. Single-node templates must set `number_of_replicas: 0`, so green is reachable; the validator checks that the template sets it.
    - `GET _migration/deprecations` (the API behind Kibana's Upgrade Assistant): critical issues refuse, warnings are shown.
    - Old indices, as above.
    - `GET _cat/plugins` against `elasticsearch-plugin list` run in the target image (no network). The template bakes plugins into its own image per version; a mismatch refuses.
    - Disk watermarks: the snapshot repository has room.
  - **Snapshot as the verified restore point.** The manifest declares `snapshot_volume`, a template volume mounted at a path in `path.repo`. The Hub registers the `fs` repository `portcullis` (`PUT _snapshot/portcullis`, then `POST _snapshot/portcullis/_verify`), takes `PUT _snapshot/portcullis/pre-upgrade-<UTC>?wait_for_completion=true` while the app is still up, and requires `state: SUCCESS` with zero failed shards. The snapshot volume then travels in the cold instance backup like any volume.
  - **Upgrade:** a full-cluster restart (single node): disable shard allocation, flush, stop, start the next major's image, wait, re-enable allocation, then wait for **green** again. Repeat per hop.
  - **Optional reindex step**, on the old version, for indices two majors back: reindex into `<name>-reindexed-<ver>`, swap the alias, delete the old index. Off by default; the preview offers it with the size it costs.
  - **Rollback:** a node that ran a newer major can't go back. Rollback restores the cold backup; if that fails, the alternative is an empty old-version node plus a snapshot restore. Snapshots from N−1 can be restored into N, so the snapshot also serves a "restore into the new version" recovery if the in-place start fails.
- **OpenSearch (`method: snapshot_stepwise`)**, the same flow. Paths: 1.3.x → 2.x (last) → 3.x **(verify)**.
  - OpenSearch has no `_migration/deprecations` API **(verify)**, so preflight reads the deprecation log after a start on the old version and checks index created versions.
  - Plugins must match the version exactly, as for Elasticsearch; the bundled security plugin's config must already be in the template.

### 2.6 Rules table (catalogue, shared vectors)

| Engine | Unit | Single-hop rule | Stepwise | Downgrade |
|---|---|---|---|---|
| postgres (`pg_upgrade`, `dump`) | N | any older N ≥ helper's lowest | not needed | never (backup) |
| mariadb | X.Y | consecutive series, or LTS → next LTS | along declared `upgrade_from` | never (backup) |
| mysql | X.Y | within LTS; LTS → next LTS; Innovation → next Innovation or LTS | via the LTS | never (backup) |
| mongo | X.Y | next major only | every major, FCV each | never (backup) |
| redis / valkey | N | any (same engine) | — | never |
| meilisearch | X.Y | `rebuild` or `dump` | — | never |
| elasticsearch / opensearch | N | last minor of N−1 → N | every major, via last minors | never (backup or snapshot) |

The planner computes the shortest path whose every hop is allowed by this table and lies on the template's `upgrade_from` and catalogue majors. If there is no path, nothing runs.

## 3. The guided flow (Hub)

### 3.1 Where it shows

- **Instance page:** a "Database" card per declared service shows the engine, the data major and the image. A pending upgrade shows "Upgrade available: PostgreSQL 16 → 18 (via 16 → 18)"; a held one shows "Restarts are refused until the database is upgraded". The Apps list shows a badge.
- **Doctor:** a new kind `db_upgrade_pending` (warn) / `db_upgrade_held` (error) with a link to the instance page.
- **API:**
  - `GET /api/instances/{id}/db-upgrade`: the plan and preflight preview, read-only, and cheap. Slow checks such as the Shell checker, ES deprecations, extension lists and disk estimates run when `?checks=1`.
  - `POST /api/instances/{id}/db-upgrade` with `{plan_hash, services?}`: 202 with an op; another hash returns 409 "the plan changed since the preview", the same pattern as the folders' preview and apply.
  - Admin only. It goes through the Hub's confirm flow with a fresh security-key sign-in (`internal/confirm`, as HA operations do). The confirmation text names the downtime estimate and the backup.

### 3.2 Preflight (step `preflight`; any failure refuses with nothing changed)

- The instance isn't busy (`lockApp`), isn't moving, restoring or deleting, has no unrecovered marker, and has no pending folder apply. It isn't the wired mail provider in a hold.
- The path exists (§2.6), and every image on it is pullable. All of them are pre-pulled now, with the progress shown, so no pull happens while the app is down.
- **App compatibility:** the target ∈ the template's `runs_with`, and the instance's template commit is the one previewed.
- **Disk:**
  - backup: `needFree(backupsDir, Σ volume sizes)`, from `usage_storage`;
  - in the volume, per method: link ≈ 5% plus WAL; dump ≈ 1.2× the database size; clone ≈ 0; on Kubernetes, the PVC's free space read by the job (`df`), and if short: "grow the volume (portcullis-apps PVC <name>) first".
- **Engine checks** (§2): pg extensions (`SELECT extname, extversion FROM pg_extension` on the running server vs the target image's `share/extension`), Shell checker, FCV, ES health, deprecations and plugins, host requirements.
- **A downtime estimate** from size, method and recorded throughput.
- **Placement:** for a placed instance (worker), the helper and catalogue refs are in the image-ref allowlist, and the worker's runtime passes the same checks.

### 3.3 Steps (op `db_upgrade`, contract §11.7)

`preflight` → `pull` → `backup` → `verify-backup` → `stop` → per hop `upgrade:<svc>:<from>-<to>` → `start` → `healthy` → `verify` → `finalize`.

1. **backup** is a full instance backup, reason `db_upgrade`, `keepStopped=true`. It is cold, like every instance backup, so the app is down from here. ES and OpenSearch take their snapshot before this step, while up.
   - **No option to skip it**, for anyone: not the browser, not the API body (an unknown field is a 400), not the MCP.
   - `db_upgrade` backups are never pruned. They are listed with their reason and can be deleted by an admin like any backup (ruling of 2026-11-26).
2. **verify-backup** checks that the backup is a real restore point:
   - it re-reads the archive from disk, checks every member's sha256 against `MANIFEST.json`, and walks each inner volume tar to the end;
   - a **trial restore** (question Q3): the data volume of each database service is unpacked into a scratch volume, and the *old* image starts on it in a no-network job until it answers its engine's readiness check (`pg_isready`, `mariadb-admin ping`, `mongosh ping`, a green ES health check). The scratch volume is then removed.
   - The step records `verified: sha256 + trial-start`.
3. **upgrade** runs the job per service and hop, in a fixed order (services sorted, hops in path order). The progress detail is the job's phase line ("pg_upgrade: linking user relation files 63%"); job output is clipped and redacted like the hooks' output.
4. **start** is `composeUp` with the pin dropped: new images, new mount target.
5. **verify** checks the engine first and then the app:
   - **engine:** the version query equals the target; for pg, the databases, roles and extensions list equals preflight's snapshot, and `pg_amcheck --heapallindexed` runs on databases under a size limit (question Q5); Mongo `listDatabases` and collection counts; ES health green and the index list;
   - **app:** every manifest hook with `when: [db_upgraded]` exits 0 (a new trigger, e.g. Nextcloud `occ status`, Gitea `gitea doctor check --quick`), the services report healthy within the template's start periods, and the template's routes answer through the gate, as the start's `healthy` step checks today.
6. **finalize** is the CloseStop gate: a Stop after this point is 409 "finishing".
   - It records `DataVersions` (source `op`), removes the old cluster's files (pg `<vol>/<old>/`), and clears the pending or held flag.
   - It writes the audit entry `instance.db_upgrade` with `service=<svc> engine=<e> from=<a> to=<b> path=<a>><…>><b> method=<m> backup=<file> verified=trial result=ok`.

### 3.4 Stop (per-step undo, the existing Stop table extended)

| Stopped during | Undo |
|---|---|
| preflight, pull | nothing to undo; pulled images kept |
| backup | the partial archive removed; start again (`startAgain`) |
| verify-backup | scratch volumes removed; start again on the old images; the backup kept |
| upgrade (before the engine's commit point) | the job is stopped; for pg, the layout journal is reversed (rename back, new dir removed), and the old cluster is untouched (`--check` and initdb only); start on the old image |
| upgrade (after the commit point), start, healthy, verify | **restore** of the `db_upgrade` backup (same-instance restore internals, `applyRestore` with the pin back), start on the old images |
| finalize | 409 "finishing" |

There is no point of no return, because the verified backup always exists. Stop over MCP is per-call D (it turns the app back on), the same as restore's.

### 3.5 Automatic rollback

Any failure from `stop` to `verify` runs the same undo as Stop for that step. The record shows `failed`, then `undo:*` steps, and the result `rolled_back`, with the failing step's redacted reason. The instance is left pending (the pin back), not held. Audit: `result=rolled_back step=<k> reason=<fixed text>`.

- **If the rollback restore itself fails,** the instance is held, marked `db_upgrade_failed`, and the doctor shows an error with "restore backup <file>". The backup is never deleted by the op.
- **A Hub crash mid-op** works like restore today: a marker `<data>/dbupgrade/<id>.json` records the step and the backup, and `RecoverDBUpgrades` at start (after the engine guard) either finishes cleanup when finalize had committed, or runs the rollback.

### 3.6 AI and MCP

- **Tools:**
  - `preview_database_upgrade(instance)`: read-only, R;
  - `upgrade_database(instance, plan_hash)`: an admin W tool; it answers `{op_id, …}`, and `wait_for_op` and `stop_op` work as usual.
- **The backup can't be skipped:** the tool has no parameter for it, the Hub function it calls takes none, and a unit test pins that the MCP path backs up and runs the trial restore.
- **Whether the AI may start an upgrade at all** is open (question Q6). The proposal: yes for admins whose AI mode allows admin writes, with the same confirm-by-human step that other destructive AI writes have, if one exists. Otherwise preview only.

### 3.7 Runtimes

- **Docker and Podman:** jobs are containers in the project, named `<project>-dbupgrade-<svc>`, with the job's labels so the helper sweep reaps leftovers. On rootless Podman, uids map as for every app container; on SELinux the volume's label is the instance's (`:Z` is already the case for app volumes).
- **Kubernetes:** the Hub scales the instance's workloads to 0 (as its down does), then creates `Job`s in `portcullis-apps` with the instance's owner labels, mounting the instance's PVC (RWO, so only once the pods are gone).
  - The admission rules already allow hub-owned one-shot Jobs. These run as the DB uid (non-root), so no exception is needed. A deny-all NetworkPolicy covers the job pods. Other memory notes record admission traps that apply here.
  - The probe uses the existing volume helper path.
- **Workers:** the job runs on the worker through the agent, like every placed operation. Pre-pulls go through the worker.

## 4. Core databases

### 4.1 Docker and Podman: `./portcullis db upgrade`, also run by `./portcullis upgrade`

- **Detection.** At the start of `upgrade_run`, before `rt_pull`, the CLI reads the data major (`rt_exec postgres cat /var/lib/postgresql/*/docker/PG_VERSION`, the highest). It compares it with the major of the `postgres` image in the new `docker-compose.yml`. If they differ, `upgrade_run`:
  - refuses `--skip-backup` ("a database upgrade needs its backup");
  - shows "PostgreSQL 18 → 19: sign-in is down for about N min" and asks for confirmation (`--yes` for scripts);
  - then runs `db_upgrade_core` in place of the plain `rt_up` for postgres.
- `./portcullis db upgrade` runs the same thing on its own, for a core update that was already pulled. `./portcullis db status` prints the data and image majors.
- **Steps:**
  1. Record the running postgres image ref (inspect).
  2. Stop Keycloak, and with it everything that writes to the database. Sign-in is now down: the gate shows the existing sign-in-unavailable page; apps' existing sessions keep working until they need Keycloak.
  3. **Restore point:** a fresh `pg_dump -Fc` and `pg_dumpall --globals-only` while Keycloak is stopped, so nothing is lost. It is checked by `pg_restore --list`, plus a trial restore into a throwaway old-image container (same Q3), and stored in the backup directory with its manifest.
  4. Stop postgres. Run the core helper job (§2.1, the same image and scripts as the Hub's) on `postgres_data`.
  5. Bring postgres up on the new image, `wait_healthy postgres`, start Keycloak, `wait_healthy keycloak`. Verify realm discovery and an LLDAP bind through Keycloak (`keycloak_configure false` passes), plus the extension and role list.
  6. Remove the old cluster's files.
- **Rollback on failure:**
  - before the new server started: rename back, start the old image ref;
  - after: initdb a fresh old-major cluster (old image), `pg_restore` the step-3 dump, start Keycloak; or, if the old image is gone, restore the dump into the **new** major (forward recovery).
- **Where the orchestration lives.** Option A (proposed): a subcommand of the Hub binary, `hub dbupgrade core-postgres`, run by the CLI as a one-shot Hub container. There is precedent in `hub folderfix` and `hub signin reset-core`, so core and the Hub share one Go implementation of the layout journal, initdb matching and checks. Option B: bash in `scripts/lib/dbupgrade.sh`. Question Q4.

### 4.2 Kubernetes and HA: CloudNativePG

- **Method:** CNPG's offline in-place major upgrade (`pg_upgrade --link` in the operator's Job). Why: it is the operator's own supported path; it reclones replicas; and it rolls back by setting the image back, with no data modified until the swap.
- **Guard against an accidental trigger.** A plain `./portcullis upgrade` whose `images.json` moves `postgres` to a new major would make Helm change `imageName`, and CNPG would start the major upgrade with no preflight and no `serverName` change. So:
  - the chart's `portcullis.pgImage` fails rendering when the image's major ≠ `.Values.cnpg.dataMajor`;
  - the CLI sets `dataMajor` from the live `Cluster.status` (`pgDataImageInfo` or the running image), and passes `cnpg.majorUpgrade.approved=true` only from `db upgrade`;
  - `./portcullis upgrade` then says "PostgreSQL 18 → 19 needs `./portcullis db upgrade`" (or runs it after confirmation, as on Docker).
- **Preflight** (refuses with nothing changed):
  - the operator is 1.30.x (pinned) and its CRDs are current;
  - the Cluster phase is "Cluster in healthy state", every instance is ready, and there are no pending restarts or switchovers;
  - the target tag keeps the distro (`-system-trixie` → `-system-trixie`);
  - no extensions beyond the stock image's (keycloak and lldap use none);
  - free PVC space for link mode;
  - **HA:**
    - the M3 op lock is taken (rulings "Rulings that bind later work");
    - maintenance mode is on (sign-in down is announced);
    - every main node is Ready, and no revocation is pending or in flight;
    - repair-replicas, the descheduler and the cut list are idle;
    - the barman plugin is healthy, with the last base backup and archive OK.
- **Restore point:** a fresh logical backup through the existing kube path (`_backup_create_kube`: `pg_dump` of keycloak and lldap via exec into the primary, as postgres over peer auth), after Keycloak and LLDAP are scaled to 0 so nothing writes. It is verified with `pg_restore --list` and a trial restore into a temporary single-instance Cluster (question Q3). With barman enabled, also an on-demand `Backup` (a physical base backup) that completes before the change.
- **Change:** one Helm upgrade that sets:
  - `images.postgres` to the new major's pin;
  - `backup.cnpg.serverName` to `portcullis-pg-<8 hex>-pg<new>`, extending the chart's regex, so the old archive stays intact and timelines don't collide (the CNPG page's advice, and a CNPG timeline collision was already seen in round 5);
  - `approved=true`.
- **Watch:** the `<primary>-major-upgrade` Job and `Cluster.status.phase`, with progress in the CLI output, and on the Hub's HA page if it is open (read-only).
- **Post:**
  - wait until the primary is ready (sign-in comes back as Keycloak and LLDAP scale up again);
  - replicas are recloned (the new names are expected);
  - run `ANALYZE`, or `vacuumdb --missing-stats-only` on 18+;
  - start an immediate on-demand `Backup` (a new base backup, because PITR doesn't cross majors);
  - check the HA slots and the synchronous standby are back;
  - leave maintenance mode, release the lock.
  - `dataDurability: preferred` means writes resume with the primary alone while standbys reclone, which is the same trade the ruling already accepts.
- **Rollback:**
  - if the Job fails: set the previous `imageName` and the previous `serverName` (CNPG deletes the Job and starts the old version);
  - if the cluster started on the new major and then failed verification: bootstrap a new old-major Cluster from the logical dump (`bootstrap.initdb.import`, or `pg_restore` into it), switch the services, and delete the failed Cluster. This is the last resort, and is also drilled.
- **HA rulings this must respect:**
  - **Revocation first.** The upgrade never starts while a revocation is pending, and while it runs, LLDAP and Keycloak are down. Removing people in the directory isn't possible then, but the emergency path (sign out everyone or a person: session tickets deleted in Valkey Sentinel) stays available and is named in the confirmation text. Sign-in fails closed.
  - **repair-replicas** refuses during the upgrade: the phase isn't "healthy", and target ≠ current. That is consistent with its ruling.
  - **The descheduler** runs only while every main node is Ready. The CLI also pauses it explicitly for the duration.
  - **A node lost mid-upgrade:** the operator's Job is pinned with the primary's PVC (Longhorn: the volume can move). The drill (§6.4) covers losing a non-primary node, and the CLI refuses to continue past a NotReady main node.

### 4.3 Other core data

- **Vault raft and LLDAP SQLite (Docker)** follow their apps' own upgrade notes. These are not database majors in this sense.
- **Valkey `sessions` and Sentinel** are memory only, so nothing to upgrade.
- **Keycloak schema migrations** run at its start, as today.

## 5. Template contract, docs, authors

### 5.1 Contract (portcullis-docs `integration-contracts.md`, changed first)

- **§13.x `databases:`:** fields, validator rules, persistence, clients, verify hooks, the `db_upgraded` hook trigger (`when: [db_upgraded]`; unlike `ai` and `vpn` it is not exclusive and may be combined with `start`).
- **§11.5 backups:** the reason `db_upgrade`; such backups are never pruned.
- **§11.7 ops:** op `db_upgrade`, its steps and Stop table.
- **§11.x data versions:** state, probes, pending and held, the source-sync keep rule.
- **§6:** the job containers' shape.
- **Kubernetes:** the job and netpol shape.
- **Core CLI §:** `db upgrade` and `db status`; the CNPG guard values.

### 5.2 Docs

- **Admin guide "Upgrading a database":** what pending and held mean, what the backup and trial cost, downtime, Stop, what to do when the rollback fails, core and CNPG, HA maintenance.
- **Template author guide "Declaring databases":**
  - the block;
  - choosing a method;
  - how to accept a Dependabot major: bump `major`, add `upgrade_from`, keep `runs_with` honest, run `tests/dbupgrade.sh <template>`;
  - the Postgres 18 layout;
  - checksums;
  - extension images (use `dump`);
  - single-node ES settings;
  - plugin images.
- **Remove** the "never bump database majors" lines from the nextcloud and vikunja manifests, and the Dependabot comment, once the guard is in.

### 5.3 First template changes

- **Every template in the survey table gets `databases:`.** Their `major` stays the same (no bumps in this work).
- **The first real upgrades:**
  - pg 16 → 18 for the five pg16 templates and 17 → 18 for the pg17 ones, which also moves them to the 18 layout;
  - MySQL 8.4 → 9.7 for guacamole;
  - immich via `dump` only when immich's image moves;
  - mongo stays at 7.0 until the kernel issue is gone, while the path is ready and tested.
- When core 19 exists: the core and CNPG bump to 19, plus the templates.

## 6. Testing

### 6.1 Engine e2e (Hub repo, `internal/dbupgrade`, real containers in CI)

For each engine, a matrix of real upgrades between pinned majors (from the catalogue):

- **Postgres:**
  - 16 → 17, 16 → 18, 17 → 18 (18 → 19 once the image exists);
  - flat → versioned layout, checksums on and off, a non-default locale, an extension present in both (`pg_trgm`), and an extension missing in the target (expects a refusal);
  - `dump` method;
  - an interrupted job (kill after the rename and after the link) followed by resume or reverse.
- **MariaDB:** the LTS hops in the catalogue, and a direct hop the rules refuse.
- **MySQL:** 8.4 → 9.7, plus an Innovation refusal.
- **Mongo:** 6.0 → 7.0 → 8.0 with FCV (on a runner kernel outside the exclusion; skipped with a reason otherwise).
- **Redis:** 7.4 → 8.x with an RDB.
- **Meilisearch:** rebuild.
- **Elasticsearch:** a fixture template with a single node and replicas 0. It runs 7.17 → 8.19 → 9.x with:
  - snapshot and restore;
  - a deprecation fixture that refuses;
  - a 6.x-created-index fixture that must refuse or reindex;
  - a plugin mismatch that refuses.
- **OpenSearch:** 1.3 → 2.x → 3.x.

Each case seeds data, upgrades, and compares a content digest (per-table checksums, and document counts plus sampled documents for ES and Mongo). Each also runs a forced-failure variant (a corrupted helper or a killed job) and asserts that the data after rollback is byte-equal to before (content digest) and that the old image starts.

### 6.2 Per-template upgrade test (templates repo)

- **What it runs.** `tests/dbupgrade.sh <template>` runs inside `test-apps.yml`'s harness (core + Hub in CI):
  1. install the template at the PR's **base** commit, enable it, and seed app data through the app's test script (the existing `tests/apps/<id>.sh`, given a `seed` and a `check` phase);
  2. switch the source to the PR head and sync; assert the instance is pending, or held when `runs_with` excludes the old major;
  3. run the Hub's op through the API; assert `result=ok`, the app's `check` phase still finds the seeded data, and the `db_upgraded` hooks pass;
  4. run a Stop at a random step on a second instance; assert it is back on the old major with its data.
- **When it runs:** for every template whose declared `major` or images changed, plus weekly for every declared path (a drift check, because the catalogue's digests move).
- **Runtimes:** Docker on every run; rootless Podman and k3d weekly and on the PRs that touch `databases:` (k3d only for templates that work on Kubernetes).

### 6.3 Hub unit tests

- path planner vectors (shared with `validate.py`);
- pending, held and pin rendering in the override;
- the source-sync keep rule;
- the probe parsers;
- op steps, Stop, rollback and recovery with fakes (the patterns already used for restore);
- the MCP tool that has no skip parameter;
- the audit lines.

### 6.4 Core

- **Docker e2e:** install with an override pinning `postgres` to the previous major's image (a test-only override, as e2e already uses), then run `./portcullis upgrade` and assert the upgrade, a sign-in, and an LLDAP user still present. Add a forced-failure variant that rolls back.
- **k3d:** the CNPG Cluster at 17 → 18, single and 3 instances, then sign-in; a forced Job failure followed by the image revert; the chart guard refusing a plain upgrade.
- **HA VM drill** (added to the e2e-ha-vm list when the VMs are re-created): upgrade under maintenance mode plus the lock, and one non-primary node rebooted mid-reclone; sign-in comes back, and revocation via Valkey works during the window.

## 7. Risks and limits

- **Downtime is real.** For pg link mode it is seconds to minutes plus the backup's cold copy; the cold copy dominates for big volumes. The dump and trial restore add time proportional to size. The preview shows the estimate. Large instances (immich, nextcloud data are separate volumes and not part of the DB step, but the backup copies every volume) may take long: a later option is to back up only the database volumes for this op (question Q7).
- **Link mode's commit point.** After the new server starts, rollback is a restore, which is slow. `--clone` avoids this where reflinks exist (btrfs, XFS with reflink).
- **Extensions and custom images** (immich) can't use pg_upgrade unless the helper carries them. `dump` is slower and needs space.
- **Collation changes** between musl and glibc, or ICU versions, are why the helper matches the data's distro. A template that changes its base distro (alpine → Debian) together with a major must use `dump`, and the validator flags it.
- **Engine upstream facts marked (verify)** may differ in detail, especially MariaDB's 12.x and 13.x LTS line, MySQL's removal of `mysql_upgrade`, and ES and OpenSearch "last minor" versions. The engine work verifies each one, and CI catches the rest.
- **A held instance** after a careless template update is down for restarts until upgraded. The pending pin avoids that whenever `runs_with` allows. Template authors must keep `runs_with` honest, and CI tests the app on the old major when `runs_with` lists it.
- **Disk.** The backup and the trial need free space on the Hub's data path. A full disk refuses at preflight, but a disk filled by something else during the op triggers a rollback.
- **Core sign-in outage** during core upgrades; LLDAP is unavailable for directory changes in that window (Kubernetes).
- **CNPG behaviour** read from the 1.28 page. The 1.30.2 specifics (Job name, rollback behaviour, status fields) must be checked before coding (Task C1).
- **Supply chain.** The helper image is ours, built from the official images. The catalogue images are official images pinned by digest. No community upgrade image runs.
- **Not covered:** engine changes; online upgrades; embedded app databases; external, user-provided databases (a template's `env` pointing at an outside server: nothing to do).

## 8. Work split and size

| Repo | Work | Rough size |
|---|---|---|
| portcullis-docs | contract sections (§13.x databases, §11.5, §11.7, §11.x, §6, kube, CLI), admin guide, template author guide | M (~1 day of writing, first) |
| portcullis-templates | `databases:` in ~21 templates; schema; validator and vectors; Dependabot ignores removed; `db-major-guard` lint; `tests/dbupgrade.sh` and seed/check phases in the app tests of the templates with databases; weekly path job; first real bumps (pg 16/17 → 18, MySQL 8.4 → 9.7) | L |
| portcullis-hub | `internal/dbupgrade` (catalogue, rules and planner, probes, jobs per engine, the layout journal, verification), state `DataVersions`, pending and held, the override pin, the source-sync keep rule, op `db_upgrade` with steps, Stop, rollback and recovery, the trial restore, API, UI card and dialog, doctor kinds, MCP tools, audit, `hub dbupgrade core-postgres`; engine e2e matrix in CI | XL (the largest part; engine modules ~40% of it) |
| portcullis (core) | `portcullis-pg-upgrade` helper image (images.yml), `db upgrade` and `db status` for Docker and Kubernetes, `upgrade_run` detection and refusal of `--skip-backup`, chart guard (`dataMajor`, `approved`, `serverName` regex), CNPG flow with preflight, watch, post and rollback, HA lock and maintenance integration, Docker e2e, k3d tests, HA drill | L |
| portcullis-keycloak | none expected (Keycloak migrates its own schema) | — |

**Overall:** about the size of the HA follow-up rounds combined, or roughly 2× the "Operation progress + Stop" plan. It splits into four plans that can ship one by one:

1. **Detection + Postgres for apps:** contract, manifest block, validator and guard, probes, pending and held, the helper image, the pg engine, the op, UI and MCP, and the template tests. The first real upgrades are pg 16/17 → 18.
2. **Core Postgres:** Docker, then CNPG, then HA.
3. **MariaDB, MySQL, Mongo, Redis and Valkey, Meilisearch.**
4. **Elasticsearch and OpenSearch:** the engine and fixture now, a real template when one needs it.

## Questions for the user

1. **Scope order.** Ship in four plans (apps' Postgres first, then core, then the other SQL and NoSQL engines, then Elasticsearch and OpenSearch), or all engines at once? No template bundles Elasticsearch or OpenSearch today: build the engine against a test fixture now, or wait until a template needs it?
2. **The Postgres helper.** Build our own `portcullis-pg-upgrade` image from the official images (proposed), or pin and review the community `pgautoupgrade` image (less work; single-org, unsigned, runs as uid 999, upgrades on start)?
3. **The "verified restore point".** Checksums plus a trial start of the old engine on a scratch copy of the backup (proposed; it costs time and the database's size in disk), or checksums only?
4. **Core orchestration.** Reuse the Hub's Go code through a `hub dbupgrade core-postgres` subcommand (proposed, like `hub folderfix`), or write it in core's bash?
5. **Post-upgrade checks.** Run `pg_amcheck` (and the engine equivalents) on every upgrade with a size limit, or only on demand?
6. **AI.** May the AI start an upgrade (admin W tool, always with the backup and trial), or only preview one?
7. **Backup scope.** Always back up the whole instance (proposed, the existing cold backup), or offer "database volumes only" for big instances such as immich and nextcloud, to shorten downtime?
8. **Plain `./portcullis upgrade` meeting a core major.** Run the database upgrade inline after a confirmation (proposed; `--yes` for scripts), or always refuse and require `./portcullis db upgrade`?
9. **Held vs pending.** When a template's app no longer runs on the old major, hold the instance (restarts refused, proposed), or have the source sync keep the old template for that source until every instance is upgraded?
10. **Dependabot majors.** Remove the major ignores now that a guard and test exist (proposed), or keep them and bump majors by hand?
11. **First real upgrades.** Move the pg16 and pg17 templates to 18 (and its layout) and guacamole to MySQL 9.7 as part of plan 1, or keep this work to the tool and bump later?
