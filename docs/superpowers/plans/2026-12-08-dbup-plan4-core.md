# Database major upgrades, plan 4: core databases — Implementation Plan

> **For agentic workers:** test first; a mutation of the guarded line makes the test fail again.

**Status (2026-12-08):** part A (core PostgreSQL on Docker and Podman) built; part B (Kubernetes / CloudNativePG, HA) and part C (app databases on Kubernetes and on worker servers) **not started** — see "Not built yet".

**Spec:** the design's §4 and rulings 6 and 8; contract §13.19 "Core databases".

## Part A — Docker and Podman (built)

- **P4-R1 — one implementation through the running Hub** (ruling 6): `hub db core-postgres status|upgrade|reverse|finalize` over the host control socket (`POST /host/db/core-postgres`), the app op's pinned helper and job isolation, only the core project's `postgres_data` volume (by its compose labels), the data's owner (root refused), audited `core.db_upgrade`. The CLI does core's own orchestration (Keycloak, the dump, the stop/start, the rollback).
- **P4-R2 — the pin** (`.portcullis-db-pin.yml`, CLI-written, added last to `COMPOSE_FILE`, validated byte for byte: the official image by digest, plus PGDATA `<m>/docker` for a major before 18): `./portcullis upgrade` meeting a new major pins the running image before anything changes, so the rest of the stack upgrades and postgres never starts a new major on old data; it asks to upgrade now (ruling 8: `--yes`; no terminal = no) and runs `db upgrade` at its end.
- **P4-R3 — restore point and rollback:** `./portcullis backup` with Keycloak stopped (its `pg_dump` is the restore point), the dump's trial restore into a throwaway old-major server; exit 2/3 from the helper → started again pinned; anything else, or a failure after the new server started → the volume recreated on the old major and the dump restored.
- **P4-R4 — CI:** core job `e2e-dbupgrade`: init on PostgreSQL 17 through the pin, a forced failure after the start (`PORTCULLIS_DB_TEST_FAIL=after-start`, CI only) rolled back with the Keycloak data digest equal, then 17 → 18 with the digest equal, the 18 layout, no pin, Keycloak healthy and configured, a second run a no-op. Hub: `TestCorePostgres` (volume labels, helper pin, owner, journal, audit).

## Not built yet (parts B and C)

- **CloudNativePG (Kubernetes, HA):** checked 2026-12-08 against CNPG release-1.30's `postgres_upgrades.md`: the offline in-place upgrade is triggered by a higher major in `imageName` / the image catalogue; all pods stop, `.status.pgDataImageInfo` records the old image, a `<cluster>-major-upgrade` Job runs `pg_upgrade --link` and swaps the directories; replicas' PVCs are destroyed and re-cloned; no statistics carried (ANALYZE); PITR doesn't cross majors (a new base backup); a failure rolls back by setting the image back (the operator deletes the Job, no data modified); same OS distribution; extensions are the user's; with the Barman Cloud plugin change `serverName` together with `imageName`. To build: the chart guard (`dataMajor` from the live Cluster, `cnpg.majorUpgrade.approved`), `serverName` `portcullis-pg-<8 hex>-pg<new>`, HA preconditions (maintenance mode, the op lock, no pending revocation, every main node Ready, repair-replicas / descheduler idle), the logical dump + trial into a temporary Cluster, the watch, ANALYZE + a new base backup, the rollback; k3d tests and the HA VM drill.
- **App databases on Kubernetes and workers** (plan 1's P1-R3 refusal stands): the job as a Kubernetes Job with a deny-all NetworkPolicy, the probe through the volume helper path; on workers through the agent.
