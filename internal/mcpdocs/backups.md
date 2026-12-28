# Backups

`./portcullis backup` makes a **consistent** backup while everything keeps
running (the one exception: the wired [mail provider](../setup/mail.md),
stopped while its store is copied). `--offsite` also uploads it, encrypted, to a
[restic](https://restic.net) repository on another machine or in object
storage. `./portcullis backup verify` proves that a backup can be restored, and
`./portcullis restore` puts one back, on the same host or on a new one.

!!! danger "A backup is the keys to everything"
    A backup contains `secrets/`, which holds the Vault **root token and unseal
    key**, plus `.env` with every password. Whoever has a backup can decrypt
    the CA and impersonate any user. For off-host copies, that also takes
    `BACKUP_PASSWORD`. The Keycloak database in it also holds every
    authenticator app's secret: whoever has it can generate codes.

    - Local backups are mode `0700`.
    - Off-host copies are only as safe as `BACKUP_PASSWORD`.

!!! warning "Store `BACKUP_PASSWORD` offline"
    `./portcullis init` generates `BACKUP_PASSWORD`. Keep a copy in a password
    manager or on paper in a safe, not only in `.env`. If the host is lost,
    `.env` is lost with it, and the off-host backups are useless without the
    password. Never rotate it: existing snapshots are encrypted with it.

## What is backed up, and how

| Piece | How | Why this way |
|-------|-----|--------------|
| Vault (the internal certificate authority's keys, issued YubiKey and browser certificate records, CRLs, AppRole) | Raft snapshot (`sys/storage/raft/snapshot`, root token) → `vault.snap` | Consistent point-in-time copy without stopping Vault |
| Keycloak database | `pg_dump -Fc` → `postgres.dump` | A raw copy of a running Postgres data directory is not consistent. It also holds every [authenticator app](auth-policies.md#authenticator-app)'s secret: whoever has it can generate codes (Keycloak keeps the secrets in clear, because it must compute the codes; restic's off-host encryption is the protection) |
| LLDAP (`lldap_data`) | Files, with every SQLite database copied through SQLite's online backup API → `lldap_data.tar.gz` | Consistent while LLDAP runs. Keeps `private_key` (password hashing) |
| Hub state (`hub_data`), ACME account and certs (`traefik_acme`), the AI access log (`mcp_gate_data`), group-gate's opened log (`group_gate_data`, part of everyone's [sign-in history](auth-policies.md#sign-in-history), kept a year by default) | Same → `hub_data.tar.gz`, `traefik_acme.tar.gz`, `mcp_gate_data.tar.gz`, `group_gate_data.tar.gz` (restored owned `10003:10001`) | `hub_data` includes the AI model provider keys in clear (`ai/provider-secrets.json`) and the AI app credentials encrypted to the gate's key, which is in `secrets/mcp-gate/` (lose that key and every AI resource answers `503` until the app credentials are dropped: [AI support residuals](ai.md#residuals)) |
| `.env`, `certs/`, `secrets/`, `config/`, `keycloak/realm-export.json`, `headscale/config.yaml`, `docker-compose.override.yml` | Copied | Except `secrets/domains/last-public-ipv4` / `-ipv6`, the host's last detected public addresses ([public IP detection](hardening.md#public-ip-detection)), and `secrets/domains/relax/acme-relax.env`, a pending ACME flip's settle point ([Certificates → Switching](../setup/certificates.md#switching)): never archived; a restore deletes the addresses and keeps a live settle point |
| The VPN ([VPN-only access](vpn.md)) | `secrets/wg/` (the built-in VPN's key `people.key`) is in `secrets/`; the built-in devices, provider wiring and static assignments are in `hub_data` (the Hub's state). `vpn_doc` (`vpn.json`) and `wg_data` (`wg`'s `status.json`, status only) are **not** backed up | The Hub rewrites `vpn.json` from its state after a restore, and `wg` rewrites its status every 10 s. Restoring the key keeps every built-in device's configuration working |
| **Mail** ([Mail server](../setup/mail.md), only with the mail slot open) | The wired provider's store (its instance volumes) through a **Hub instance backup** of that instance (reason `core`), made first and waited for: the instance is stopped for the copy and started again (in void mode, or left stopped, while a void is owed or it is held). Its archive lives among the Hub's instance backups in `hub_data`, so `hub_data.tar.gz` holds it, and `MANIFEST.json` names it (`mail_provider_archive`). `mail_tls` (the mail certificate) and `mail_acme` (its ACME account and the TLSA next key) online. `mail_provider_slot` (the provider's secrets and gate files) is **never** backed up | The provider's store may have no online backup, so the instance is stopped for the copy: **the one exception to "nothing is stopped"**; other servers retry while port 25 is closed. A failed provider backup fails the whole backup (it would miss the mailboxes). With the slot open and nothing wired there is nothing to copy. Mail passwords come back in the store but are voided by every restore ([below](#restore)) |
| **File-share credentials (`hub_secrets`)** | **Never backed up** | Hashes are voided by every restore ([File Sharing](file-sharing.md#restores)) |
| `MANIFEST.json` | Format, time, core version, Hub and Keycloak images, sha256 of every file | `verify` and `restore` refuse a backup whose files changed |

A backup is built in `backups/<timestamp>.partial/` and renamed to
`backups/<timestamp>/` when it is complete. The newest `BACKUP_KEEP_LOCAL`
(default 7) local backups are kept. `./portcullis upgrade` makes one first.

App data in Hub-managed apps (their own `portcullis_*` volumes) is **not** part
of the core backup.
Back those up per app instance in the Hub (**instance backups**): the Hub's
**Backups** tab (per instance) can back up, restore and delete instances
([Hub Management](hub.md#instance-backups)). An instance backup archives:

- the instance's Docker volumes (via helper containers, with owner uid/gid preserved), except the volumes its template marks as **derived** (`derived_volumes`, e.g. Nextcloud's search index): the app rebuilds them, so a backup skips them and a restore leaves them empty
- its state, settings, `.env` (including generated secrets), custom override and published policy
- its AI state (`config/ai.json`: which companions are on, their modes, an AI page's provider selection). Never an AI credential: model provider variables are blanked in the archived `.env` and rewritten from the Hub's store on restore, and every restore revokes the app's earlier AI credentials (`revoke_all`) before its companions are used again. The app's own data can still carry what the app keeps there: Home Assistant's `/config` holds the hook user's token, rotated at the next container start after a restore

**File-share credentials are never in instance backups:** the `hub_secrets` volume is external to the instance's project, so it is never archived, replaced or removed by a backup, restore or delete of the instance. An instance restore voids every active credential (`reason: restore`): people create new ones on My apps. See [File Sharing](file-sharing.md#restores).

These are stored in `<hub data>/backups/<instance-id>/<UTC timestamp>.tar`
(sha256-checksummed). The Hub also takes an automatic backup before every
instance restore and delete, and before every [app update](hub.md#updates)
(reason `update`) and database upgrade (reason `db_upgrade`). Instance backups live in `hub_data`, so the **core
backup** (and `--offsite`) includes every instance backup taken so far. They
hold app secrets in clear: protect them like the rest of the backup. Only
[scheduled](#scheduled-instance-backups) archives are ever pruned; the others
are kept until you delete them.

### Deleting without a backup, and deleting a backup

- **Delete without a backup.** On an instance's **Delete** tab, tick
  **Delete without a backup** (off by default) before typing the instance id.
  No archive is written: once the delete has removed the volumes, the data is
  gone for good and nothing can restore it. The audit log records the choice
  (`instance.delete`, detail `backup=none no_backup=true`). Only an
  administrator in the browser can do this: an AI's `delete_instance` always
  takes a backup first. If such a delete stops part-way, only an
  administrator can finish it: tick **Continue without a backup** on the
  Delete tab (a plain retry, and the AI's `delete_instance`, are refused).
- **Delete a backup.** In a **Backups** list (an instance's tab, or the Hub's
  [Backups tab](hub.md#backups-tab)), **Delete…** on an archive, type the archive name, then
  **Delete this backup**: that removes the archive from `<hub data>/backups/` for good (audited
  `instance.backup_delete`). The Hub refuses while any operation of its
  instance or a restore from it is running, and while it is still needed: the backup of an
  unfinished delete, the pre-restore backup of an unfinished restore, a
  running move's archive, or the one a pending core restore names. Copies
  already in core backups (and `--offsite`) are not touched. Archives of a
  deleted instance may be the only copy of its data: the list marks them
  **deleted**. The AI channel has no tool for this.

An instance backup can be restored into the same instance (replacing its data)
or into a **new instance id** (creating a copy). See [integration contracts
§11.5](../guides/integration-contracts.md#115-backups).

### Instances on worker servers

An instance on a [worker server](servers.md) is backed up the same way: the
agent copies its volumes out through a helper container on the worker, and
the archive streams over the tunnel into the primary's
`<hub data>/backups/<instance-id>/`, so the core backup and `--offsite`
cover it like any other. A restore streams it back. A **move** is a backup
on the source (reason `move`) and a restore on the target. The worker's own
state (its identity, the bundles the Hub sent) is never backed up: a re-join
creates a new identity and the Hub renders the apps again.

While the primary is down, nothing backs up a worker's apps.

### Scheduled instance backups

Each server, the primary included, has a **Scheduled backups** setting in
the Hub (Settings → Servers → *Settings*; MCP `set_backup_schedule`):

- **off** (the default), **daily** at an hour, or **weekly** on a weekday
  at an hour, in the Hub's time zone (`TZ`);
- at the slot, each enabled instance on that server is backed up in turn,
  with reason `scheduled`, under the usual consistency rule (each app stops
  briefly);
- the **3 newest scheduled archives** per instance are kept; manual, move,
  pre-restore, pre-delete, update and database-upgrade archives are never
  pruned;
- a server that isn't ready is skipped, with a note on each of its
  instances' last operation ("scheduled backup skipped: server NAS is
  offline").

This complements the core backup timer ([below](#schedule-systemd-timer)),
which copies `hub_data` and therefore the archives. The doctor warns
(`server_no_recent_backup`) about an enabled instance on a worker without an
archive in 14 days.

### Shared folders and host paths

**Neither backup copies the files in a [shared folder](hub.md#shared-folders)
or in any host path an app mounts** (`/srv/media`, a photo library, …).
Instance backups copy Docker volumes only, and the core backup copies the
core's own volumes and files. Back those directories up with your own host
tools (restic, borg, ZFS or Btrfs snapshots, a NAS job).

What the backups do hold:

- **Folder definitions** (name, path, gid, the gids ever allocated) are in
  the Hub's `state.yaml`, so in the core backup. An instance backup keeps the
  instance's settings, `folder:<id>` values included. Restoring it where
  that folder doesn't exist clears those values with a warning ("setting <k>
  named shared folder <id>, which doesn't exist; cleared"); restoring into a
  new instance id warns about the folders the copy now uses.
- **Permissions snapshots.** Every folder apply first saves a snapshot of
  the permissions it is about to change (path, inode, owner, group, mode and
  ACLs of each entry, not the contents) in
  `<hub data>/folder-snapshots/<folder>/<UTC timestamp>.ndjson.gz` with a
  `.sha256` next to it (files `0600`); the last 3 per folder are kept, plus
  the one Undo needs. They are what **Undo last fix** restores, and they are
  in `hub_data`, so in the core backup. An undo saves a safety copy of what
  it rewrote the same way, but an undo itself can't be undone.

A permissions snapshot only undoes a permissions fix on the same folder: it
records inodes, so it doesn't apply to files restored from another backup.

!!! note "First backup on a fresh host"
    On a host without the `portcullis-pyhelper` image (a fresh install before the first `portcullis up`, or after `docker image rm`), `./portcullis backup` builds it first (needs network access to Docker Hub). Its snapshot and LLDAP-count helpers mount each volume at `/vol`, a path the pyhelper image doesn't have, so an empty named volume is never given the helper image's mountpoint owner.

```bash
./portcullis backup            # local backup
./portcullis backup --list     # local backups
```

## Off-host backups (restic)

Configure the repository in `.env`:

```bash
# Any restic backend the container can reach: s3:, b2:, azure:, gs:, rest:,
# or a local path (e.g. an NFS / USB mount).
BACKUP_REPOSITORY=s3:https://s3.eu-central-1.amazonaws.com/my-bucket/portcullis
# BACKUP_PASSWORD is generated by ./portcullis init: copy it somewhere offline.

# Provider credentials (restic's variable names). BACKUP_<NAME> wins over
# <NAME>, so BACKUP_AWS_* can differ from the AWS_* used for Route53 / ACME.
BACKUP_AWS_ACCESS_KEY_ID=...
BACKUP_AWS_SECRET_ACCESS_KEY=...
# B2_ACCOUNT_ID / B2_ACCOUNT_KEY, AZURE_ACCOUNT_NAME / AZURE_ACCOUNT_KEY,
# GOOGLE_PROJECT_ID, RESTIC_REST_USERNAME / RESTIC_REST_PASSWORD, ...

# Retention applied after every upload (restic forget --prune).
BACKUP_KEEP_DAILY=7
BACKUP_KEEP_WEEKLY=4
BACKUP_KEEP_MONTHLY=6
```

```bash
./portcullis backup --offsite                 # local backup, then upload + retention
./portcullis backup --list --offsite          # restic snapshots
./portcullis backup --list --offsite --json   # restic's JSON
```

How the upload runs:

- **Container.** restic runs in its fully qualified, pinned image
  (`BACKUP_RESTIC_IMAGE` in the core repo's `scripts/lib/backup.sh`) as your
  user, with a read-only root filesystem and no capabilities.
- **Secrets.** The repository password and the provider credentials are passed
  to the container by variable name, never on a command line.
- **Snapshots.** The first upload initialises the repository. Every snapshot
  has host `portcullis`, tag `portcullis` and path `/portcullis-backup`, so all
  runs form one deduplicated, incremental series.

`sftp:` and `rclone:` repositories are not supported: the container has
neither SSH keys nor rclone. Use `rest:` with
[rest-server](https://github.com/restic/rest-server) instead.

## Verify

```bash
./portcullis backup verify                    # off-host: latest snapshot
./portcullis backup verify --snapshot 1a2b3c4d
./portcullis backup verify --local            # newest local backup (or --local DIR)
```

Off-host verification first runs `restic check`, reading
`BACKUP_VERIFY_READ_DATA` (default `10%`) of the pack data. Then it restores
the snapshot into a temporary directory and checks it like a local backup:

- every file matches `MANIFEST.json`, and `.env`, the root token and the unseal key are present
- `vault.snap` is a raft snapshot (`meta.json`, `state.bin`, its `SHA256SUMS`)
- `postgres.dump` restores into a throwaway Postgres container (no network) and contains the Keycloak realms
- the LLDAP database opens, passes `integrity_check` and has users
- every volume archive is readable
- with a mail provider in the backup: the provider's instance archive `MANIFEST.json` names (`mail_provider_archive`) is inside `hub_data.tar.gz` and readable

The command exits non-zero if anything fails. Run it regularly, e.g. weekly: a
backup that was never restored is a hope, not a backup.

## Schedule (systemd timer)

The backup has to drive Docker on the host (`docker exec`, throwaway
containers), so it runs from a **systemd timer**, not from a container. A
scheduler container would need the Docker socket, which only the socket
proxies may mount ([contract §6](../guides/integration-contracts.md#6-engine-access)).

```bash
./portcullis backup schedule --systemd --output /tmp/units
sudo install -m 0644 /tmp/units/portcullis-backup.service /tmp/units/portcullis-backup.timer /etc/systemd/system/
sudo systemctl daemon-reload && sudo systemctl enable --now portcullis-backup.timer
sudo systemctl start portcullis-backup.service    # once now; journalctl -u portcullis-backup
```

Under [rootless Podman](rootless-podman.md) the units are **user** units for
the operator's own systemd manager (they need `podman.socket` and run while
nobody is logged in thanks to lingering), and no `sudo` is involved:

```bash
./portcullis backup schedule --systemd --output ~/.config/systemd/user
systemctl --user daemon-reload && systemctl --user enable --now portcullis-backup.timer
systemctl --user start portcullis-backup.service  # once now; journalctl --user -u portcullis-backup
```

What the service does:

- **What it runs.** `portcullis backup --offsite` (just `backup` while
  `BACKUP_REPOSITORY` is unset), then `portcullis status --textfile`.
- **When.** Daily at 03:15, plus up to 30 minutes of random delay, catching up
  after downtime. Change it with `--on-calendar SPEC`.
- **As whom.** The user who generated the units. That user must be allowed to
  run `docker` (under Podman: the operator, through its user manager).
- **Metrics.** Both commands publish metrics for the
  [monitoring profile](monitoring.md), which alerts when the last successful
  local or off-host backup is older than 36 hours.

## Restore

```bash
./portcullis restore --list                     # local backups
./portcullis restore --list --offsite           # restic snapshots
./portcullis restore backups/20261031-031500    # a local backup
./portcullis restore --from-offsite             # latest off-host snapshot
./portcullis restore --from-offsite 1a2b3c4d    # a specific one
```

The restore first checks the backup's checksums. Before anything changes, it
stops the Hub (so nothing can start a file-sharing app again) and takes down
every app project with a container mounting `hub_secrets` and, with the mail
slot open, the wired mail provider and every project with a container
mounting its slot volume or the mail certificate (`compose down`, volumes
kept; "Taking down the mail provider (volumes kept; the Hub restores it):
…"); a failure there, or a container left, aborts the restore with
nothing restored and starts the Hub again (if that start fails, the message
says so). It saves the current `.env`, `secrets/` and `certs/` to
`backups/pre-restore-<timestamp>/`. Then it stops Portcullis and:

1. Restores `.env`, `certs/` and the config files. An existing `config/` repo is left alone. `CONTAINER_RUNTIME` and `PORTCULLIS_ENGINE_SOCKET` keep the host's values, never the backup's ([below](#moving-between-runtimes)).
2. **Empties `hub_secrets`.** The file-sharing apps are already down (above). The `hub_secrets` volume is removed and re-created with its labels and ownership (`10001:10001 0700`). After the restore the Hub voids every file-share password (reason `restore`, audited `credential.void_restore` per instance with the count): people create new ones on [My apps](hub.md#my-apps). The Hub starts again with the core, but never starts the apps taken down: the restore lists them, their drift shows them not running, and an admin starts each one again from the Hub. See [File Sharing](file-sharing.md#restores).
3. Recreates the Postgres and Vault volumes, and `pg_restore`s the Keycloak database into the fresh Postgres.
4. Initialises the fresh Vault with throwaway keys, then force-restores the raft snapshot, which brings back the original keyring. It installs the backed-up `secrets/` (deleting `secrets/domains/last-public-ipv*`, which belong to the old host; a live `acme-relax.env` is kept: it describes DNS caches, which a restore doesn't change) and recreates Vault, which auto-unseals with the **original** unseal key.
5. Restores the LLDAP, Hub and ACME volumes (and the other backed-up volumes). Then it deletes group-gate's CRL order state (`crl-order.json` in `group_gate_data`; on Kubernetes in group-gate's volume, or in each HA replica's): the restored Vault numbers its revocation lists from the snapshot again, and the kept order would refuse them as rolled back. A restore starts that order fresh ([Certificates](../setup/certificates.md#revocation)). Every volume is tried; a deletion that fails is a warning naming the volume or claim and its manual removal, and the restore goes on. Until the file is deleted, group-gate may refuse the restored lists ("older CRL number" in its log) and certificates may not count. The warning prints the exact command: run that one. group-gate's image is the Rust binary alone (no shell, no `rm`), so nothing is run inside group-gate: the command deletes the file from the volume with a throwaway helper (the CLI's pinned helper image, as group-gate's uid `10003` and group `10001`, no network, no capabilities), then restarts group-gate:

   - Docker / Podman: `docker run --rm --network none --user 10003:10001 --cap-drop ALL -v portcullis_group_gate_data:/data <helper image> rm -f /data/crl-order.json /data/crl-order.json.tmp && docker restart portcullis-group-gate-1` (`podman` the same way);
   - Kubernetes: a helper pod on the claim, like the one restore uses (restricted, no network, the volume's owner, the claim at `/vol`, the command `rm -f /vol/crl-order.json /vol/crl-order.json.tmp`), created from stdin with `kubectl --context <ctx> -n <namespace> create -f -`, waited for until it has `Succeeded`, then deleted; then `kubectl … rollout restart deploy/group-gate`. With HA, the same for each failed claim `data-group-gate-<n>`, then `kubectl … delete pod group-gate-<n>`. The pod's JSON is long; copy it from the warning.
6. **Checks LLDAP before Keycloak starts.** Keycloak deletes its copy of an LDAP
   user — passkeys included — as soon as a lookup (a sign-in attempt, the Hub's
   cleanup) doesn't find the user in LLDAP. If LLDAP has no users besides
   `admin` and `portcullis-hub` (or no user database at all, e.g. a backup
   without `lldap_data.tar.gz` on a new host) while the restored Keycloak
   database has users, the restore **stops here**: Postgres and Vault are up,
   nothing else is started. Restore a backup that includes LLDAP, or, if the
   users really are gone, re-run with `--allow-empty-lldap`.
7. Builds the local images on both runtimes (Docker and rootless Podman), then runs `vault init`, which refreshes the enroll AppRole secret and the metrics token. Everything is started and the restore waits for Vault, Postgres, LLDAP and Keycloak.
8. **Mail** (only when the backup names a provider archive): the provider's slot volume `mail_provider_slot` is emptied with `hub_secrets` (step 2), so the provider's gate stays closed. **Before the rest of the stack starts**, the restore writes a hold into `hub_data` (`mail-restore-pending`, the archive's name and a newline), starts the Hub alone, and runs `hub mail restore` with that archive, waiting for the Hub's operation to end: the Hub restores the provider instance from the archive (whether its volumes exist or not: the whole server goes back to the backup) and voids every mail password before the provider serves again; people see "reset by a restore". Only then does it start the rest. While the hold exists the Hub never starts the provider. With the slot closed here the restore warns "The backup holds a mail provider (&lt;archive&gt;) but the mail slot is closed here: ./portcullis mail enable --provider none, then restore it from the Hub." If the provider's restore fails, the hold stays, the rest still starts, and the restore's last lines say "Restore finished, but the mail provider was NOT restored from its archive." and "the mail provider couldn't be restored from its archive (its mailboxes are NOT back yet; the Hub holds it): fix the cause and run ./portcullis restore again, or lift the hold with ./portcullis mail restore-hold clear (the provider then starts on what its volumes hold)" (exit 1). A failed `hub mail restore` may be retried with the same archive. `./portcullis mail restore-hold clear` (type `clear`, or `--yes`; logged) lifts the hold without starting the provider: its Mail tab's **Retry** starts it, through a void. A Hub that starts and finds the provider running while the hold exists takes it down at once. The restore ends saying "The mail provider (&lt;project&gt;) was taken down for the restore: the Hub starts it again only after restoring it from the backup (above); else from its instance page." See [Mail operations](mail.md#backups-and-restores).

Use `--yes` to skip the confirmation.

!!! warning "Re-remove authenticator apps and passkeys reported lost"
    Restoring an older backup brings back the authenticator apps and
    passkeys removed since the backup was taken, so a lost phone or key
    works again. The restore's last line says so. After a restore, remove
    again every authenticator app and passkey reported lost after the
    backup's date (People → person → Sign-in; the Hub's audit is restored to
    the same point, so it can't tell you which).

!!! warning "Restore LLDAP before Keycloak runs"
    Never start the stack with an empty or wrong LLDAP database over a Keycloak
    database that has users: every user's Keycloak copy and passkeys go at the
    next sign-in attempt. `restore` checks this; the Hub's stale-record cleanup
    pauses itself when LLDAP looks wrong ([Hub](hub.md#stale-keycloak-records-admins-only)).

### On a new host

```bash
git clone https://github.com/porelli/portcullis.git && cd portcullis
export BACKUP_REPOSITORY=s3:https://...  BACKUP_PASSWORD='<from your offline copy>'
export AWS_ACCESS_KEY_ID=... AWS_SECRET_ACCESS_KEY=...   # the provider credentials
./portcullis restore --from-offsite
```

`.env` comes from the backup. Then point DNS at the new host. The ACME
certificate is restored too, so Traefik doesn't have to re-issue it.

`restore --from-offsite` without an `.env` detects the runtime as `init`
does, before its first engine call, and writes it into the restored `.env`.
On a Podman host where a Docker engine also answers, export
`CONTAINER_RUNTIME=podman` first. A directory restore needs `init` first.

### Moving between runtimes

A backup taken on Docker restores on rootless Podman, and the other way
round: the ids inside the archives are container ids, the same on both, and
`MANIFEST.json` records the runtime it was taken on. The restore always keeps
the **host's** runtime keys: it reads `CONTAINER_RUNTIME` and
`PORTCULLIS_ENGINE_SOCKET` from the `.env` it replaces and writes them back
into the restored one, and onto Docker it drops a `PORTCULLIS_ENGINE_SOCKET`
that a Podman backup carried.

1. Take a backup on the old install (`./portcullis backup`, or `--offsite`).
2. On the new host, prepare it ([Rootless Podman → Host preparation](rootless-podman.md#host-preparation)
   for Podman), clone core and run `./portcullis init --runtime podman` (or
   `--runtime docker`).
3. Copy the backup directory over and run `./portcullis restore --yes <backup-dir>`
   (or `./portcullis restore --from-offsite`).
4. App instances: their volumes aren't in the core backup, but their Hub
   backups are (they live on the Hub's volume). Restore each instance from
   the Hub's Backups list.

Under Podman, check the [per-app table](rootless-podman.md#apps-under-rootless-podman)
first: an app that isn't available there (host devices, DNS on port 53)
can't be started after the move.

**Onto Kubernetes** the steps are the same with
`./portcullis init --runtime kubernetes --kube-context <ctx>`
([Kubernetes → Moving to Kubernetes](kubernetes.md#moving-to-kubernetes)).
The restore also keeps this host's `PORTCULLIS_KUBE_*`, namespace, CIDR
and fixed ClusterIP keys, never the backup's. `init` must come first: a
restore without an `.env` never detects Kubernetes. CI restores a Docker
backup onto Kubernetes on every run.

## Kubernetes

On [Kubernetes](kubernetes.md) (experimental) the commands, the backup's
layout and `MANIFEST.json` are the same. What changes is how the pieces
are read and written:

- **Vault**: the raft snapshot through a port-forward to the voter that
  says it leads (every voter is asked; in HA there are three), 5 tries 15 s
  apart, so a backup taken while a lost node's election settles still gets
  one.
- **Postgres** (CloudNativePG's `portcullis-pg`): `pg_dump` and
  `pg_restore` by `exec` in the primary. Keycloak's database is
  `postgres.dump`; **LLDAP runs on Postgres here**, so its database is
  `lldap.dump` instead of `lldap_data.tar.gz`. A Kubernetes backup restores
  only on Kubernetes (Docker and Podman refuse `lldap.dump` by name).
- **The LLDAP conversion on restore.** A Docker or Podman backup holds
  LLDAP as SQLite (`lldap_data.tar.gz`). Right after the confirmation, before
  anything is stopped, the restore converts its `users.db` into a fresh
  database `lldap_restore` by LLDAP's documented migration (`lldap
  create_schema`, then every table's rows as the target column's type, in
  one transaction), copies the key-seed hash with them, and compares both
  sides (users, their uuids, groups, memberships, password hashes and every
  row) before switching. Any difference refuses with "LLDAP conversion
  changed <what>: nothing was switched", a backup seed that doesn't open its
  `users.db` with "the backup's key seed doesn't open its users.db";
  either way the live databases, LLDAP, the Hub and `.env` stay as they
  were. To check the seed, LLDAP itself starts once on `lldap_restore`; it
  creates its built-in groups if missing and, with no `lldap_admin` member,
  an `admin` with this install's `LLDAP_ADMIN_PASSWORD`.
- **Volumes**: each PVC (`hub_data` → `hub-data`, `-r` names in HA) is read by a
  short-lived helper pod in the core namespace, as the volume's owner,
  never root, with the PVC read-only. It runs group-gate's image for the
  SQLite-aware copy and streams the archive over `exec`. A restore empties
  each PVC in place and unpacks the archive as its owner.
- **The front door's Secrets** (high availability): `frontdoor-acme` (its
  ACME accounts) and `frontdoor-cert` (the main domain's certificate) live
  only in the cluster. The backup keeps them as `frontdoor.age`,
  age-encrypted to `secrets/domains/age.key` like `store.age`, sealed in a
  domains-image helper pod (the data never on disk in clear, never on
  argv). A restore puts them back after the release, so a fresh cluster
  serves the main certificate at once and still holds the account the CAA
  pins. The step is skipped only when neither Secret exists; a backup that can't read them (an API error, one of the two missing) or can't seal them fails.
- **The CLI's own Kubernetes state** (`secrets/kube/`: rendered values,
  digests, the setup record) isn't archived: the next `up` regenerates it.
- **Restore order**: the Hub and every instance that mounts per-person
  file-share Secrets are scaled to 0, and those Secrets are emptied (a
  restore voids every credential). Then come the pre-restore copy,
  everything scaled to 0, `.env` (keeping this host's runtime and
  Kubernetes keys), `certs/` and `config/`; then the backup's secret
  variables are synced into the cluster **before** the emptied Postgres
  starts, so it initialises with the backup's `POSTGRES_PASSWORD`, the one
  Keycloak reads (this is what makes a Docker → Kubernetes restore work);
  then Postgres and Vault emptied and restored, the volumes, `hub-secrets` emptied, the LLDAP guard and the
  release. Instances scaled to 0 for their Secrets aren't started again:
  the restore names them, and you start each one from the Hub.
- **Off-host backups** run the **host's** `restic`, version 0.19.1 or
  later (the pinned image's version), since there is no container engine
  to run it in. The repository password and provider credentials reach it
  through its environment, never its arguments. A snapshot taken this way
  keeps host paths.
- **Instance backups** in the Hub work as on Docker; the Hub copies each
  PVC through one of its helper pods.
- **`backup schedule`** adds `--offsite` when a backup destination is set,
  but still writes units that require `docker.service`.
  On a host without Docker, run `./portcullis backup --offsite` from your
  own timer for now.

### The backup destination (Kubernetes)

On Kubernetes the install has **one backup destination**: an S3-compatible
bucket outside the cluster, which every core mechanism writes to, each
under its own prefix. High availability can't be turned on without it.

```bash
printf 'AWS_ACCESS_KEY_ID=%s\nAWS_SECRET_ACCESS_KEY=%s\n' "$K" "$S" \
  | ./portcullis backup destination set https://s3.example.org/bucket/portcullis
./portcullis up
```

| Prefix | What | When |
|--------|------|------|
| `core/` | the `./portcullis backup --offsite` archive (restic; `BACKUP_REPOSITORY` must be unset or equal `s3:<url>/core`) | every offsite backup |
| `cnpg/` | Postgres' WAL, continuously, and a base backup every day at 03:15 (CloudNativePG's barman-cloud plugin; kept 30 days) | in HA |
| `longhorn/` | Longhorn's backups of the replicated volumes (its backup target) | in HA |

- **Credentials** come on stdin only (`AWS_ACCESS_KEY_ID`,
  `AWS_SECRET_ACCESS_KEY`, optional `AWS_DEFAULT_REGION`), go to
  `secrets/backup-destination.env` (0600, backed up with `secrets/`) and to
  the Secret `backup-destination` in `cnpg-system` (and `longhorn-system`
  with Longhorn). `set` writes a test object and deletes it first; nothing
  is written when that fails. `show` never prints a key; `unset` removes the
  URL, the file and the cluster's copies (the bucket's contents are kept).
- **Egress.** The backup pods reach only the destination's addresses.
  Destinations whose addresses rotate between lookups (AWS S3, R2, B2 and
  most CDN-fronted S3) are refused unless `set` was given
  `--allow-rotating-addresses`; then they may reach any public address on
  443 ([Security & Hardening](hardening.md#namespaces-operators-and-fencing-high-availability)).
- **`status`** says whether Postgres archives (WAL and base backups), warns
  while it has no base backup yet, fails while archiving has stopped (WAL
  then piles up until the disk fills) and checks Longhorn's backup target.
- **The doctor's `backup_stale`** (HA): the last successful core backup to
  the destination (`backup --offsite` records it in the ConfigMap
  `portcullis-backup-status`) older than 26 hours; Prometheus's
  `PortcullisBackupStale` is the same rule.
- **Restores** still use the core backup (`pg_dump`). Point-in-time recovery
  from the `cnpg/` archive isn't built yet.
- **The front door's Secrets** are in the core backup (above).

The full `--help` is in the [CLI Reference](cli.md#backup-destination).

See the [CLI Reference](cli.md#backups) for every option.
