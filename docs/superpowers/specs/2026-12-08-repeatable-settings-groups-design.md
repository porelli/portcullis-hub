# Repeatable settings groups (`records`), Samba shares first — design

Status: **approved** by the user (2026-12-08), with the rulings below ("The user's rulings"). Where a ruling differs from the text of the design, the ruling wins. The implementation plan is docs/superpowers/plans/2026-12-08-repeatable-settings-groups.md.

Repos: templates (`tests/validate.py`, `samba`, `timemachine`, the shared `portcullis-sync`), Hub (`internal/templates`, `internal/settings`, `internal/hub`, `web/settings.js`, `web/folders.js`), docs (contract §13–§15, `docs/apps/samba.md`), core (`tests/e2e/e2e_filesharing.py`).

## Intent

The user said, verbatim:

> samba should not have an hardcoded number of folders that can be shares. If we don't support it in some form, we should have a way to configure groups of settings and remove/add groups. For example, I think these folders could have their own settings for UID/GID, timemachine support, ip filter, etc. We should re-design all this folder1, folder2, etc business in a better way where we don't hardcode anything

Today Samba has **eight fixed share slots**. Each slot is four flat options, `share<n>_folder|name|readers|writers`, so the manifest declares 32 options. The compose file declares eight `PORTCULLIS_FOLDER_GID_SHARE<n>_FOLDER` lines, and `portcullis-sync` loops `for n in 1 2 3 4 5 6 7 8`. The Storage page guesses slots with a regex (`SLOT_RE` in `web/folders.js`).

This was a deliberate stop-gap. The file-sharing preflight (ruling **F2**, 2026-11-04) chose "the spec's own fallback: 8 fixed slots" instead of table rows, and recorded the cost if wrong: "an 8-share cap (template change later, no installs)". This design is that template change, done generically.

**One new setting type, `records`:** an ordered list of records, each a group of typed fields, with Hub-assigned stable ids. Samba's shares become one `records` option. Each share gets its own fields (folder, name, readers, writers, read-only, Time Machine and its size limit, an IP allow list, file owner). No number is hardcoded anywhere: not in the manifest, not in compose, not in the script, not in the UI.

## What exists today (research summary)

- **Setting types** (contract §13.2, `internal/templates/settings.go`, `internal/settings/kinds_*.go`, `tests/validate.py` `BUILTIN_TYPES`):
  - The type list ends with `list` (scalar items, `min_items`/`max_items`, `unique`, indexed env `NAME_{n}`) and **`table`**.
  - `table` holds records of scalar columns (`string|int|bool|enum`) with an optional `key_column`, delivered as JSON.
  - **No template uses `table`.** The panel edits it as a raw JSON textarea (`web/settings.js`). It has no ids, no path, group or secret columns, and it is refused in `tsv` files.
- **Delivery** (§13.6–13.7):
  - The Hub never renders an app's config. It delivers typed values through env, a data file (`json` or `tsv`, `DataFileDoc`), hook stdin, claims or headers.
  - The template renders its own config from them. Samba's `portcullis-sync` turns the tsv people file into `smb.conf`, then checks the result against a hardened table with `testparm`.
  - No template, and no part of the Hub, uses a general templating engine for app config (`text/template` appears only in a core HA manifest).
- **Mounts:**
  - Path options are mounted by the Hub's generated per-instance compose override (`internal/hub/override.go` `renderOverrideIn`), not by `compose.yml`.
  - A shared folder is mounted in long syntax with `create_host_path: false`, plus its gid (`group_add`, or `PORTCULLIS_FOLDER_GID_<KEY>` for `joins_group: template`).
  - So mounts are already data-driven. Only the per-slot gid env lines and the script's loop are hardcoded.
- **Folder uses** (§14.3, `internal/hub/folderassign.go`):
  - A use is `{instance, key, subpath, write}`. Folder values (`folder:<id>[/sub]`) change only through an assignment (preview, snapshot, apply, undo). A settings save refuses them.
- **Other hardcoded series in the templates repo** (grep for `_1`, `folder1`, `share1`, `{n}`, "up to"):
  - `samba`: 8 share slots (this design).
  - `scrutiny` (`SCRUTINY_DISK_1..8`) and `motioneye` (`MOTIONEYE_VIDEO_1..4`): a `list` with indexed env feeding fixed `devices:` lines in compose. Compose can't loop, so the cap lives in `compose.yml`.
  - `jellyfin` and `plex`: three fixed library folders (`movies_path`, `tv_path`, `music_path`). This isn't a numbered series, but it is a fixed set the same mechanism could open up.
  - No other template has a numbered series. `ai-chat`'s `CREDS_KEY_2` is two halves of one key, not a series.
- **Rules this design must keep:**
  - The userland-proxy residual (§14.7; memory note file-sharing): with Docker's userland proxy on (the default), every SMB client reaches the container from the bridge gateway. That address is inside the default Local networks, so `hosts allow` is not a boundary. The published bind and the host firewall are.
  - Delete/backup (2026-11-26 ruling): a backup is the default, skipping it is an admin opt-in, and the AI never skips it.
  - No back-compat or migration code until a public release.

## Goals

1. A template can declare a repeatable group of settings with typed fields, per-field validation, min/max counts, stable ids, an order and item-level secrets.
2. The Hub renders it, validates it, stores it, delivers it to a data file, and mounts each record's folders. A template consumes it without any hardcoded count.
3. The admin can add, remove and reorder records in the panel, with per-record validation, a preview of every consequence, an audit trail and honest restart semantics.
4. Samba is re-modelled on it: unlimited shares (up to a template cap the admin never sees as slots), with per-share settings.
5. Security stays where it is today or gets stricter: shares bind only to shared folders, invalid records fail closed, revocation is still immediate, and the IP filter is honest about the userland proxy.

## Non-goals

- Nested records (records inside records), or person- or group-scoped fields inside a record. Every record field is instance-scoped. A per-person value per share (for example a per-person Time Machine limit per share) is out of scope; see Q6.
- A Hub-side templating engine for app config files (see call 6).
- Converting `scrutiny`, `motioneye`, `jellyfin` or `plex` in this project (follow-ups F1 and F2; see Q8).
- Per-share passwords (call 19).
- Migration code (call 24).

## Design

### A. The schema

**1. A new type `records` replaces `table`.**
- `table` has no users, and its model (a scalar-only grid, no ids, edited as JSON) is the wrong base. No back-compat applies: `table` is removed from the Hub kinds, the validator, the JSON schema and the contract, and the panel's JSON textarea goes with it.
- **Name:** `records`. The obvious word, "group", is taken three times in Portcullis (LLDAP groups, `type: group`, `scope: group`). `items` clashes with `list`'s `items:` key.
- In the UI the type has no name: the template's `record.label` (for example "Share") drives the buttons: **Add share**, **Remove share**.

**2. Manifest shape.**

```yaml
- key: shares                          # option key, as today
  label: Shared folders
  description: Folders shared over SMB, each with its own access and options.
  section: Shared folders
  type: records
  min_items: 0                         # default 0
  max_items: 64                        # required; 1–256 (call 4)
  applies: live                        # the default for record changes not driven by a field
  delivery: [{file: {name: people}}]   # exactly one file or hook delivery (call 5)
  record:
    label: Share                       # one line, ≤ 32 runes: "Add share", "Remove share"
    title: name                        # the field shown as each record's heading
    unique: [{field: name, fold: case}]  # fields unique across records (fold: case | none)
    fields:
      - key: folder
        label: Folder
        type: path
        required: true                 # record path fields are always required (call 9)
        target: {service: samba, mount: "/shares/{id}"}
        folder: {access: write, runs_as: {uid_from: uid}, joins_group: template}
        checks:
          - {kind: filesystem, needs: [xattr, acl], not: [nfs, cifs, fuse], reason: "…"}
        applies: restart
      - key: name
        label: Share name
        type: string
        required: true
        pattern: "^[A-Za-z0-9][A-Za-z0-9 _.-]{0,62}$"
        reserved: [global, homes, printers, "print$", "ipc$", home]  # case-insensitive (new, call 3)
        applies: live
      - key: readers
        label: Readers
        type: groups
        applies: live
        render: {expand_members: true}
      # … more fields (section D)
      requires_any: …                  # see below
```

**3. Fields.** A field is an option without the option-only keys.

| Allowed on a field | Not allowed on a field |
|---|---|
| `key` (`^[a-z][a-z0-9_]{0,31}$`, unique in the record), `label`, `description`, `type`, `required`, `default`, the type's own constraints (`pattern`, `format`, `min_len`/`max_len`, `min`/`max`/`step`, `unit`, `allow_unlimited`, `options`, `items`, `unique`, `min_items`/`max_items`), `applies`, `requires`, `requires_any` (naming fields of the same record), `checks`, `folder`, `target`, `generate` (secrets), `privileged: false` only, `render` (call 5) | `scope`, `section`, `delivery`, `group_values`, `resolve*`, `setup`, `fixed_after_start`, `profiles`, `self_visible`, `admin_override`, `person_secret`/`person_id` fields |

- **Field types:** `string`, `int`, `size`, `duration`, `bool`, `enum`, `multi_enum`, `list`, `group`, `groups`, `user`, `users`, `path` and `secret`.
- Refused: `records` (no nesting), `person_secret`, `person_id`, and `privileged: true` (a record can't grant an app role; v1 keeps privilege on per-person options only).
- **New on `string` fields (also usable on options): `reserved`.** A list of values refused case-insensitively at save. Samba's reserved share names become data instead of script-only knowledge. The script still checks them (defence in depth).
- **`unique`** on `record` lists fields whose values must differ across records. `fold: case` compares them case-insensitively, as Samba does for share names. Duplicates are refused at save, naming both records.

**4. Counts.**
- `min_items` is 0–256 (default 0) and `max_items` is 1–256, with `min_items ≤ max_items`. `max_items` is **required**, so every record set has a bound.
- The cap is about resources, not slots: body size (the 256 KiB `PUT` limit), the 60 KiB hook report and `smb.conf` size.
- Samba declares 64 shares. The UI shows "64 at most" only when the admin reaches it.

**5. Delivery of the whole option.**
- A `records` option has **exactly one** delivery: `file` (into a declared data file, `json` or `tsv`) or `hook` (stdin JSON).
- **Env is refused.** Records are structured: compose can't iterate over env, and a JSON blob in env shows in `docker inspect` and breaks the single-quote rule.
- Field-level `render` covers the per-field render keys of §13.5 (`unit`, `true`/`false`, `unlimited`, `join`, `expand_members`). `format` is refused: the record format of call 7 is fixed.

**6. Stable ids.**
- The Hub assigns each record an **id** when it is first saved: 8 characters of lowercase RFC 4648 base32 (`^[a-z2-7]{8}$`, 40 random bits from `crypto/rand`).
- An id is never derived from a field, so renaming a share keeps its id, its mount, its folder use, its audit trail and its sessions bookkeeping.
- Ids are unique per (instance, option) and **never reused**: the Hub keeps the ids of removed records in `InstanceSettings.RecordTombstones[key]` (a sorted list, ≤ 4096 entries, oldest dropped first) and regenerates on collision.
- A restore keeps the ids. They are per instance, so a restore into a new id is fine.
- Ids appear in container paths (`/shares/<id>`), data files, audit entries and the doctor. They are not secrets.

**7. Order.**
- Storage order is the admin's order.
- Each record is delivered with its 1-based `position`. Templates that care (priority lists) use it; Samba uses it only for the section order in `smb.conf`.
- Reorder is a panel action (call 13). It never changes ids, so it never restarts anything (`applies: live`, nothing delivered beyond the file).

**8. Item-level secrets.**
- A `secret` field is write-only, exactly like a `secret` option (§13.10). The panel shows `{set, updated_at, generated}`.
- It is stored in the instance's secrets store under `records/<key>/<id>/<field>`, delivered only into a **JSON** data file's `<name>.secrets.json` (or hook stdin), and refused in `tsv` files.
- It is never written to `.env`, never logged and never audited with its value.
- Removing a record removes its secrets. A restore into a new id regenerates `generate`-declared record secrets, like option secrets.
- Samba needs none (call 19). The type supports them so that the next user (for example a list of remotes with tokens) doesn't need another contract change.

**9. Path fields.**
- `target.mount` must hold the placeholder `{id}` exactly once, as the last segment (`/shares/{id}`).
- The base (`/shares`) must be clean and absolute, and may not overlap another option's or data file's mount on that service.
- Record path fields are **`required: true`**, with no "empty = a Docker volume". A record therefore never owns a Docker volume, and removing one never destroys data (call 15).
- The `folder` block keeps §13.15's rules, with two changes:
  - `joins_group: template` gets its gid from the data file (call 7), not from `PORTCULLIS_FOLDER_GID_<KEY>`. That env family stays for plain options; compose can't name per-record variables.
  - New, optional: **`read_only_from: <bool field>`**. When that field is true, the Hub mounts the folder read-only for that record (call 17).

### B. How a template consumes it

**10. The choice: the data file, with Hub-generated per-record mounts.** We don't use a Hub-side templated config or indexed env.

| Option | Why not / why |
|---|---|
| Hub renders the app's config through a template (Go `text/template`, Jinja, gomplate) | Each config syntax needs its own escaping, which the Hub can't know. A share name that writes `]\ninclude = …` into `smb.conf` is exactly what `portcullis-sync` and its `testparm` table guard against today. It would also move the trust boundary out of the template, where the image-specific checks live, into the Hub. And it would add a second templating approach: the codebase has none for app config, so this is not "a mature approach already used". |
| Indexed env generated by the Hub (`SHARE_1_NAME` …) | Compose can't loop, so `compose.yml` would still need a line per index up to a max. That is the hardcoding we're removing. It also flattens nested values (group lists), shows values in `docker inspect`, and fails the single-quote rule for JSON. |
| **Data file** (`json` or `tsv`, `DataFileDoc` gains a `records` section), mounted read-only, rendered by the template's own script; per-record mounts written by the Hub's override | This is the contract's existing model (§13.6 "the template's init one-shot renders the app's config from it"), and Samba already works this way. Typed values arrive escaped by the file format, not by the app's syntax. The template's verifier stays in charge. Mounts are already Hub-generated (`override.go`), so a record's folder needs no compose line. |

**11. Data file formats.**

JSON (`DataFileDoc` gains `records`, always an object):

```json
"records": {
  "shares": [
    {"id": "k3j2m9qa", "position": 1,
     "values": {"name": "Family", "readers": ["alice", "bob"], "time_machine": false},
     "folders": {"folder": {"mount": "/shares/k3j2m9qa", "gid": 60003, "uid": null, "read_only": false}}}
  ]
}
```

tsv (new record lines; the existing rules apply: no tab or newline in a field, no comma in a list item, lines sorted by bytes):

```text
record	shares	k3j2m9qa	@position	1
record	shares	k3j2m9qa	@folder.gid	60003
record	shares	k3j2m9qa	@folder.mount	/shares/k3j2m9qa
record	shares	k3j2m9qa	@folder.read_only	false
record	shares	k3j2m9qa	name	Family
record	shares	k3j2m9qa	readers	alice,bob
```

- Hub-derived fields start with `@`. A template field can't, so they never collide.
- For each folder-block path field `<f>`, the record carries `@<f>.mount`, `@<f>.gid` (empty when the value isn't a shared folder), `@<f>.uid` (the folder's `must_own` uid, else empty) and `@<f>.read_only`.
- A record whose values the file can't carry (a tab, say) is **left out**, logged with its id and reported in the panel. The other records are still delivered: one bad record never drops the set, and one bad record is never served half-rendered. This follows the existing person-entered list rule.

**12. Mounts.**
- For each record, and each path field with a value, the override writes the same entry a path option gets today: the long-syntax bind with `create_host_path: false` for a shared folder (read-only when `access: read` or `read_only_from` is true), or a literal bind for a custom host path where the field allows one (Samba's doesn't; call 16).
- Every record mount sits at `<base>/<id>`.
- `joins_group: group_add` adds each mounted folder's gid once.
- On Kubernetes and rootless Podman the same per-record mounts go through the existing paths (`kubecompat.go`, SELinux relabel rules) with no new rules: each record mount is just another path mount.
- The template must make the base a small `tmpfs` (Samba already has `/shares: size=64k`), so that only mounted records have anything to serve. The validator checks this whenever a record path target exists.

### C. Hub: storage, API, UX, audit, apply

**13. State.**
- `InstanceSettings.Records map[string][]Record`, in admin order. Each `Record` holds:
  - `id`;
  - `values` (canonical, like `Values`);
  - `group_ids` (field → group name → LLDAP id, the F3 id-binding of instance groups);
  - `secrets` (metadata only);
  - `types` (field → its type when stored).
- Plus `RecordTombstones`.
- Folder values inside records (`folder:<id>[/sub]`) follow §13.15: they change only through an assignment.
- `pruneSettings` grows the record cases:
  - an option removed or retyped drops its records (audited `settings.purge`);
  - a field removed or retyped drops that field's value in every record;
  - a field newly `required` with no default leaves records **invalid** (call 18), never silently filled.

**14. Addresses.**
- One record field has a **setting address**: `<key>/<id>/<field>` (for example `shares/k3j2m9qa/folder`). `/` can't appear in option keys or ids, so an address is unambiguous.
- Addresses replace bare keys wherever the Hub names "an option of an instance":
  - `FolderUse.Key` (§14.3; assignment, snapshot and undo);
  - `HookFinding.Option` and `HookFolder.Option` (§13.8);
  - doctor subjects and mutes;
  - audit targets;
  - the `PORTCULLIS_FOLDER_*` lookup.
- `web/folders.js` drops `SLOT_RE`. The Storage page lists record path fields as "Samba › Shared folders › Family". The record's title is shown, the id goes in a tooltip.

**15. API** (`PUT /api/instances/{id}/settings`, preview and MCP `save_settings`, same body):

```json
"records": {
  "shares": {
    "rev": "<the panel's records revision>",
    "items": [
      {"id": "k3j2m9qa", "values": {"name": "Family", "readers": ["office_milan"]}, "group_ids": {"readers": {"office_milan": 12}}},
      {"values": {"name": "Scans", "writers": ["users_samba"]}}
    ],
    "remove": ["p7t4c2vb"],
    "secrets": {"k3j2m9qa": {"token": {"generate": true}}}
  }
}
```

- `items` is the **whole desired order**. An item without `id` is new, and the Hub assigns its id. The answer returns `ids` in item order.
- **Fail-closed removal.** Every stored id must appear either in `items` or in `remove`. A stored id missing from both is `400` "record Family (k3j2m9qa) is missing: list it in remove to delete it". A partial list, whether from a stale tab, a bug or a model, never deletes a share.
- `rev` is the records revision the panel read. If it is stale, the answer is `409` "the shares changed since you opened the panel" (two admins, or an assignment in between).
- `values` within an item replaces that record's non-secret, non-folder field values. A folder field's value in the body must equal the stored one, or be absent. A changed one is `409` "assign through Settings → Storage".
- Per-record validation runs on save and on preview. Errors name the record by title and position, and the field: "Share 2 (Scans): Share name: already used by share 1 (Family)". Field types parse through the existing kinds (`internal/settings`), so every scalar rule is shared.

**16. The panel** (`web/settings.js`):
- A `records` option renders as a list of cards in admin order. The heading is the `title` field ("Untitled share" until set). The collapsed summary shows the folder's name, readers and writers counts, and badges (read-only, Time Machine, IP filter).
- Expanding a card shows its fields with the existing per-type editors, so a `groups` field gets the group picker and a `size` field the size editor.
- **Add share** appends a new card. **Remove share** is on each card. **Move up / Move down** buttons are keyboard-accessible. Drag and drop is a follow-up and the buttons stay.
- **Per-record validation is inline:** `readEditor` per field, errors on the card, and the save button disabled while any card has an error. The server's `400` maps back to the card through the item index.
- **Folder field:**
  - A new record has no id until it is saved, so its folder picker reads "Save, then choose its shared folder".
  - After the save, the picker opens `PortcullisFolders.openAssign` with the record's address, like a path option today.
  - A record without a folder is stored, shown with "Not served: no folder", and the script doesn't serve it.
- **Preview before save**, from the server's preview (`changes`, `warnings`, effect):
  - "Adds share Scans (restarts Samba: everyone's open files close)".
  - "Removes share Family: 4 people lose it; shared folder Family photos (120 GiB) stays as it is".
  - "Renames share Old → New: people connected to it are disconnected". The script ends sessions on a served-set change, as today.
  - "Moves share Scans first (no restart)".

**17. Apply and restart semantics.**
- A save takes the strongest effect among what changed (§13.9). Per record that means:
  - adding or removing a record that has a mounted path field means **restart**: a running container can't gain or lose a bind mount;
  - changing a field takes that field's `applies`;
  - reordering is `live`;
  - toggling a `read_only_from` field means **restart**, because the mount changes.
- Samba: name, readers, writers, IP allow list, Time Machine and its size limit, and owner are `live`. The hook re-renders `smb.conf` and `smbcontrol reload-config` applies it, ending affected sessions as today. Adding or removing a share, and read-only, mean `restart`.
- A folder assignment to an existing record restarts, as a path assignment does today (§14.3).

**18. Invalid records fail closed.**
- A save never stores an invalid record.
- A stored record can become invalid without a save: a template update tightened a pattern or added a required field; a group was purged and `requires_any` is now unmet; a folder was deleted.
- An invalid record is **not delivered**. It is left out of the data file and the panel marks it "Not served: <reason>". The doctor shows a Config Warning, `record_invalid`, with the record's address and a link to its card.
- It is never repaired with defaults.
- The template's script validates again and refuses any record it doesn't fully understand: unknown field values, a bad name, no members, a missing mount. It reports it (`name_refused`, `record_refused`) and doesn't serve it.

**19. Groups inside records.**
- `group`/`groups` fields are id-bound like instance `groups` values (§13.2, F3).
- A deleted or re-created group is purged from every record field (§13.11, audited `settings.purge` with the address).
- **Immediate revocation covers record fields** (§13.9): a membership removal from any group named by any record field of an instance with `person_secret` options delivers that instance's data files and runs its hooks at once, as today for instance `groups` options.
- `expand_members` works per field.

**20. Removing a record that holds data** (consistent with the 2026-11-26 delete/backup ruling):
- A record never owns data (call 9: no per-record volume, path fields required). Removing a record **stops serving** a folder and **never deletes a file**.
- The folder use is removed through the assignment engine's "removal only" plan: no disk change, recorded in the folder's snapshot history, and undoable from Storage as any use removal is today.
- The panel asks for one confirmation listing the consequences: who loses access, and the folder with its last scanned size and "stays". There is no typed check, because nothing is destroyed. Deleting the shared folder's files stays a host action, as before.
- **AI/MCP:** a `save_settings` that adds, removes or reorders records, or changes any record field, is class **D**: confirmation, typed check and fresh sign-in (§15.10; this already holds, because "anything else, new types included, is D").
- **If a later template needs records that own data** (a per-record volume), that is a new contract change. It follows the delete/backup ruling: removing such a record takes a backup by default, skipping it is an admin opt-in (audited), and the AI never skips it. It is out of scope here and noted so nobody adds per-record volumes casually.

**21. Audit.**
- `settings.change` gets the address as key (`shares/k3j2m9qa/readers`) and shows before → after (secrets: "replaced").
- New actions:
  - `settings.record_add` (key, id, title);
  - `settings.record_remove` (key, id, title, the folder use it ended);
  - `settings.record_move` (key, id, old → new position).
- Folder assignments to records are audited by the existing folder actions with the address.

### D. Samba re-modelled

**22. Samba's settings after the change.**

| Setting | Scope | Change |
|---|---|---|
| `share_password`, `uid` | person | unchanged |
| `homes` | instance | unchanged (the per-person tree; Home share) |
| `connect_address`, `avahi_services_dir`, `advertise` | instance | unchanged (server-wide by nature) |
| Local networks (`hosts allow` in `[global]`) | Hub-wide | unchanged: still the outer bound; each share can only narrow it |
| `share<n>_folder/name/readers/writers` × 8 | — | **removed**: replaced by `shares` |
| **`shares`** | instance, `records`, `max_items: 64` | **new**, fields below |

`shares` fields:

| Field | Type | Default | Applies | Renders as |
|---|---|---|---|---|
| `folder` | `path`, required, shared folders only (call 16), `folder: {access: write, runs_as: {uid_from: uid}, joins_group: template, read_only_from: read_only}`, target `/shares/{id}` | — | restart | `path = /shares/<id>` |
| `name` | `string`, required, the share-name pattern, `reserved` list, `unique` with `fold: case` | — | live | `[<name>]` |
| `comment` | `string`, ≤ 64, no control characters | empty | live | `comment =` |
| `readers` | `groups`, `expand_members` | empty | live | part of `valid users` |
| `writers` | `groups`, `expand_members` | empty | live | `write list`, part of `valid users` |
| (record) `requires_any: [readers, writers]` | | | | no members means not served (as today) |
| `read_only` | `bool` | false | restart | the mount is read-only (`read_only_from`), and `write list` is empty |
| `owner` | `enum`: `person` ("Each person"), `folder_owner` ("The app that owns the folder") | `person` | live | `person`: as today, files are `<person uid>:<folder gid>` (`force group` only). `folder_owner`: `force user = <the folder's must_own uid>` (call 23) |
| `time_machine` | `bool` | false | live | `fruit:time machine = yes`, with per-person subfolders (below) |
| `time_machine_limit` | `size`, `allow_unlimited`, step 1 GiB, `requires: [time_machine]` | `unlimited` | live | `fruit:time machine max size` |
| `allow_from` | `list` of `string` `format: cidr`, ≤ 32, unique | empty (= Local networks) | live | share-level `hosts allow` (call 21) |
| `hidden` | `bool` | false | live | `browseable = no` |

- Today's global settings that become per-share are: the slot fields themselves, and **access narrowing** (`hosts allow`, which used to be global only).
- `connect_address`, Bonjour, homes and the image model stay global: they describe the server, not a share.
- Every new field gets a row in `portcullis-sync`'s hardened `expect` table. `testparm` must show exactly what was rendered, and `SHARE_GUARDED` keeps refusing keys the script didn't write.

**23. Per-share UID/GID: what "UID/GID" means here.** The user asked for per-share UID/GID. The design deliberately does **not** let an admin type arbitrary numbers:
- **GID is always the shared folder's gid** (60000–60999, Hub-managed, §14.1). That is what keeps a folder's group consistent across every app that uses it (project 2's model: snapshot, undo, the doctor).
  - A free gid would give the doctor's `gid_collision` and `wrong_group` findings to every file written over SMB.
  - The 60000–60999 range is reserved, and only an assignment hands it out.
- **UID: `owner`.**
  - The default is "Each person": files are owned by the person who wrote them, which keeps quotas, audit and Time Machine bundles per person.
  - The one real need for a fixed uid is a folder another app must own (Nextcloud, Immich, Paperless: their `must_own` use, §14.3). For that, `folder_owner` writes as **that use's uid**, which the Hub already knows (`@folder.uid`). The option is offered only when the folder has a `must_own` use. Otherwise the save is refused: "no app owns this folder".
  - With `folder_owner`, Samba's `force user` makes every writer that uid. The panel says so: "files you add through SMB belong to Nextcloud; people can't tell who wrote what".
- Arbitrary numeric uids are refused. With `CHOWN`, `SETUID` and `SETGID` in Samba's cap set, `force user = 0`, or another app's uid, would let any share writer act as root or as that app on the folder.
- See Q2.

**24. Time Machine per share.**
- `time_machine: true` makes the share a Time Machine destination. Like the Time Machine template, each person gets a **per-person subfolder**: `path = /shares/<id>/%u`, `valid users` = the explicit served list.
- The subfolder is created by the script as `<uid>:<folder gid>` mode `0700` (owner checks like the per-person trees: `former_account` is never served).
- So one person's backups are never readable by another share member.
- `time_machine_limit` is `fruit:time machine max size`. With `%u` paths it applies per person. It is cooperative, not a hard quota, and the UI says so, as the Time Machine template does.
- `owner: folder_owner` is refused with `time_machine` (a record rule).
- When Bonjour is on, a Time Machine share is advertised with `_adisk._tcp`. The shared script already writes that for the Time Machine flavour.
- See Q3 on whether the separate Time Machine template stays.

**25. The script** (`portcullis-sync`, still one copy for both templates):
- Reads `record shares <id> …` lines. It groups them by id and orders them by `@position`.
- Validates every record:
  - the id pattern;
  - the name pattern and reserved names;
  - case-folded uniqueness;
  - `@folder.gid` in 60000–60999;
  - `/shares/<id>` is a mount point (an assigned folder) and not a symlink;
  - members non-empty;
  - every `allow_from` entry a CIDR inside Local networks.
- Any failure means the record isn't rendered and is reported with its id. The loop `for n in 1 … 8` and the eight `PORTCULLIS_FOLDER_GID_SHARE<n>_FOLDER` env lines are deleted.
- The served state (`user`, `share`, slot, `rw|ro`) keys on the **record id** instead of the slot number. A rename (same id, new name), another folder behind the same id, or rw → ro still ends the affected sessions, because the tuple changes.
- The Time Machine flavour ignores `record` lines (its template declares no records option).

### E. Security

**26. Paths and binding.**
- Samba's `folder` field takes **shared folders only**: `folder:<id>[/<subpath>]`. A hand-typed host path is refused at save and at preview ("Samba shares use shared folders: add one under Settings → Storage"), through a new field flag `folder_only: true`. That is today's effective rule, made explicit: the script never served a slot without a folder gid.
- Subpaths keep §13.15's grammar (relative, `path.Clean`, no `..`, no `:`, no control characters, ≤ 255 bytes). The Hub mounts the resolved host path. The container sees only `/shares/<id>`, with `create_host_path: false`, so a missing folder fails the `up` instead of Docker creating it.
- The mount target is built from the Hub's own id (`^[a-z2-7]{8}$`), never from a name the admin typed. A share name can't steer a container path, and `path =` in `smb.conf` is always `/shares/<id>` (or `/shares/<id>/%u`). The script refuses anything else.
- `wide links = no` and `follow symlinks = no` stay in `[global]`. A symlink inside a folder can't escape it, and `/shares/<id>` being a symlink means not served.
- Docker's data root and the runtime roots are refused as before (§13.15).

**27. The IP filter (`allow_from`) and the userland proxy.**
- **What it is:** a **narrowing** of Local networks for one share, rendered as the share-level `hosts allow`. Samba checks `[global]` first, so a share can never admit an address Local networks refuses.
- Each entry must lie inside a Local network. One that doesn't is refused at save. If Local networks later shrinks, the script drops the entries now outside it; if none is left, the share isn't served (fail closed, never "back to everyone").
- **What it is not: a boundary under Docker's userland proxy** (§14.7 residual, measured on Docker 29.9.3). With the proxy on (the default), every client reaches smbd from the bridge gateway.
  - If that gateway is inside an `allow_from` list (for example `172.16.0.0/12`), the list admits everyone.
  - If it isn't, the list refuses everyone.
  - Either way it can't tell clients apart.
- **What we do about it:**
  - The panel shows the field with "Takes effect only when the server sees client addresses (Docker's userland proxy off, or a direct VPN route). Who can reach port 445 is decided by its bind address and your firewall."
  - The script reports, in its hook report, the peer addresses of current sessions (`smbstatus`, as a count per address, never usernames with addresses). The Hub raises doctor **`share_filter_ineffective`** (Warning) when a share has `allow_from` set and every session comes from the container's default gateway (read from `/proc/net/route`).
  - The script **never** adds the gateway to a share's list on its own.
- The real boundary stays as today: `lan_only` port, bind address, host firewall, and VPN-only access where configured.
- Per-share IP filtering is defence in depth, labelled as such. See Q4.

**28. Credentials.**
- There are **no per-share passwords**. SMB authenticates the session (`SESSION_SETUP`) before the client names a share (`TREE_CONNECT`). One username has one NT hash in the passdb, so a "per-share password" would need a separate username per share and person (`alice+photos`).
- Per-share access is decided by **groups** (`readers`, `writers`), checked at connect and enforced by session-ending on change, as today.
- Someone who wants fully separate credentials for a set of shares runs a second Samba instance (`instances: multi`). Each instance has its own `share_password`.
- See Q5.

**29. Fail closed, summarised.**
- An invalid record is not delivered (Hub) and not rendered (script).
- A record with no members is not rendered (an empty `valid users` means everyone in Samba).
- A record whose mount is missing is not served.
- A file the script can't parse serves nobody (as today).
- `testparm` mismatches bring smbd down (exit 4, as today).
- A missing id in a save is `400`.
- A stale revision is `409`.

### F. Migration

**30. No migration code** (rule: no back-compat until a public release; old test-server data is fixed by hand). Concretely:
- There is no code that maps `share<n>_*` onto records, no "slot 3 became share k3j2m9qa" logic, and no compatibility reading of `PORTCULLIS_FOLDER_GID_SHARE<n>_FOLDER` in the script.
- **The existing generic prune does the clean-up, and is not migration code.**
  - After the template update, `pruneSettings` drops the stored `share<n>_*` values, folder values included (removed options, audited `settings.purge`).
  - Because the folder uses are derived from those values, the folders simply become unassigned.
  - Folder gids belong to the folders, not to the slots, so files on disk keep `<uid>:<folder gid>` and nothing needs re-owning.
- **On the test server, by hand** (a deploy-gotcha note, not code):
  1. Before upgrading, write down each used slot's name, folder, readers and writers (`GET /api/instances/samba/settings`).
  2. Upgrade in the usual merge order: docs → hub (wait for the hub `build.yml` push run on main) → templates → core.
  3. In the Samba panel, add one share per noted slot. Save.
  4. Assign each folder from its card (Storage preview, then apply).
  5. Re-run the Mac checks still pending from 2026-11-05 against the new shares.
- People's file-share passwords and uids are untouched, because they are per person, not per slot.

### G. Testing

**31. Validator** (templates `tests/validate.py` + `tests/test_validate.py`; Hub `internal/templates` + `internal/settings`):
- A shared vector file, **`tests/records_vectors.json`**, is read by both the Python and the Go tests, like `relbind_vectors.json` and `placement_vectors.json`. Every rule in calls 1–9 gets a good and a bad vector:
  - `max_items` required and in range;
  - field types allowed and refused;
  - option-only keys refused on fields;
  - `{id}` exactly once and last in `target.mount`;
  - base overlap;
  - `required` path fields;
  - `read_only_from` must name a bool field;
  - `requires_any` naming only fields of the same record;
  - `unique` naming existing string fields;
  - `reserved` on strings;
  - env delivery refused, exactly one file or hook delivery;
  - a records option delivered to a tsv file with a secret field is refused;
  - `table` refused (it's gone);
  - a records path target needs a tmpfs base on the service.
- Discovery renders defaults through the delivery, like options (§13.5 "Checked at discovery").
- The JSON schema (`schema/manifest.schema.json`) gains `records`. Its tests check schema ↔ validator parity, as today.

**32. Hub:**
- **Kinds:** records parse and validate; per-field errors carry the record index and title; unique with case fold.
- **State:**
  - ids are assigned once and stable across rename and reorder;
  - tombstones prevent reuse;
  - prune of removed and retyped options and fields;
  - a required field added makes records invalid, not filled.
- **API:**
  - full-order replace;
  - a missing id is `400`, a stale `rev` is `409`;
  - a changed folder value is `409`;
  - secrets write-only, never echoed;
  - preview `changes` and effect;
  - `plan_hash` covers records.
- **Folders:**
  - assignment, snapshot and undo by address;
  - record removal is a removal-only plan;
  - the Storage page lists record fields (`webui_folders_test.go`).
- **Render:**
  - override golden files with N records (0, 1, 9, 64);
  - read-only via `read_only_from`;
  - group_add de-duplication;
  - Kubernetes and Podman parity tests in the existing compat suites;
  - JSON and tsv data-file golden files, including a record left out for a bad value while the others stay.
- **Groups:**
  - purge inside records;
  - immediate revocation from a record field's group (extending `revoke_test.go`).
- **Doctor:** `record_invalid`, `share_filter_ineffective`, and findings and mutes keyed by address.
- **MCP:** `save_settings` with records is D (extending `mcptools_admin_test.go`).
- **Audit:** `record_add`, `record_remove`, `record_move`, and address keys.
- **Web:** panel add, remove, reorder, inline errors, the confirm dialog and the folder pick after save, tested end to end in Chromium **and** WebKit before anything is called done (the standing rule).

**33. Templates:**
- `tests/sync/test_portcullis_sync.sh` (unit, scratch root):
  - 0, 1, 10 and 64 shares;
  - order by `@position`;
  - each refusal of call 25 (not served, reported with its id);
  - rename, another folder behind the same id, and rw → ro end sessions;
  - `allow_from` subset and drop behaviour;
  - Time Machine per-person subfolders, owners and `former_account`;
  - `folder_owner` renders `force user` only with a valid `@folder.uid`;
  - every new key is in the `expect` table;
  - `SHARE_GUARDED` still refuses foreign keys;
  - the Time Machine flavour ignores records.
- `tests/apps/samba.sh` (container):
  - **ten** shares (more than the old eight);
  - add and remove a share without losing a file;
  - read-only share mounted ro (a write fails at the filesystem, not only in Samba);
  - a Time Machine share with two people who can't see each other's folders;
  - testparm table.
- The `check_sync_copies` byte-identity check stays.

**34. Core:** `tests/e2e/e2e_filesharing.py` moves from "slot 1 = Family" to:
- creating share records through the admin API;
- assigning `/srv/e2e-family` to a record's address;
- a second share, read-only;
- a share removed, with its files still on disk.
- The revocation latency gates (≤ 10 s Hub-made, ≤ 75 s LLDAP-direct) stay unchanged.

### H. Work split and size

| Repo | Work | Size |
|---|---|---|
| **docs** | Contract: §13.1/13.2 (`records` replaces `table`, `reserved`), §13.5–13.7 (records rendering, `DataFileDoc.records`, tsv `record` lines), §13.9 (record effects, revocation via record groups), §13.12 (API body, `rev`, `remove`), §13.15 (record path fields, `{id}`, `read_only_from`, `folder_only`, addresses), §13.17 (Samba rewrite), §14.3/14.5 (addresses, `record_invalid`, `share_filter_ineffective`), §15.10 (D class note). `docs/apps/samba.md`, abbreviations ("share slot" removed), the Hub's web docs copy. | S–M (1–2 days) |
| **templates** | `validate.py` records rules + vectors + schema; `samba` manifest (32 options → 1), compose (8 env lines deleted), `portcullis-sync` records reader, per-share fields, Time Machine per share, served-state keying, `allow_from`, peer report; both copies; unit and app tests. | M–L (3–4 days) |
| **Hub** | Records kind and option checks (Go mirror of the validator); state + prune + tombstones; addresses through folder uses, hook report, doctor, audit; save/preview/MCP body with `rev`/`remove`; override per-record mounts (Docker, Podman, Kubernetes); data-file `records` (JSON + tsv); revocation and purge over record groups; two doctor checks; panel cards UI + Storage page; tests. The largest part. | L (5–7 days) |
| **core** | `e2e_filesharing.py` rework; `CLAUDE.md` e2e description. No runtime code. | S (1 day) |

The merge order is the file-sharing one: docs → hub → wait for the hub `build.yml` push run on main → templates (`.core-ref` back to `main`) → core.

The total is roughly two weeks of focused work, Hub-heavy. Hub and templates can proceed in parallel once the docs contract lands.

### Follow-ups (not in this project)

- **F1 Devices from the override.** `scrutiny` and `motioneye` cap at 8 and 4 because compose `devices:` lines can't be generated. A record (or `list`) field type `device` (pattern-checked `/dev/…`, read-only flag), written into the Hub's override like mounts, would remove those slots and the `/dev/null` placeholders. It needs its own security rules (no `/dev/mem`, block devices read-only), and both are refused on rootless and Kubernetes today.
- **F2 Extra media libraries.** `jellyfin` and `plex` could offer a `libraries` records option (name, folder, mounted at `/data/libraries/{id}`) next to the three fixed ones.
- **F3** "Share this folder" from the Storage page, creating a Samba record in one step.
- **F4** Drag-and-drop reorder in the panel.
- **F5** Per-person values inside a record (for example a per-person Time Machine limit per share), if Q6 says yes.

## For the user

1. **Name and scope.** One generic type, `records`, replaces the unused `table` type (no back-compat). Is replacing `table` fine, and is `records` an acceptable name in manifests? People only see "Add share".
2. **UID/GID.** The design does **not** let an admin type a uid or gid per share: the gid is always the shared folder's, and the uid is "each person" or "the app that owns the folder" (`force user` to its `must_own` uid). Is that enough, or do you want free numbers? Free numbers would let a share writer act as root or as another app.
3. **Time Machine.** Samba shares get a per-share Time Machine switch (per-person subfolders, a cooperative size limit). Should the separate Time Machine template stay, or be retired once this ships?
4. **IP filter.** `allow_from` per share can only narrow Local networks, and is labelled as ineffective while Docker's userland proxy hides client addresses (a doctor Warning when that's detected). Is shipping it with that label right, or should we leave it out until we support `userland-proxy: false` setups?
5. **Credentials.** There are no per-share passwords, because SMB can't support them per username. Separate credentials mean a second Samba instance. OK?
6. **Per-person values inside a share** (for example a per-person Time Machine limit per share, by group) are left out of v1, so every share field is instance-wide. OK to defer?
7. **Removing a share.** It never deletes files. It stops serving, the folder stays, and the removal can be undone from Storage. The panel asks for a plain confirmation, not a typed name. The AI always needs a full confirmation. Is that the behaviour you want?
8. **Other templates.** Should this project also convert `scrutiny`/`motioneye` devices (F1) and add extra `jellyfin`/`plex` libraries (F2), or ship Samba first and do those next?
9. **Cap.** Is `max_items: 64` shares per Samba instance fine as the template's limit?
10. **Two-step add.** A new share must be saved before its folder can be chosen (ids are assigned on save, and folders go through the Storage preview). Acceptable, or should the Hub reserve the id when you click "Add share" so you can pick the folder in one go?

## The user's rulings (2026-12-08)

The user answered the ten questions above. These rulings override the design text where they differ.

1. **R1 Name and scope.** The `records` type replaces `table`. The name `records` is fine.
2. **R2 UID/GID.** The GID is always the shared folder's. The UID is each person, or the app that owns the folder (`owner: folder_owner`), as designed. There are no typed numbers.
3. **R3 Time Machine.** **Retire the separate Time Machine template.** Samba's per-share Time Machine switch replaces it. Nobody uses Portcullis yet, so there is no migration: the template goes cleanly (manifest, compose, script copy, tests, docs, and every Hub and core reference). `portcullis-sync` keeps only the Samba flavour.
4. **R4 IP filter.** The per-share `allow_from` ships, with its "not a real boundary" label and the doctor warning `share_filter_ineffective`.
5. **R5 Credentials.** One Samba password per person. Per-share access is decided by the readers and writers groups.
6. **R6 Per-person values inside a share** wait for a follow-up (F5).
7. **R7 Removing a share.** The panel asks for a plain confirmation (no typed name). AI/MCP changes to records need the full confirmation (class D).
8. **R8 Other templates, in this project.** Convert **scrutiny and motioneye** (device slots) and **jellyfin and plex** (fixed libraries) to records too, right after Samba. This brings follow-ups F1 and F2 into the project. **No numbered setting series may remain in any template**, and the validators get a rule that refuses new ones (option keys such as `foo1`/`foo2` or `share<n>_*`, and the indexed env form `NAME_{n}`, which only those device slots used).
9. **R9 Cap.** 64 shares per Samba instance (`max_items: 64`).
10. **R10 One-step add.** "Add share" is one step: the Hub reserves the record id at once (it stores an empty record), so the admin picks the folder straight away. An empty or incomplete record is stored but never served until it is complete.
