# Database major upgrades, plan 3: MongoDB and Elasticsearch — Implementation Plan

> **For agentic workers:** implement task by task, test first (each test named below fails before its code exists, and a mutation of the guarded line makes it fail again).

**Status:** built 2026-12-08, on plan 2's engine-neutral machinery (majors as release series, hops, the catalogue, server jobs, the inventory, rollback = the backup).

**Goal:** the guided upgrade for ai-chat's MongoDB (one major at a time, the featureCompatibilityVersion raised each time) and for Nextcloud's full-text search index (Elasticsearch, method `rebuild`: the derived index is emptied and the app rebuilds it), and the end of both engines' Dependabot major ignores.

**Spec:** the design's §2.4 and §2.5 and its rulings (ruling 1: Elasticsearch ships with Nextcloud's full-text search, method `rebuild`); plans 1 and 2.

**Repos and merge order:** docs → Hub (main build) → templates → core (nothing).

## Rulings made while building (P3-R*)

- **P3-R1 — MongoDB's rules** (checked 2026-12-08 against MongoDB's "Upgrade a Standalone" pages for 8.0 and 9.0): majors 5.0, 6.0, 7.0, 8.0, 9.0; one hop = the next major (9.0 accepts 8.0 and the rapid 8.3; the rapid releases are not listed, so 8.0 → 9.0); the FCV must be the old major before the new binaries start, and `setFeatureCompatibilityVersion` takes `confirm: true` from 7.0.
- **P3-R2 — no version record.** MongoDB writes no plain version file into the data: the probe reads the owner and the journal only, the record stands, and the jobs check the FCV. The trial prints the FCV; an FCV older than the data's major (old binaries on not-yet-raised data) is raised first by `prepare` in the old image.
- **P3-R3 — no credentials:** `mongod` started without access control, on the job's own loopback (the job has no network).
- **P3-R4 — the kernel rule:** a hop to MongoDB 8 is refused on Linux 6.19 to 7.0.12 (SERVER-121912, as the templates' Dependabot notes record); an unreadable kernel refuses (fail closed). ai-chat stays on 7.0 (declared); the real-Docker tests run 5.0 → 6.0 → 7.0 everywhere and 7.0 → 8.0 only where the kernel allows it (skipped with the reason on GitHub's runners and the builder, both on 7.0.x).
- **P3-R5 — Elasticsearch is `rebuild` only**, its volume a `derived_volumes` entry (validator rule): no backup holds it, so no trial and no inventory; the job empties it in the new image as `node.lock`'s owner (root refused; empty: no job); any older major (5+) is one hop; rollback starts the old image on the emptied index. `snapshot_stepwise` (an index that is primary data) stays unbuilt until a template needs it.
- **P3-R6 — the templates' upgrade test** (`tests/dbupgrade.sh`) fails closed on a MongoDB or Elasticsearch move until it is extended for them (the Hub's real-Docker tests cover both engines).

## Tasks

- [x] Docs §13.19 "MongoDB", "Elasticsearch"; guides.
- [x] Hub `internal/templates`: engines `mongo` (series) and `elasticsearch` (numbers, `rebuild`, the derived-volume rule); vectors.
- [x] Hub `internal/dbupgrade`: `mongo.sh` (trial, prepare, upgrade, finalize, status), `ServerJob`, `RebuildJob`, `VersionRecorded`, `Rebuilt`, `HostRefusal`, the catalogue's `mongo-6.0/7.0/8.0`; `TestMongoJobAndProbe`, `TestHostRefusal`.
- [x] Hub op: the trial's FCV, `prepare` before the first hop, no version compare for MongoDB, the rebuild step, no trial/finalize for a rebuilt index; `TestDBUpgradeMongoStepwise`, `TestDBUpgradeMongoFailureRestores`, `TestDBUpgradeMongoTrialNeedsFCV`, `TestDBUpgradeElasticsearchRebuild`, `TestDBUpgradeElasticsearchEmptyAndRoot`.
- [x] Real Docker: `TestDockerMongoScript*` (5.0 → 6.0 → 7.0, prepare, failures, crash), `TestDockerDBUpgradeMongo*` (the op 5.0 → 7.0 stepwise, documents equal; forced failure restored), `TestDockerDBUpgradeElasticsearch*` (8.19 → 9.5: the index emptied, 9 runs, the other data intact; forced failure: 8.19 again).
- [x] Templates: `databases:` for ai-chat's `mongodb` (7.0) and nextcloud's `nextcloud-search` (9, rebuild, client `nextcloud-search-init`); validator, schema, vectors; the `mongo` and `elasticsearch` Dependabot major ignores removed.
