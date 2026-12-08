# Repeatable settings groups (`records`) — implementation plan

Design: [2026-12-08-repeatable-settings-groups-design.md](../specs/2026-12-08-repeatable-settings-groups-design.md), with the user's rulings R1–R10 at its end. Where a ruling differs from the design text, the ruling wins. Where this plan makes an implementation call the design left open, it is listed under "Implementation calls" and recorded in the contract.

Branch `records` in every repo (the CI jobs pick up same-named branches). Work order: docs (contract) → templates validator → Hub → templates apps → core. Merge order: docs → Hub (wait for its `build.yml` push run on main) → templates (`.core-ref` stays `main`) → core, every main CI green. Every task is test first: the test is written and seen failing (or a mutation of the new code is seen caught) before the code that makes it pass.

## Implementation calls

- **C1 Storage (design call 13).** A record's field values are stored flat, under their setting addresses `<key>/<id>/<field>` (call 14), in the existing `InstanceSettings.Values`, `Types`, `GroupIDs` and `Secrets` maps. `InstanceSettings.Records[key]` is the ordered list of `{id}`; `RecordTombstones[key]` the removed ids. Every path that already keys on an option key (folder uses, assignment, snapshot and undo, purge, binding, doctor subjects, audit targets) then keys on the address with no second representation. `optionByKey` resolves an address to the field's definition (a copy of the field, `Key` = the address, `target.mount` with `{id}` replaced). An address whose record isn't stored has no value.
- **C2 One-step add (R10).** `POST /api/instances/{id}/settings/records/{key}` stores an empty record and answers `{id, rev}` (audited `settings.record_add`). A stored record that misses a required field or its `requires_any` is **incomplete**: it is kept, never delivered, shown "Not served: …" and is not a save error. A value that fails its field's type, pattern, `reserved` or `unique` rule is still refused at save.
- **C3 Revision.** `rev` is a digest of the record order and the records' non-folder values, so a folder assignment to a card doesn't make the open panel stale.
- **C4 Removal (R7).** A save that removes a record drops its values and its folder use in the same state change (no disk change, nothing deleted), records the removal in the folder's change history, and audits `settings.record_remove` with the folder it stopped serving. The Storage page's undo does not bring a removed record back (its name and groups are gone with it); adding the share again is one step. (Follow-up F6.)
- **C5 Devices (R8, design F1).** A new field type `device`, records only: a host device path (`^/dev/…`, never `..`), on a field with `target: {service}` and `mode: ro|rw` (compose `:r` / `:rw`, never `m`). The Hub writes each record's device into the override's `devices:` with the same path in the container. A deny list refuses `/dev/mem`, `/dev/kmem`, `/dev/port`, `/dev/kmsg`, `/dev/mapper/control`, `/dev/fuse`, `/dev/net/tun`, `/dev/kvm`, `/dev/vhost-*`, `/dev/console`, `/dev/tty*`, `/dev/null`, `/dev/zero`, `/dev/full`, `/dev/random`, `/dev/urandom`, `/dev/shm…`, `/dev/pts…`. A device field degrades a template on rootless Podman and Kubernetes ("device slots"), and the Hub refuses to store a device value for an instance on those runtimes.
- **C6 No numbered series (R8).** The indexed env form `NAME_{n}` is removed (contract, both validators, the Hub). Both validators refuse option keys that form a numbered series: two or more keys that differ only in a run of digits (`foo1`/`foo2`, `share1_name`/`share2_name`).
- **C7 Mount-only records.** A records option whose fields are only `path` / `device` fields plus panel-only scalars (the title) may have **no** delivery (jellyfin and plex libraries, scrutiny disks, motioneye cameras). Otherwise exactly one `file` or `hook` delivery (design call 5).
- **C8 Time Machine (R3).** The template, its copy of `portcullis-sync`, the byte-identity check, its app test, its docs page and every Hub and core reference go. `portcullis-sync` keeps the Samba flavour only.
- **C9 The IP-filter warning (R4).** `portcullis-sync` judges it itself: when a share has `allow_from`, and every current session's peer is the container's default gateway (`/proc/net/route`), its hook report carries a Warning `share_filter_ineffective` with the record's address as `option`. The Hub keeps such findings (they name a stored record) and the doctor shows them like other hook findings.

## Docs (contract first) — repo portcullis-docs

**D1 Contract** (`docs/guides/integration-contracts.md`):

- §13.1 type list: `records` replaces `table`.
- §13.2: `table` removed; `records` (pointer to the new §13.20); `string` gains `reserved`; new `device` (records only).
- §13.6: indexed env `NAME_{n}` removed; records deliveries; path (mounts) per record; devices per record.
- §13.7: `DataFileDoc.records`; tsv `record` lines; a record the file can't carry is left out.
- §13.9: record effects; immediate revocation through record groups.
- §13.12: the API body (`records: {key: {rev, items, remove}}`), the reserve route, 400 / 409 rules.
- §13.15: record path fields (`{id}`, `folder_only`, `read_only_from`, tmpfs base), addresses.
- §13.17: Samba rewritten (shares records, per-share fields, Time Machine per share); Time Machine template gone.
- §13.20 **new**: Records (schema, fields, counts, ids and tombstones, order, item secrets, incomplete vs invalid, the one-step add, removal, audit).
- §14.3 / §14.5: addresses in folder uses; doctor `record_invalid`, `share_filter_ineffective`.
- §15.10: records changes are class D.

**D2 Pages:** `docs/operations/file-sharing.md` (shares, Time Machine per share, no Time Machine template), `docs/guides/manifest-reference.md` (records, device, reserved, no `table`, no `NAME_{n}`), `includes/abbreviations.md` ("Share slot" out, "Record" / "Setting address" in), `docs/operations/hub.md` (the cards), `docs/operations/testing.md` (no timemachine test), every other Time Machine mention (architecture, hardening, rootless-podman, servers, vpn). Regenerate `docs/apps/*` (samba, scrutiny, motioneye, jellyfin, plex; `timemachine.md` removed) once the templates branch is ready.

Checks: the repo's "Verify before committing" list (`zensical build --strict`, `check-lists.py`, generator tests).

## Templates — repo portcullis-templates (validator part, before the Hub)

**T1 Shared vectors** `tests/records_vectors.json`: one good and one bad manifest snippet per rule of design calls 1–9 and C5–C7 (max_items required and 1–256; field types allowed / refused; option-only keys refused on a field; `{id}` exactly once and last; base overlap with another mount or data file; record path fields `required`; `read_only_from` names a bool field of the record; `requires_any` / `requires` name fields of the record; `unique` names string fields; `reserved` on strings only; env delivery refused; at most one file/hook delivery, none only for mount-only records; secret field into a tsv file refused; `table` refused; a record path target needs a tmpfs base on its service; device fields (target service, mode, refused outside records); numbered series refused; `NAME_{n}` refused). The same file is a byte copy at `portcullis-hub/internal/templates/testdata/records_vectors.json`, compared by `lint.yml` like the other vector files.

**T2 Validator** `tests/validate.py` + `tests/test_validate.py` (`RecordsVectorsTest`, `NumberedSeriesTest`, `IndexedEnvGoneTest`, plus the existing suites updated): `records` and `device` in `BUILTIN_TYPES`, `table` out; the rules above; `schema/manifest.schema.json` gains `records`, `record`, `reserved`, `folder_only`, `read_only_from`, loses `columns` / `key_column`; the schema ↔ validator parity test.

## Hub — repo portcullis-hub

**H1 Manifest model and validator** (`internal/templates/settings.go`, new `records.go`): `TypeRecords`, `TypeDevice`, `RecordSpec{Label, Title, Unique, RequiresAny, Fields}`, `Option.Reserved`, `Option.FolderOnly`, `FolderSpec.ReadOnlyFrom`; `table` and `NAME_{n}` gone; numbered-series refusal. Tests: `records_test.go` `TestRecordsVectors` (the shared file), `TestNumberedSeriesRefused`, `TestIndexedEnvGone`, updated `settings_test.go`; runtime compat `TestRuntimeCompatDeviceFields` (Podman, Kubernetes).

**H2 Kinds** (`internal/settings`): `recordsKind` (CheckOption checks every field through its own kind; `Parse` refuses: records never parse as one value), `deviceKind` (pattern + deny list); `table` kind removed; record rendering helpers and tsv `record` lines (`EncodeTSV`). Tests: `kinds_records_test.go` (`TestRecordFieldsCheckedByKind`, `TestDeviceDenyList`), `tsv_test.go` `TestTSVRecordLines`, `TestTSVRecordLeftOutKeepsOthers`.

**H3 State** (`internal/state`): `Records map[string][]Record{ID}`, `RecordTombstones map[string][]string` (sorted, ≤ 4096), `Clone`, `IsZero`, strict YAML. Helpers: `ParseAddress`, `Address`, `HasRecord`, `RecordPrefix`, `DropRecord`. Tests: `state_records_test.go` (`TestRecordsCloneDeep`, `TestRecordsYAMLRoundTrip`, `TestAddressParse`).

**H4 Values by address** (`internal/hub/records.go`): `optionByKey` resolves addresses; `mountOptionsFor(t, s)` adds each stored record's path fields; the folder renderers, `paths.go`, `envoverrides.go` and `restoredFolderWarnings` take the settings. Tests: `records_test.go` `TestOptionByAddress`, `TestMountOptionsForRecords`.

**H5 Save, preview, reserve** (`settings.go`, `records.go`, `httpapi/settings.go`): the `records` body (`rev`, `items` = the whole order, `remove`, item `group_ids`), ids from `crypto/rand` (8 base32 lowercase, never a tombstone, never reused), fail-closed removal (a stored id missing from both lists = 400), stale `rev` = 409, a changed folder value = 409, per-record validation naming "Share 2 (Scans): Share name: …", `unique` with `fold: case`, `reserved`, the 64-record cap, incomplete records stored with a warning, effects (add / remove of a record with a mount or device = restart, a field change = its `applies`, a reorder = live, a `read_only_from` field = restart), audit (`settings.record_add|record_remove|record_move`, `settings.change` per address), `POST …/settings/records/{key}` (the one-step add), the panel's `records` view (`rev`, items, `served` / `why`, the mount path per path field), `plan_hash` covering records. Tests: `records_save_test.go` (`TestRecordsSaveAssignsStableIDs`, `TestRecordsRenameKeepsID`, `TestRecordsTombstonesNeverReused`, `TestRecordsMissingIDIs400`, `TestRecordsStaleRevIs409`, `TestRecordsFolderValueChangeIs409`, `TestRecordsUniqueFoldCase`, `TestRecordsReservedName`, `TestRecordsCap`, `TestRecordsIncompleteStoredNotServed`, `TestRecordsEffects`, `TestRecordsAudit`, `TestRecordsReserveOneStep`, `TestRecordsPreviewLines`, `TestRecordsPlanHash`), `httpapi/settings_records_test.go` (`TestRecordsRoutesAdminOnly`, `TestRecordsBodyDecodes`, `TestReserveRoute`).

**H6 Delivery** (`deliver_files.go`, `deliver_hooks.go`): `DataFileDoc.records` (always an object) in JSON files and hook stdin, tsv `record` lines, Hub-derived `@position` and `@<field>.mount|gid|uid|read_only`, `expand_members` per group field, an incomplete or invalid record left out (logged, reported in the panel) while the others are delivered. Tests: `records_deliver_test.go` (`TestRecordsDataFileJSON`, `TestRecordsDataFileTSV`, `TestRecordsHookStdin`, `TestRecordsBadRecordLeftOut`, `TestRecordsExpandMembers`).

**H7 Mounts and devices** (`override.go`, `folderrender.go`, `kube.go`): one long-syntax bind per record path field with a folder value (`create_host_path: false`; read-only for `access: read` and `read_only_from`), `group_add` de-duplicated, devices per record, Podman relabel and Kubernetes through the existing path mounts. Tests: `records_override_test.go` (`TestOverrideRecordMounts` 0 / 1 / 9 / 64 records, `TestOverrideReadOnlyFrom`, `TestOverrideGroupAddOnce`, `TestOverrideDevices`, `TestDeviceRefusedOnPodmanAndKubernetes`), the existing Kubernetes / Podman parity suites extended (`TestKubeRecordMounts`).

**H8 Folders by address** (`folderassign.go`, `folders.go`, `foldersnap.go`): an assignment to `shares/<id>/folder` (the record must be stored, else 400), uses listed by address with the record's title, removal on record removal (C4), `folder_only` refuses a hand-typed path. Tests: `records_folders_test.go` (`TestAssignToRecordAddress`, `TestAssignUnknownRecord400`, `TestRecordRemovalEndsUse`, `TestFolderOnlyRefusesHostPath`, `TestUndoByAddress`).

**H9 Groups** (`groupsettings.go`, `revoke.go`, `deliver.go`): binding of record group fields at save, purge inside records (audited `settings.purge` with the address), immediate revocation when a member leaves a group a record field names. Tests: `records_groups_test.go` (`TestRecordGroupsBound`, `TestRecordGroupPurged`, `TestRevokeFromRecordGroup`).

**H10 Prune** (`pruneSettingsLocked`): an option removed or retyped drops its records (audited), a field removed or retyped drops that field in every record, a field newly required leaves the records incomplete (never filled). Tests: `records_prune_test.go` (`TestPruneRecordsOptionGone`, `TestPruneRecordField`, `TestPruneNewRequiredLeavesIncomplete`).

**H11 Doctor** (`doctor_filesharing.go`, `hookreport.go`): `record_invalid` (Config, Warning) with the address and a link to the card; hook findings naming a record address (`share_filter_ineffective`, `record_refused`) kept. Tests: `records_doctor_test.go` (`TestDoctorRecordInvalid`, `TestHookReportKeepsRecordFindings`).

**H12 MCP** (`httpapi/mcptools_admin.go`): `save_settings` takes `records`; any records argument is class D; `preview_settings` too. Tests: `mcptools_admin_test.go` `TestSaveSettingsRecordsIsD`.

**H13 Restore and backup**: records and tombstones travel with the settings; a restore keeps the ids; a restore into a new id regenerates `generate`-declared record secrets. Tests: `records_restore_test.go` (`TestRestoreKeepsRecordIDs`).

**H14 Web** (`web/settings.js`, `web/folders.js`, `web/index.html`): records render as cards in order (heading = the title field, "Untitled share" until set; summary: folder, readers / writers counts, badges read-only / Time Machine / IP filter / hidden); **Add share** (the one-step reserve, the card opens with its folder picker live), **Remove share** (a plain confirmation listing who loses access and that the folder stays), **Move up / Move down** (buttons, keyboard-reachable), inline per-field errors, "Not served: …" for incomplete records; the folder picker opens `PortcullisFolders.openAssign` with the address. `folders.js` drops `SLOT_RE` and lists record path fields as "Samba › Shared folders › Family" (id in a tooltip). Tests: `webui_records_test.go` (node: `TestRecordsCardsRender`, `TestRecordsAddReserves`, `TestRecordsRemoveConfirm`, `TestRecordsMoveButtons`, `TestRecordsInlineErrors`), `webui_folders_test.go` updated (`TestFolderUsedByRecords`); the harness gets a `sharesapp` fixture; a browser check in Chromium and WebKit (add, folder pick, save, reorder, remove).

**H15 Time Machine and docs copies**: the `tmfixture` test template becomes a Samba-records fixture or is kept as a generic per-person fixture (no Time Machine wording); `web/docs/*` re-synced from the docs branch (`TestDocsCopiesInSync`); `CLAUDE.md` rows for the new files.

Run: `go vet ./... && go test -race ./...`, `gofmt -l .`, with `PORTCULLIS_TEMPLATES_DIR` at the templates `records` branch (`TestRealTemplates*`).

## Templates — apps

**T3 Samba** (`samba/manifest.yaml`, `samba/compose.yml`, `samba/bin/portcullis-sync`): 32 slot options → one `shares` records option (`max_items: 64`) with the fields of design call 22 (`folder`, `name`, `comment`, `readers`, `writers`, `read_only`, `owner`, `time_machine`, `time_machine_limit`, `allow_from`, `hidden`); the 8 `PORTCULLIS_FOLDER_GID_SHARE<n>_FOLDER` lines gone; `portcullis-sync` reads `record shares <id> …` lines (grouped by id, ordered by `@position`), validates every record (id pattern, name pattern, reserved, case-folded unique, `@folder.gid` 60000–60999, `/shares/<id>` a mount point and not a symlink, members, `allow_from` inside Local networks), renders per-share `comment`, `read only`, `write list`, `force group`, `force user` (folder_owner, a valid `@folder.uid` only), `hosts allow`, `browseable`, `fruit:time machine` with `path = /shares/<id>/%u` and per-person `0700` subfolders (created as the person, `former_account` never served), `fruit:time machine max size`, Bonjour `_adisk._tcp` for Time Machine shares; served state keyed by record id; the `share_filter_ineffective` and `record_refused` findings; the timemachine flavour removed. Tests: `tests/sync/test_portcullis_sync.sh` (`test_records_none`, `test_records_one`, `test_records_ten`, `test_records_64`, `test_records_order`, `test_record_refusals` (each refusal), `test_record_rename_ends_sessions`, `test_record_other_folder_ends_sessions`, `test_record_rw_to_ro_ends_sessions`, `test_allow_from_subset`, `test_allow_from_dropped_fail_closed`, `test_time_machine_subfolders`, `test_time_machine_former_account`, `test_folder_owner_force_user`, `test_expect_table_covers_new_keys`, `test_share_guarded_foreign_key`, `test_filter_ineffective_finding`); `tests/apps/samba.sh` (ten shares, add and remove without losing a file, a read-only share mounted ro — a write fails at the filesystem —, a Time Machine share with two people who can't see each other's folders, the IP filter on a share, the testparm table).

**T4 Time Machine removed** (C8): `timemachine/`, `tests/apps/timemachine.sh`, its rows in `tests/runtime.txt`, `tests/runtime_vectors.json` (and the Hub's copy), `.github/dependabot.yml`, `README.md`, `CONTRIBUTING.md`, `CLAUDE.md`, `check_sync_copies` and its tests.

**T5 Scrutiny and motioneye** (C5): `disks` / `cameras` records with one `device` field each (`mode: ro` for scrutiny, `rw` for motioneye), the `devices:` slot lines and `/dev/null` placeholders gone, `nvme_capability` kept. Tests: `tests/apps/scrutiny.sh`, `tests/apps/motioneye.sh` (static: no `devices:` in compose, the records option), validator vectors.

**T6 Jellyfin and plex** (R8, design F2): the three fixed library paths → a `libraries` records option (`name`, `folder` read-only at `/data/libraries/{id}`; plex `/libraries/{id}`); the base is a tmpfs; the description tells the admin to add the library in the app at the path shown on the card. Tests: `tests/apps/jellyfin.sh`, `tests/apps/plex.sh`.

Run: `python3 tests/validate.py`, `python3 -m pytest tests/test_validate.py`, `bash tests/sync/test_portcullis_sync.sh`, shellcheck; CI Test Apps for samba, scrutiny, motioneye, jellyfin, plex.

## Core — repo portcullis

**K1 e2e-filesharing** (`tests/e2e/e2e_filesharing.py`, `.github/workflows/ci.yml`): shares created through the admin API (the one-step add, then the folder assigned to the record's address, then the name and groups saved); a second share, read-only (an SMB write refused and the mount read-only); the readers / writers split; a Time Machine share (two people, each sees only their own folder); the IP filter on a share (a share whose `allow_from` excludes the runner's bridge address refuses the connect, one that includes it serves); a share removed with its files still on disk; the revocation gates unchanged; the timemachine template and its scenarios removed from the job. **K2** every other Time Machine reference (`scripts/lib/backup.sh`, `tests/test_group_gate.py`, `tests/test_shell_libs.sh`, `CLAUDE.md`).

Run: `e2e-filesharing` (and the unit-tests job) on the branch.

## Test server

After the merges: `git pull --ff-only` then `./portcullis upgrade` in `/home/admin/portcullis` (ACME_STAGING stays true). If a Samba or Time Machine instance holds old share slots, note them first, then recreate the shares by hand (no migration code).

## Follow-ups (not in this project)

- F3 "Share this folder" from the Storage page.
- F4 Drag-and-drop reorder.
- F5 Per-person values inside a record (R6).
- F6 Undo of a record removal from Storage (C4).
- F7 Jellyfin / Plex: create the app's libraries from the records (a data file read by the setup one-shot).
