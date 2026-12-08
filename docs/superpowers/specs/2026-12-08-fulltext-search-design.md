# Full-text search for file apps — design

Status: **approved** by the user on 2026-12-07 with the rulings below (they win over anything else in this file; the sections they change say so). Facts were checked on 2026-12-07 against upstream sources: Nextcloud's app store for platform 34.0.6, `nextcloud/fulltextsearch*` at tags v34.0.3 / v34.0.2, OxiCloud v0.10.1 (`AtalayaLabs/OxiCloud` bf1b808), and the Docker Hub tags of `elasticsearch` and `opensearchproject/opensearch`.

Linked design: guided database major upgrades (Hub branch `design-db-upgrades` at 3022226, `2026-12-08-database-major-upgrades-design.md`, "DBU" below). It lists Elasticsearch and OpenSearch as engines and notes that no template bundles one yet. This design would be the first. §8 maps it onto DBU's `databases:` block.

## Rulings (user, 2026-12-07)

- **R1 (Q1). Elasticsearch 9.5 under the Elastic License 2.0 is accepted.** The template (compose comment, manifest notes and long description) and the docs (the Nextcloud app page) state the licence.
- **R2 (Q3). The PostgreSQL-only option (`fulltextsearch_postgresql`) comes later:** a follow-up, not part of this build.
- **R3 (Q4). Indexing uses Nextcloud's own mechanisms, as designed:** the framework's background job (`cron.php`) for new and changed files (about 12–15 min), and a separate container, `nextcloud-search-indexer`, that runs Nextcloud's own `occ fulltextsearch:index` for the initial and rebuild passes (`occ fulltextsearch:reset` before a rebuild). No custom indexer logic beyond invoking Nextcloud's commands: the indexer's script only decides **when** to call them (§4.3). After the initial pass it doesn't index again until a rebuild is due (the background job keeps the index current).
- **R4 (Q9). Ship before the database-upgrades feature (DBU).** Until DBU ships, `elasticsearch` majors are ignored by Dependabot (§8 stays the plan for later).
- **R5 (Q2). The search index is excluded from backups and rebuilt after a restore.** A new manifest field, **`derived_volumes`**, names the compose volumes whose contents the app rebuilds by itself; the Hub's backups skip them and a restore leaves them empty; `tests/validate.py` and the Hub's manifest validation check it, with the same messages (§6).
- **R6 (Q5). Indexing progress: logs only for now** (the indexer's log). The "Indexing: N of M accounts" badge is a follow-up.
- **R7 (Q6). Elasticsearch's own disk watermarks stay on;** they are not disabled (§3.2: `cluster.routing.allocation.disk.threshold_enabled` is not set). Near a full disk the index goes read-only, which is Elasticsearch's own protection.
- **R8 (Q7). OxiCloud: content search stays always on, with no setting.** It is documented, and a test finds a file by its content as a person with access and not as one without (§7.2, §9).
- **R9 (Q8). Search memory is fixed** (a 512 MiB heap, 1 GiB limit), with the Hub's memory hint on the choice (§5, contract §13.18).

### Built differently from the text below (implementation notes, 2026-12-07)

- **Kubernetes:** the Nextcloud template was already `refused` by `validate.py --runtime` on Kubernetes before this design (`nextcloud` has no numeric user, `nextcloud-cron` runs as `www-data`). The new services add no reason of their own (`nextcloud-search` runs as `1000:1000`, the init job as `1000:1000`, the indexer as `33:33`, www-data's numeric id), so the line is unchanged and Podman stays `ok`.
- **Lockstep images:** `validate.py` had no "same image" rule yet; it gains a general one: within one template, every service that uses the same image repository uses the same `tag@digest` (so `nextcloud`, `nextcloud-cron` and `nextcloud-search-indexer` move together, as do `nextcloud-search` and `nextcloud-search-init`).

### Follow-ups (not in this build)

- `fulltextsearch_postgresql` as a third value, "On (light, PostgreSQL only)" (R2).
- An "Indexing: N of M accounts" badge on the instance page (R6).
- A weekly check that opens an issue when a newer patch of the three Nextcloud apps exists for the pinned Nextcloud major (§6; today the CI pin check catches a major bump that forgot them).
- Live settings for `files_fulltextsearch` (per-file size limit, PDF / Office switches) through `apply-settings.php` (§4.4).
- Team folders and external storage indexing (non-goal for now).
- DBU's `databases:` entry and the `fts-check` hook (§8), once DBU's contract lands.
- OpenSearch, if Nextcloud's app ever supports it.

## Intent

The user said: "the reason for elasticsearch, we might want to extend the nextcloud template to offer fulltextsearch. If there is an equivalent for oxicloud, we should do that too".

- **Nextcloud** gets an optional setup choice, **Full-text search: Off / On**, default **Off** because of the RAM it costs. With it on, Nextcloud's own full-text search apps index file contents into an Elasticsearch server that only that instance can reach. People then find files by what they contain, and only files they can access.
- **OxiCloud** already has it: content search is built in (an embedded Tantivy index), and it is **on by default** in the version we pin (0.10.1). We add no service and no setting (R8). We document it and test it (§7).

## Goals

- One switch per Nextcloud instance. It can be turned off and on again later (a restart), and it is not fixed after the first start.
- Search results respect Nextcloud's permissions: the owner, user shares and group shares. A person never sees a hit, a title or a snippet of a file they can't open.
- The search server is never reachable from outside the instance: it has no Traefik router, no host port, no `portcullis-proxy`, and no egress.
- Authentication is always on, with generated credentials. Nextcloud gets a least-privilege account, not the superuser.
- The image is pinned by digest, runs as non-root, and works the same on Docker, rootless Podman and Kubernetes.
- The index survives a restart. It is not in backups (R5): after a restore, and whenever it is lost (an upgrade, a wiped volume, or Off→On), it rebuilds itself with no admin step.

## Non-goals

- Indexing anything other than files (Deck, Mail, Talk, …): they need more content-provider apps. Not now.
- Team folders and external storage indexing: they are off by default upstream, and we keep them off (follow-up).
- OCR of scanned PDFs and images (Tesseract): heavy, and not part of these apps.
- Semantic or vector search (nextcloud-mcp-server's `ENABLE_SEMANTIC_SEARCH` stays off).
- One shared search server for several instances. Each instance gets its own, as with its databases.
- An Elasticsearch cluster or HA. It runs as a single node, and the index can be rebuilt.

## Anti-goals: failure even if it works

- A search hit, a title or a snippet shown to someone without access to the file.
- The search server reachable from another instance, from `portcullis-proxy`, from the LAN, or able to dial out (GeoIP downloads, telemetry).
- Elasticsearch running with security off "because it's internal".
- The `elastic` superuser password given to Nextcloud, or any search password written to a log or put on a command line Nextcloud runs.
- A Nextcloud start that waits on, or fails because of, the search server. File access must never depend on search.
- An initial index that blocks the Hub's start for hours, or that pauses the admin sync and local-account lockout loop in `nextcloud-cron`.
- A stale index after Off→On that hides new files without telling anyone.

## 1. Upstream facts

### 1.1 Nextcloud (template pins `nextcloud:34.0.6-apache`)

| App | Version for NC 34 | Maintained | Release asset (sha256) |
|---|---|---|---|
| `fulltextsearch` (framework, unified search provider `fulltextsearch`, cron job, occ) | 34.0.3 (2026-10-23) | yes, Nextcloud GmbH; NC 35 line exists too | `nextcloud-releases/fulltextsearch` v34.0.3, `3a4be360…5aec` |
| `fulltextsearch_elasticsearch` (the platform) | 34.0.3 (2026-10-07) | yes; CI runs integration tests | `nextcloud-releases/fulltextsearch_elasticsearch` v34.0.3, `c59a6298…7d74` |
| `files_fulltextsearch` (the Files content provider) | 34.0.2 (2026-10-27) | yes | `nextcloud-releases/files_fulltextsearch` v34.0.2, `d5773bce…91de` |

- All three declare `<nextcloud min-version="34" max-version="34"/>`. **Every Nextcloud major bump must bump all three in the same change**, as `user_oidc` already is (setup.sh pins version + sha256 from `nextcloud-releases`; full hashes at implementation time).
- **Elasticsearch versions:** 8 and 9. The app vendors both the elasticsearch-php 9 client (`^9.2`) and an 8 client, and falls back to the 8 client when the 9 one is refused. Its CI matrix is **8.19.23 and 9.5.5**, with a 512 MiB heap. ES 7 support was dropped in 26.0.0.
- **ingest-attachment:** the app creates a fixed ingest pipeline `attachment` (the attachment processor, Tika inside Elasticsearch) and keeps it up to date (v34.0.3 "Keep the ingest pipeline up to date"). Since ES 8.4 this processor ships in the default distribution, so **no plugin install and no custom image are needed**.
- **OpenSearch: not supported** by the official app. The elasticsearch-php 8/9 clients check the `X-Elastic-Product` header, which OpenSearch doesn't send. There is a community fork, `fulltextsearch_opensearch` (ccandreva, a fork of fairkom's, 2 stars, a 34.0.0 release on 2026-12-02). It supports only **OpenSearch 1.x–2.x** (current is 3.10), and it needs `opensearch-plugin install ingest-attachment`, so a custom image.
- **Also seen: `fulltextsearch_postgresql`** (Alain-L, AGPL, created 2026-08, 2 stars, 0.1.4). It keeps the index in Nextcloud's own PostgreSQL, with no extra service and no JVM. It does its own PDF and Office extraction (better with `pdftotext`, which our image lacks). It needs the `unaccent` / `pg_trgm` extensions. It is new and has one maintainer, so it is not the default here (question Q3).
- **Configuration:** `occ fulltextsearch_elasticsearch:configure '{"elastic_host":…, "elastic_index":…}'` (app config, lazy). Credentials go inside `elastic_host` (`http://user:pass@host:9200`) and are used for Basic auth. Other keys: `analyzer_tokenizer` (default `standard`), `allow_self_signed_cert` (never set), and `elastic_logger_enabled` (never set: at DEBUG it logs the credentials). The framework's platform is chosen with `occ config:app:set fulltextsearch search_platform --value='OCA\FullTextSearch_Elasticsearch\Platform\ElasticSearchPlatform'`.
- **How indexing runs:**
    - `occ fulltextsearch:index` builds the index for every user. It is resumable and incremental: documents already indexed are skipped.
    - File events (create, change, rename, delete, share created or deleted) queue documents. The framework's `Cron\Index` background job (every 12 min, time-sensitive) drains the queue. Our `nextcloud-cron` runs `cron.php` every 5 min, so a new or changed file is searchable after about 12–17 min.
    - `occ fulltextsearch:live` is a long-running, TUI-style alternative (a 3 s cycle). We don't use it: §4.3.
    - `occ fulltextsearch:reset` empties the index and the queue state.
    - `occ fulltextsearch:search <user> <term>` searches as a user. Upstream's own integration test is built on it.
- **Permissions:** each document carries `owner`, `users`, `groups` and `circles`. The ES query is filtered by the viewer's id, the viewer's **current** groups and `__all`. Then `files_fulltextsearch` resolves every hit again in the viewer's own folder (`getFileFromId(userId, id)`). A hit that doesn't resolve is dropped. So there are two layers, and a group change applies at query time. A new share is applied at the next queue drain (until then the sharee simply doesn't find it, which is the safe direction). A removed share is also applied at the next drain, but the second layer already hides the file before that.
- **files_fulltextsearch options:** local files on, PDF on, Office on, ZIP off, team folders off, external storage off, and a **20 MB** per-file limit.

### 1.2 OxiCloud (template pins `diocrafts/oxicloud:0.10.1`)

OxiCloud has **built-in content search**: an embedded Tantivy (BM25) index over file names and file content (plain text, code, PDF, docx/xlsx/pptx, odt/ods/odp).

- **On by default** in 0.10.1: `OXICLOUD_ENABLE_CONTENT_SEARCH=true`. With it off, search falls back to name-only SQL.
- The index lives at `{storage}/.search-index`, inside our `oxicloud-storage` volume (`OXICLOUD_CONTENT_INDEX_DIR`). It is a derived artifact: PostgreSQL is the source of truth, and OxiCloud reseeds it when it is missing or its schema changed.
- PostgreSQL triggers fill a durable dirty queue, so every write path is covered (REST, WebDAV, WOPI, trash). A worker drains it every 1.5 s. Extracted text is cached per blob.
- Limits: files over 32 MiB are indexed by name only, and at most 1 MiB of text per blob.
- Cost: one writer thread with a 64 MiB heap. The template's `mem_limit: 2g` has room.
- **Permissions:** Tantivy filters to the caller's readable drives (group grants included). Then every content hit is checked again against the authorization engine (per-file grants, staleness), and a denied hit is dropped and logged, never leaked. `total` never counts rows the caller can't see.
- API: `GET /api/search?query=…` returns `meta.via: "content"` with an HTML-safe `snippet`.

## 2. Elasticsearch or OpenSearch

| | Elasticsearch 9.5 (`elasticsearch` Docker Official Image) | OpenSearch 3.10 (`opensearchproject/opensearch`) |
|---|---|---|
| Licence | The source is under a triple licence: AGPLv3, SSPL or ELv2 (AGPL added in 2024). **The image is ELv2** (`org.opencontainers.image.licenses: Elastic-License-2.0`). ELv2 is source-available, not OSI open source: you may not offer it as a managed service or work around licence keys. Self-hosting for your own people is fine. Portcullis pulls the upstream image and redistributes nothing. | Apache-2.0: OSI open source, no field-of-use limits |
| Works with Nextcloud's app | **Yes**, official app with CI on 8.19 / 9.5 | **No**: only the community fork, and only for OpenSearch 1–2 |
| Attachment extraction | built in (since 8.4) | `ingest-attachment` plugin, not in the image, so a custom build |
| Security | X-Pack security is in the free Basic licence: native realm users, roles, API keys. With an explicit config, TLS autoconfiguration is skipped. | Security plugin with demo certificates. Transport TLS can't be turned off while the plugin is on, so certificates must be generated, or security turned off (refused) |
| Image | Elastic builds it on Red Hat UBI. User `1000:0`. Patch releases arrive every 1–3 weeks on the 8.19 / 9.4 / 9.5 lines (9.5.7, 9.4.10 and 8.19.26 on 2026-12-02). Digests are on Docker Hub, which Dependabot tracks. | Amazon Linux 2023, user 1000, patch releases monthly |
| Memory | JVM: heap plus about 0.5 GiB off-heap. Usable at a 512 MiB heap (Nextcloud's CI) | the same JVM profile (the same lineage) |

**Recommendation: Elasticsearch 9.5** (`elasticsearch:9.5.7@sha256:5de5288b…464d`, re-pinned at implementation).

- Nextcloud's maintained app supports only Elasticsearch.
- OpenSearch would need a community fork stuck on 2.x, a custom image and TLS plumbing. All three break the template rules: no `build:`, upstream images only, and a maintained upstream.
- The licence is the trade-off. ELv2 limits only offering Elasticsearch as a service, not running it for yourself. The user should confirm that this is acceptable in a public templates repo (Q1).
- 9.x over 8.19: 9.x is current, both are in the app's CI, and starting on 9 means the first major we must handle is 10.

## 3. Nextcloud: setup choice and compose

### 3.1 The setting

```yaml
- key: fulltext_search
  label: Full-text search
  description: >
    Find files by their contents, not just their names. Runs a search
    server (Elasticsearch) next to Nextcloud: about 1.5 GiB more memory
    while on, plus disk for the index. New files are searchable within
    about 15 minutes; the first indexing of existing files can take hours.
  section: Search
  type: enum
  options:
    - {value: "off", label: "Off"}
    - {value: "on", label: "On"}
  default: "off"
  scope: instance
  setup: true
  # not fixed_after_start: Off/On later is a restart (§13.18)
  profiles:
    "off": []
    "on": [fts]
  applies: restart
  delivery: [{env: NEXTCLOUD_FULLTEXT_SEARCH}]
```

`sections` becomes `[Database, Files, Search]`. The Hub writes `COMPOSE_PROFILES` from both choices merged, for example `db-postgres,fts`.

### 3.2 Compose additions (all under profile `fts`)

- **New network `search: {internal: true}`**, as grafana's `mcp-trust` does. Its members are `nextcloud-search`, `nextcloud-search-init`, `nextcloud-search-indexer`, `nextcloud` and `nextcloud-cron`. `nextcloud-search` is on **`search` only**: not `default`, not `portcullis-proxy`, so it has no egress at all. On Kubernetes, an internal network gets no `portcullis.io/egress` label (§5), so the same holds there. Nextcloud's two services join `search` unprofiled. That is harmless while it is off: the network is then empty.
- **`nextcloud-search`**:
    - `image: elasticsearch:9.5.7@sha256:…`, `user: "1000:1000"` (verify; the image defaults to `1000:0`, and its files are owned by uid 1000). `cap_drop: [ALL]`, `security_opt: [no-new-privileges:true]`, `pids_limit: 512`, `mem_limit: 1g`. `read_only` stays off: ES writes its keystore into `config/` at start. A residual, documented.
    - Environment:
        - `discovery.type: single-node`, which also skips the production bootstrap checks (`vm.max_map_count`, `nofile`) that rootless Podman and Kubernetes can't set.
        - `node.store.allow_mmap: "false"`, so no `vm.max_map_count` is needed at all (niofs).
        - `ES_JAVA_OPTS: -Xms512m -Xmx512m`.
        - `xpack.security.enabled: "true"`, `xpack.security.http.ssl.enabled: "false"`, `xpack.security.transport.ssl.enabled: "false"`. Plain HTTP on an internal-only network, as the instance's PostgreSQL. Single-node allows transport without TLS.
        - `xpack.ml.enabled: "false"`, `xpack.watcher.enabled: "false"`, `ingest.geoip.downloader.enabled: "false"` (it would dial Elastic). **R7:** the disk watermarks stay on (no `cluster.routing.allocation.disk.threshold_enabled`): near a full disk Elasticsearch makes the index read-only, and the doctor's disk check warns before that.
        - `ELASTIC_PASSWORD: ${NEXTCLOUD_SEARCH_ADMIN_PASSWORD:?…}`, which bootstraps the `elastic` superuser at first start.
    - Volume `nextcloud-search-data:/usr/share/elasticsearch/data`.
    - Healthcheck with no credential on argv: `curl -s -o /dev/null -w '%{http_code}' http://127.0.0.1:9200/ | grep -qx 401`. 401 means HTTP is up and security is on; a 200 would fail the check. `start_period: 120s`.
    - `restart: unless-stopped`.
- **`nextcloud-search-init`** (a job, `restart: on-failure`):
    - It uses the same ES image (its `curl`), `depends_on: nextcloud-search: service_healthy`, the `search` network, cap_drop and no-new-privileges.
    - It runs `./templates/nextcloud/search/init.sh`, which is idempotent and runs at every start:
        - it waits for cluster health yellow;
        - it `PUT`s the role `nextcloud_fts` (cluster `monitor` and `manage_ingest_pipelines`; index `nextcloud*` with `create_index`, `manage`, `read`, `write`, `delete_index` and `view_index_metadata`);
        - it `PUT`s the user `nextcloud` with that role and the password `NEXTCLOUD_SEARCH_PASSWORD`, which keeps it in step with the env.
    - Credentials go through `curl --config -` on stdin, never argv (as `basic_cfg` in the tests).
- **`nextcloud-search-indexer`** (a long-running service, `restart: unless-stopped`):
    - It uses the Nextcloud image (the same digest as `nextcloud`, kept in lockstep), `user: "33:33"` (www-data's numeric id, so it adds no Kubernetes reason), the volume `nextcloud-data`, `depends_on` `nextcloud` and `nextcloud-search-init: service_completed_successfully`, and the `search` network only. Nextcloud's database is on `default`, so it is on `default` too.
    - `mem_limit: 1g`, `PHP_MEMORY_LIMIT: 1G`: big PDFs go through PHP as base64.
    - It runs `search/indexer.sh` (§4.3).
- **Secrets** (manifest `env`, `generate: random`): `NEXTCLOUD_SEARCH_ADMIN_PASSWORD` (only on `nextcloud-search` and `nextcloud-search-init`) and `NEXTCLOUD_SEARCH_PASSWORD` (also on `nextcloud` and the indexer). Both are generated for every instance, so turning it on later needs no new secret.
- Nothing unprofiled `depends_on` a profiled service (§13.18). `nextcloud` starts and serves files whether or not ES is up.

### 3.3 Fit per runtime

- **Docker / rootless Podman:**
    - There is no host sysctl or ulimit, thanks to the two settings above.
    - Rootless cgroup v2 memory limits apply, and the heap is set explicitly, so ES doesn't size itself from the host.
    - SELinux: the Hub labels the binds of the template's own files as usual.
    - `restart: always` under Podman is the Hub's override, unchanged.
- **Kubernetes:**
    - The services become Deployments and the job becomes a Job.
    - The named volume becomes a PVC, seeded by `hub seed` as uid 1000.
    - `mem_limit` becomes requests = limits of 1 GiB.
    - The healthcheck becomes probes, with a startupProbe from `start_period`.
    - The `search` network gets its own net label and no egress label.
    - Nothing here is refused by the translator: no root, no caps, no host paths, no ports. `validate.py --runtime` must stay `kubernetes ok` / `podman ok`, and CI checks that.
- **Multi-server:** nothing is primary-only, so the instance stays worker-placeable.

## 4. Nextcloud: apps, configuration, indexing

### 4.1 `setup.sh` (at every start, before Apache)

- **On** (`NEXTCLOUD_FULLTEXT_SEARCH=on`):
    - install or upgrade the three apps from the pinned `nextcloud-releases` tarballs (version + sha256, the same code path as `user_oidc`, factored into one `install_pinned_app`), then `occ app:enable` them;
    - choose the platform (`search_platform`), and set `files_fulltextsearch` to the defaults above, explicitly;
    - run `php /portcullis/fts-config.php`: it reads `NEXTCLOUD_SEARCH_PASSWORD` from env and writes `elastic_host = http://nextcloud:<pw>@nextcloud-search:9200` and `elastic_index = nextcloud` through `IAppConfig`, marked sensitive, so **the password is never on an occ argv**;
    - make sure `elastic_logger_enabled` and `allow_self_signed_cert` are false;
    - it never contacts ES, so a down search server can't block the start.
- **Off**: `occ app:disable` the three apps if they are installed. Unified search falls back to Nextcloud's own name search. If they were enabled before, set the app config `portcullis fts_rebuild=1`: events were missed while off, so the next On must rebuild.
- Any failure of these steps exits non-zero, as now (fail closed). An unreachable GitHub on the first On is the one case where the start fails: the same, accepted behaviour as for `user_oidc`.

### 4.2 Permission model as wired

- Nextcloud user ids are LLDAP usernames, and groups are `users_<id>` / `admin_<id>` plus Nextcloud's own groups. Both are what the index's access fields hold.
- The re-used-username caveat in `auth.notes` extends to search: the new owner of a username sees the former person's indexed files exactly as they get the files. Documented, not new.

### 4.3 Initial indexing and rebuilds (`nextcloud-search-indexer`)

`search/indexer.sh` runs a loop that never blocks the Hub's start (it isn't a job, so the start's `healthy` step only needs it running). **R3:** it only invokes Nextcloud's own commands; its own logic is when to call them:

1. Wait until Nextcloud is installed, out of maintenance and has no pending DB upgrade (as `cron.sh`), and the apps are enabled.
2. Decide whether a rebuild is due: `fts_rebuild=1` (set by `setup.sh` after Off), **or** the ES index `nextcloud` is missing. The one check it makes itself is that existence check: `HEAD http://nextcloud-search:9200/nextcloud` with the `nextcloud` credential from env, given to curl on stdin (`--config -`), never argv. It catches a wiped volume, a restore (R5: the volume is restored empty), and an ES major rebuild (§8). If so, run `occ fulltextsearch:reset`, clear the flag and `fts_initial_done`, and continue.
3. If `fts_initial_done` isn't set: run `occ fulltextsearch:index` (output to the log, one line per account; the indexer's log is the progress, R6). It is incremental, so a restart mid-run resumes. When it completes, write `fts_initial_done=<UTC>` in app config.
4. Sleep 10 min and go back to 2. This catches a lost index while running. Ongoing updates stay with `cron.php`'s job (R3), and the framework's runner lock keeps the two from overlapping (a pass refused by the lock is retried at the next round).

Why not `occ fulltextsearch:live`: it draws an interactive panel and would hold the runner lock for good. The 12-minute queue is acceptable for home use (Q4).

### 4.4 Settings hook

Nothing changes in `apply-settings.php`. Per-file size, PDF and Office switches could become live settings later (follow-up), delivered through the same hook.

## 5. Hub UX: resource warning

- Today the setup form warns only against the manifest's `resources.min_memory_mib`.
- **Addition (Hub + contract §13.18):** for each value of a `profiles` option, the Hub computes the **memory its profiles add**: the sum of `mem_limit` of the services only that value's profiles start (here 2 GiB: ES 1 GiB and the indexer 1 GiB; at idle about 1.2 GiB). It shows this next to the choice in both the setup form and Settings, for example: "On adds up to 2 GiB of memory (nextcloud-search, nextcloud-search-indexer)."
- When the host's memory minus what's already in use (the usage page's figures) is less than that, it shows the existing amber `setup-warn`. It never blocks, as today.
- On Kubernetes it uses the requests. It needs no new manifest field, and it works for the database choices too (MariaDB vs PostgreSQL).
- Turning it on in Settings shows the same line and the usual "applies on restart" confirmation. The description says the first indexing takes a while.
- Status: the instance page lists the three services. While the first indexing runs, the indexer's log is the progress (R6). An "Indexing: N of M accounts" badge is a follow-up.
- **R9:** the size is fixed (no "Search memory" setting); the hint is the only memory UI.
- Docs (portcullis-docs app page, generated): what's indexed, the delay, the memory, how to rebuild (restart, or delete the search volume), and the ELv2 note.

## 6. Backups, restore, Dependabot

- **Backups (R5):** the manifest lists the index volume as derived:

    ```yaml
    # manifest.yaml
    derived_volumes: [nextcloud-search-data]
    ```

    - **Field:** `derived_volumes` is a list of compose volume keys whose contents the app rebuilds by itself. Rules (the Hub's manifest validation and `tests/validate.py`, the same messages): each entry is a volume key of `compose.yml`'s top-level `volumes:` ("derived_volumes: <v> is not a volume of compose.yml"), not `external` ("derived_volumes: <v> is external: the instance doesn't own it"), listed once ("derived_volumes: <v> is listed twice").
    - **Backups** (every reason: manual, delete, restore, move, scheduled, core) skip a derived volume: no `volumes/<key>.tar`, no `MANIFEST.json` `volumes` entry, no `volume:<key>` progress step. Archives stay the same format.
    - **Restore, same instance:** a derived volume is emptied, as any volume an archive lacks is, but without the "is not in the archive" warning. **New id:** compose creates it empty. The app rebuilds it (here: the indexer's missing-index check, §4.3).
- After Off, the volume stays (§13.18: a choice never drops data). It is never in archives. Removing it is by hand (`docker volume rm`), and the docs say so.
- No ES snapshot API is used.
- **Dependabot:**
    - `elasticsearch` is tracked in `/nextcloud`. Majors are ignored until DBU ships, then they are manual PRs (§8). Minors and patches are auto-merged once Test Apps passes; the app's CI covers 9.x minors with the 9 client.
    - The three Nextcloud apps aren't images, so Dependabot can't see them. A new `tests/apps/nextcloud.sh` check compares each pinned app's `info.xml` `max-version` with the image's major and fails a Nextcloud major bump that forgot them. A weekly check (`craft-releases.sh`-style) opens an issue when a newer patch of the three exists for our major.
- **Images in lockstep:** `nextcloud-search-indexer` joins `nextcloud` / `nextcloud-cron` in the "same image" rule, and `validate.py` gains that pair.

## 7. Tests

### 7.1 Nextcloud (`tests/apps/nextcloud.sh`, CI "Test Apps")

A new block runs with `NEXTCLOUD_FULLTEXT_SEARCH=on COMPOSE_PROFILES=db-postgres,fts` after the default run. It reuses the existing helpers: `nc_sql` user_oidc accounts, `mint_in` app passwords and `dav_put`.

1. **Wiring:**
    - `nextcloud-search` is only on `search`, and `search` is internal;
    - no Traefik label;
    - from `nextcloud`, `http://nextcloud-search:9200/` without credentials is **401**;
    - from a container on `portcullis-proxy` or the instance's `default` network the name doesn't resolve or the connection fails;
    - from `nextcloud-search`, an outbound connection (to `1.1.1.1:443`, connect only, never port 25) fails;
    - neither password appears in `docker logs` of any service, nor in `ps` inside `nextcloud`.
2. **Least privilege:** with the `nextcloud` credential, `GET /_security/user` is 403 and `PUT /other-index` is 403.
3. **Index and find by content:**
    - alice (user_oidc) uploads `quokka-<rand>.txt` with a unique word `zyxwvut<rand>` and a small PDF with another word (fixture in `tests/apps/fixtures/`, so the attachment pipeline is proven);
    - carol is in group `users_nextcloud` and bob is not;
    - alice shares the txt with carol through OCS, using her app password;
    - wait for the indexer's `fts_initial_done`, run `occ fulltextsearch:index`, then refresh.
    - Then, through the **real user path**, `GET /ocs/v2.php/search/providers/fulltextsearch/search?term=…` with each person's own app password:
        - alice finds both files, by content, with a snippet;
        - carol finds the shared txt and **not** the PDF;
        - bob finds **nothing**: no entry, no title, no snippet.
    - The same checks also go through `occ fulltextsearch:search <user> <term>`.
4. **Revocation:** alice deletes the share, and carol's search no longer returns it, even before the next queue drain (the second layer).
5. **Off→On:**
    - restart with Off: the apps are disabled, unified search has no `fulltextsearch` provider, and the ES container is not running (drift `inactive_service_running` is absent);
    - upload a new file while Off, then restart with On: the indexer rebuilds and the new file is found.
6. **Lost index (also what a restore does, R5):** remove the `nextcloud-search-data` volume and restart. The index is rebuilt and the file is found again.
7. **Pins:** the three apps' `info.xml` max-version equals the image major, and the sha256 matches.

Runtime variants: CI's rootless-Podman and k3s app jobs run step 3 (find and not-find) with `fts` on. Static checks: `validate.py --runtime` stays ok on both.

### 7.2 OxiCloud (`tests/apps/oxicloud.sh`)

- Two people with drives: alice uploads a txt and a PDF with unique words.
- `GET /api/search?query=<word>` as alice returns the files with `meta.via == "content"`. As bob, it returns no items and `total` 0.
- After alice shares the txt with bob, bob finds it, and only it.
- No switch (R8): the compose doesn't set `OXICLOUD_ENABLE_CONTENT_SEARCH` (upstream's default, on), and the test checks that.

## 8. Fit with the DB-upgrade design (DBU)

DBU offers two ways across an Elasticsearch major:

- `method: snapshot_stepwise`: a snapshot repository volume, green health with `number_of_replicas: 0`, one hop per major from the last minor;
- **`method: rebuild`**: what ai-chat's Meilisearch uses. The volume is emptied (it is in the backup), and the app rebuilds the index, checked by a `db_upgraded` hook.

Nextcloud's index is derived (the files and Nextcloud's database are the truth), so this design declares **`rebuild`**:

```yaml
databases:
  - service: nextcloud-search
    engine: elasticsearch
    major: 9
    volume: nextcloud-search-data
    data_path: /usr/share/elasticsearch/data
    runs_with: [9]
    upgrade_from: [8]            # trivially true for rebuild: the old data is discarded
    method: rebuild
    credentials: {user_env: …, password_env: NEXTCLOUD_SEARCH_ADMIN_PASSWORD}   # DBU's probe (GET /, _nodes)
    clients: [nextcloud-search-init]   # same image, lockstep
    verify:
      - hook: fts-check          # when: [db_upgraded]: the index exists and occ fulltextsearch:check passes
```

- With `rebuild` there is no snapshot volume, no green requirement (a single node with the app's default replicas stays yellow; that is fine), no deprecation preflight and no stepwise hops.
- After the bump, the indexer's missing-index probe (§4.3) runs `fulltextsearch:reset` and the full index by itself. `fts-check` only confirms that the index exists and that the platform answers. It doesn't wait for the full index, which can take hours. The guided flow should say "search will be rebuilt", not "migrated".
- DBU's preflight should also check that the pinned `fulltextsearch_elasticsearch` release supports the target major (its vendored clients). DBU's validator gets `fulltextsearch_elasticsearch`'s supported majors from this template's notes, or a small table.
- The block is declared only for the `fts` profile's service. DBU must skip a `databases:` entry whose service the instance's choices leave off (question for DBU, raised in Q9).
- **Dependabot:** DBU turns database majors into manual PRs instead of ignores. The `elasticsearch` major follows that rule (a `major-update` PR, merged by hand, then the guided rebuild). Until DBU ships, `elasticsearch` majors are ignored like the databases' today.

## 9. OxiCloud changes

- **No setting (R8):** content search stays on, upstream's default. There is no setup choice and no RAM warning: it costs about 64 MiB and no service.
- `auth.notes` and `long_description`: the content search, what's indexed, the limits, permissions, and that the index lives in the storage volume, is backed up with it, and rebuilds itself if deleted. (It is not a separate volume, so `derived_volumes` doesn't apply.)
- Dependabot: nothing new. An OxiCloud minor may change the index schema; OxiCloud reseeds the index itself.
- The test in §7.2.

## 10. Risks

- **ELv2 licence** on an image we point people to (Q1). Mitigation: the docs say so, and OpenSearch stays a follow-up if Nextcloud's app ever supports it.
- **The app pins are tied to the Nextcloud major.** A Nextcloud bump without the three app bumps disables search on upgrade. Mitigation: the CI check (§6).
- **Memory:**
    - ES at a 512 MiB heap can trip circuit breakers on large PDFs at ingest. Mitigation: those files fail alone (logged, retried at the error reset), and the 20 MB cap stays.
    - A heap knob is a follow-up (Q8).
    - Hosts under 4 GiB should keep it off, and the warning (§5) says so.
- **Indexing time and load:** the first index of a large instance can take hours and hits the CPU and the database. It never blocks the start, and it resumes after restarts.
- **Index-lag window:** a new share shows up in the sharee's results only after the next queue drain (12–17 min). Removal is immediate through the second layer.
- **GitHub reachability** on the first On (app download). This is the same as `user_oidc`.
- **`read_only` off on ES**, and the image's UBI base adds OS packages to scan. Elastic patches often, and minors and patches are auto-merged.
- **Community upstreams** (the OpenSearch fork, the PostgreSQL platform) are not used, so there is no single-maintainer risk in the chosen path.

## 11. Rough size

| Part | Size |
|---|---|
| templates: nextcloud manifest/compose, `setup.sh` app helper + FTS block, `fts-config.php`, `search/init.sh`, `search/indexer.sh`, Dependabot, validate.py lockstep pair | M (≈ 1.5–2 days) |
| templates: `nextcloud.sh` FTS block (§7.1) + fixtures, Podman/k3s runs | M (≈ 1.5 days, mostly CI time) |
| templates: oxicloud setting + notes + `oxicloud.sh` search test | S (≈ 0.5 day) |
| Hub: per-choice memory hint in setup form and Settings, contract §13.18 text | S (≈ 0.5–1 day) |
| docs: app pages regenerated, a search section, the ELv2 note | S |
| DBU: the `databases:` entry + `fts-check` hook (§8), once DBU's contract lands | S, in DBU's Elasticsearch plan |

Total about 4–5 days, with merge order docs → templates → Hub (the Hub hint is independent and can go first).

## 12. Questions for the user (answered: see Rulings)

- **Q1.** Is Elasticsearch's ELv2 image acceptable in the public templates repo, given that OpenSearch isn't supported by Nextcloud's app?
- **Q2.** Should the search volume be backed up (restores search at once, bigger archives), or marked derived and skipped (smaller archives, a rebuild after a restore; needs a new manifest field)?
- **Q3.** Should `fulltextsearch_postgresql` (no extra service and no JVM, but new and with one maintainer) be offered as a third value, "On (light, PostgreSQL only)", now, later, or never?
- **Q4.** Is about 15 minutes until a new file is searchable acceptable, or should a live indexer be run (faster, but it holds the runner lock and adds a service to watch)?
- **Q5.** Should the Hub show indexing progress (a new status contract), or are logs and docs enough for now?
- **Q6.** Should ES's disk watermarks be turned off and the doctor's disk check relied on, or should they stay on (the index goes read-only when the disk is nearly full)?
- **Q7.** OxiCloud: should a "Search file contents" setting be added (default on, as upstream), or should it be left always on and just documented and tested?
- **Q8.** Should a 512 MiB heap / 1 GiB limit be the fixed size, or should a "Search memory" setting (for example 1, 2 or 4 GiB) be offered from the start?
- **Q9.** DBU has Elasticsearch as its last plan, built against a fixture. Should Nextcloud's search ship before DBU, with majors ignored until then, or wait for DBU? And should DBU's `databases:` entries be allowed on profiled services that may be off? That question is for DBU.
