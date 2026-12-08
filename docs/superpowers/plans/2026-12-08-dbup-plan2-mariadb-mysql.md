# Database major upgrades, plan 2: MariaDB and MySQL — Implementation Plan

> **For agentic workers:** implement task by task, test first (each test named below fails before its code exists, and a mutation of the guarded line makes it fail again). Steps use checkbox (`- [ ]`) syntax for tracking.

**Status:** built 2026-12-08 (rulings P2-R9 – P2-R12 below were made while building).

**Goal:** the guided upgrade of plan 1 for the templates' MariaDB and MySQL servers: nextcloud's `nextcloud-mariadb` (11.8), guacamole's `guacamole-db` (MySQL 8.4) and firefox-sync-fxa's `fxa-db` (MySQL 9.7). Same op, steps, backup, verification, Stop and rollback; the engine step is the server's own upgrade at start, in the template's (or the catalogue's) image, as a no-network job.

**Spec:** `docs/superpowers/specs/2026-12-08-database-major-upgrades-design.md` §2.2, §2.3, §2.6 and its rulings; plan 1 for everything engine-neutral.

**Repos and merge order:** docs → Hub (main build) → templates → core (nothing).

## Rulings made while planning (P2-R*)

- **P2-R1 — the engine step runs the target server itself** (`server_upgrade`): MariaDB with `MARIADB_AUTO_UPGRADE=1` semantics done explicitly (`mariadbd --skip-networking --socket=…` then `mariadb-upgrade`, then a clean shutdown), MySQL 8.0.16+ upgrading its data dictionary and system tables at start (`--upgrade=AUTO`, the default), waited for "ready for connections", then a clean shutdown. No custom image: the template's target image, pinned by digest, and the catalogue's pins for intermediate MariaDB series. The commands are a fixed script (`internal/dbupgrade/mysql.sh`, embedded, passed to the image's `/bin/sh` with every input in the environment; the same script for core in plan 4).
- **P2-R2 — rollback is the backup** for both (neither supports downgrading upgraded system tables): from the job's start on, a failure or Stop refills the database volume from the verified backup. The data is never touched before the job starts.
- **P2-R3 — version rules** (verified 2026-12-08 against the MySQL 9.7 manual "Upgrade Paths" and mariadb.org's maintenance policy: LTS series 10.6, 10.11, 11.4, 11.8, 12.3 (GA 2026-05-28), next 13.3; `mariadb-upgrade` upgrades data of any older release): MySQL within an LTS series; LTS → the next LTS (8.4 → 9.7); never skipping an LTS; Innovation → the next LTS. MariaDB: consecutive series, or LTS → the next LTS; anything longer is refused unless every hop is declared and carried by the catalogue (planner, stepwise).
- **P2-R4 — the trial start** is the old image on a scratch copy, `--skip-networking`, until `mysqladmin ping` / `mariadb-admin ping` answers over the socket.
- **P2-R5 — verify**: the server version from inside the container, `mysqlcheck --all-databases --check-upgrade` (MariaDB: `mariadb-check`), the database list equal, then the `db_upgraded` hooks. The template's root password env (`credentials.password_env`, never a value) is read by the script from the container's environment.
- **P2-R6 — preflight**: MySQL Shell's upgrade checker (`util.checkForServerUpgrade`) from a pinned `mysql/mysql-shell` image against the running old server — parked if the image can't be pinned for both arches; then the planner and the job's own refusals stand.
- **P2-R7 — first real upgrade**: guacamole MySQL 8.4 → 9.7 (the design's §5.3). The MySQL and MariaDB Dependabot major ignores are removed when this plan ships (ruling 10).

- **P2-R8 — majors as X.Y.** MySQL and MariaDB majors are release series (`8.4`, `11.8`): the manifest takes them as quoted strings (`major: "8.4"`; a YAML float would read `11.10` as `11.1`), PostgreSQL keeps integers; internally a `Major` type orders them (series, then minor) and prints them as written. Plan 1's int majors become that type (vectors and texts unchanged for PostgreSQL).

- **P2-R9 — no credentials at all** (replaces P2-R5's root password env): every server the job starts runs `--skip-networking` on a private socket, and `--skip-grant-tables` where a login is needed (MariaDB's upgrade, the checks, the trial). `mysqlcheck` is not in MySQL 9's image, so the check is `CHECK TABLE` on every user table, through the client. The Hub's verify after the start reads the engine's own version record (and the finished journal) instead of logging in. `credentials:` is not part of the block.
- **P2-R10 — the inventory.** The trial start on the backup's copy prints the sha256 of every user table's (schema, name, engine); each hop must end with the same, else it fails and rolls back.
- **P2-R11 — the journal is a file** (`/var/lib/mysql/.portcullis-upgrade.state`): a directory in the data directory would read as a database. A stepwise path's next hop accepts the previous hop's `step=done` journal whose `to` is its `from`.
- **P2-R12 — the templates' first moves:** guacamole MySQL 8.4 → 9.7 (runs_with both: pending, pinned). nextcloud's MariaDB stays 11.8 (declared): Nextcloud 34's own setup check suggests MariaDB 10.6–11.8; 12.3 LTS (one hop from 11.8; 13.x would be a second hop through 12.3) comes with the Nextcloud version that lists it (35). firefox-sync-fxa's `fxa-db` is declared at 9.7 with its three clients. MySQL Shell's checker (P2-R6) is parked: the server's own upgrade refuses what it can't upgrade, and the rollback is the backup.

## Tasks (outline; each with its tests, as plan 1)

- [x] Docs: §13.19 engines `mariadb`, `mysql`, method `server_upgrade`, `credentials`, the rules table; §6 the job's shape (the server image, its own uid, the fixed script).
- [x] Hub `internal/templates`: engines and repos (`mariadb`, `mysql`), majors as X.Y strings, the layouts (`/var/lib/mysql`), `credentials`; vectors extended.
- [x] Hub `internal/dbupgrade`: rules and planner for both, the catalogue's MariaDB series pins, `MySQLJob`, the script and its output lines; `TestMySQLRules`, `TestMariaDBPlanner`, `TestMySQLJobIsolation`.
- [x] Hub op: engine dispatch (pg / mysql-family), the backup-only rollback, verify; `TestDBUpgradeMySQLRefusedRestores`, `TestDBUpgradeMySQLVerifyFails`.
- [x] Real-Docker e2e: MySQL 8.4 → 9.7 with a data digest and a forced failure restored; MariaDB 11.4 → 11.8.
- [x] Templates: `databases:` for the three servers; guacamole 8.4 → 9.7; Dependabot ignores removed.
- [ ] Test server: guacamole upgraded from the Hub (an admin, with the security key).
