# Next.js UI — Plan 3c: Settings tab, records and the Expert tab — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the instance Settings tab and the Expert tab, and add a structured `field` and `code` to setup and settings refusals, so every Plan 3 parity line of this area is ticked.
- The Settings tab covers:
  - the deliveries strip;
  - every option editor;
  - secrets;
  - records groups;
  - the per-group priority list and "who gets what";
  - the per-person entries;
  - the sign-in mode and template;
  - public exceptions;
  - host ports;
  - the sticky save bar with its preview.
- The Expert tab covers the env-override table, the compose layers, the custom override and the container shell.

**Starts after Hub PR #98 (Plan 2) is merged, and after 3a and 3b are merged.** It is the third of six sub-plans, each its own Hub PR:

| Sub-plan | File |
|---|---|
| 3a | `2026-12-22-nextjs-ui-apps-list-marketplace.md` |
| 3b | `2026-12-22-nextjs-ui-apps-instance-shell.md` |
| **3c** | `2026-12-22-nextjs-ui-apps-settings-expert.md` (this) |
| 3d | `2026-12-22-nextjs-ui-apps-setup-delete-ops.md` |
| 3e | `2026-12-22-nextjs-ui-apps-data-tabs.md` |
| 3f | `2026-12-22-nextjs-ui-apps-mail-ai-vpn.md` |

**Architecture:**
- **Go:** a `hub.FieldError` names the field a refusal concerns. `writeErr` answers it as JSON `{error, field, code}`, both for `POST /api/instances` (consumed by 3d's setup form) and for the settings `PUT` / preview.
- **UI model:** a pure draft model (`lib/settings/`) holds the panel, the draft values, records, per-group rows, entries and errors by field path, and builds the old save body exactly.
- **UI components:**
  - option editors in `components/settings/editors/` (3d's setup form reuses them);
  - the tab assembles the sections and the save bar;
  - the Expert tab lives in `components/expert/`.
- Both tabs register with 3b's `useLeaveGuard`.

**Tech Stack:** Plan 1's stack. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- Plans 1 and 2's Interfaces, and 3a and 3b's: `SettingsPanel` / `PortDefinition` (3a Task 3), `useLeaveGuard`, `usePageFlash`, `TabKey`, `<InstancePage>` registry, `useInstances`, `useDirectory`.
- **Mockups:** `instance-settings.html`, `expert.html`, and `notes.md` (sections 1.13–1.15, 2.3, 3.1).
- **The old UI:** `web/settings.js` (all of it); `web/index.html`'s sign-in mode (`renderSignIn`, 2060–2084), public exceptions (`renderPublicBlock`, 2086–2125) and Expert (3380–3530); and `web/signin.js` `instanceHtml` (the sign-in template pick).

## Global Constraints

These apply to the whole Plan 3 series and are repeated in every sub-plan.

- Plan 1's and Plan 2's Global Constraints apply unchanged:
  - static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes;
  - the secret rules;
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the old-UI freeze;
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; the Go and UI check commands);
  - the contract page first: its docs PR merges before the Hub PR.
- **Where the work lands.** One Hub PR on main per sub-plan, behind `HUB_UI=next` + `HUB_DEV=1`. Merge main into the branch before opening it.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim.
- **No new dependency.** Forms use plain state with the regexes (Plan 2 ruling R12).
- **Confirms:**
  - only Plan 2's `confirm()` / `typedConfirm()`, never `window.confirm`;
  - the safe choice (Cancel, Stay, Keep going) has the initial focus;
  - the destructive button is red;
  - a fresh sign-in starts inside the approve click (`onApprove`, no `await` before `freshAuth()`).
- **Refusals** show as an inline `role="alert"` next to what they concern: the field, row, item or dialog. Never a toast; toasts are for successes only. An unknown `?filter=`, `?id=` or `?tab=` gets an inline note, never a toast.
- **Never colour or a `title` alone.** Every badge and state carries its word, and every reason the old UI kept in a tooltip is on the page.
- **Sizes and tokens:**
  - touch targets are at least 44 px (`var(--pc-touch)`);
  - danger- or warn-coloured text uses `--pc-danger-text` / `--pc-warn-text`;
  - `<Mono>` for instance and template ids, image refs, paths, env names, versions, archive names and uids.
- **Polling, at today's cadences:**
  - `GET /api/instances` every 15 s;
  - `/api/drift` every 15 s;
  - `/api/instances/missing-groups` and `/api/keycloak/user-sweep` every 60 s;
  - op records as in Plan 2;
  - a tab's own data only while that tab is shown.
- **Hooks.** Every `data-*` / id hook of a ticked parity line stays on the equivalent element. Core e2e's selectors stay: `#mkt-root [data-mkt-card]`, `[data-mkt-search]`, `#mkt-drawer`, `[data-mail-admin-view-open]`, `#cf-typed`, `#cf-approve`.
- **Impersonation.** Every write is a `<Button write>` (disabled, with `READ_ONLY_REASON`, while impersonating). Reads still work.
- **Parity.** A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR.
- **OpenAPI.** Every operation a sub-plan calls gets request and response schemas, checked by `checkSchema` against the Go type. Remove its `x-portcullis-schema: todo` and add the `client.ts` type aliases.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.
- **3c's own constraints:**
  - **A secret is never put back into markup, state that outlives the field, the URL or storage.** A password field keeps only what the admin types. Discard, a save or leaving the tab empties it.
  - **Values are canonical** as in the old code: sizes in bytes, durations in seconds, `unlimited`. The old `sizeBytes`, `showSize`, `durSeconds` and `showDur` are ported verbatim.
  - **The preview** is debounced 400 ms after the last edit (`DEBOUNCE_MS`). A preview finishing never swallows a Save or Discard click: the buttons keep their nodes and are never disabled by a preview in flight.
  - **The save body** is the old `body(st)`, byte for byte (same keys, same omissions). The Go side doesn't change for it.

## Review Focus

1. **Settings changed elsewhere between load and save.** The record revision or panel is stale and the server answers 409. The bar shows "Refused (409): …" with the field it names. The draft is kept, and *Reload* refetches the panel and asks before dropping the draft. Pinned in Task 8.
2. **A preview in flight when Save is clicked.** The Save click still saves: no lost click, no double save. A preview that answers after the save doesn't overwrite the bar of the newer state. Pinned in Task 8.
3. **A typed secret, then Discard / another tab / Back.** The password input is empty when the admin returns. The value is never in the DOM after Discard, never in the URL, `localStorage`, `sessionStorage` or `console`. Pinned in Task 4 (unit) and Task 10 (e2e).
4. **A records group at its maximum** (16 shares). *Add share* is disabled and "At most 16 shares." is shown. Removing one re-enables it, and *Undo* puts the record back in its old place. Pinned in Task 5.
5. **Env names the server refuses** (`my_var`, `9X`, `PORTCULLIS_X`, an empty name). The add form refuses them inline with "MY_VARIABLE: names are A–Z, 0–9 and “_”, and can't start with PORTCULLIS_.", and sends nothing. A server refusal of a valid-looking name shows at that row. Pinned in Task 9.
6. **Impersonation.** Save, Discard, Retry, every editor, Generate / Replace / Clear, Add share, Override… / Save / Reset / Remove, Save override, Restart app… and Run are all disabled with the reason. The tab still reads. Pinned in Task 10.

---

### Task 1: Structured refusals: `field` and `code` (Go), and `ApiError.field` / `code`

**Files:**
- Modify (first, as a separate docs PR): contract §11.9 "Create body" and "Refusals", and §13 "Saving settings", in the docs repo and the Hub copy.
- Create: `internal/hub/fielderr.go`.
- Modify: the refusal sites in `internal/hub/` (instance create, `setup.go`, settings save and preview, records, ports, sign-in, public access), `internal/httpapi/server.go` (`writeErr`), `api/openapi.yaml` (`Error` gains `field`, `code`), `ui/packages/api/src/client.ts`.
- Test: `internal/hub/fielderr_test.go`, `internal/httpapi/refusals_test.go`, `ui/packages/api/src/client.test.ts`.

**Interfaces:**
- Produces:

```go
// FieldError is a refusal that names what it concerns (§11.9, §13).
type FieldError struct {
	Status int
	Field  string // see the grammar below; "" = the form as a whole
	Code   string // required | invalid | taken | in_use | fixed | unknown | not_allowed | privileged | too_many | stale | syncing
	Msg    string
}
func (e *FieldError) Error() string   // Msg, unchanged from today's text
func (e *FieldError) HTTPStatus() int
func fieldErr(status int, field, code, format string, a ...any) error
```

- **The field grammar:**
  - **Setup:** `label`, `id`, `hosts`, `hosts.<router>`, `groups`, `groups.users`, `groups.admins`, `setup.<key>`, `server`, `priority`.
  - **Settings:** `settings.<key>`, `settings.<key>.group.<group>`, `settings.<key>.record.<id>.<field>`, `settings.<key>.person.<user>`, `ports.<key>`, `sign_in`, `sign_in_template`, `public_access`.
- **`writeErr`** answers a `*FieldError` as `application/json` `{"error": Msg, "field": Field, "code": Code}` with its status. The message text is today's, so the CLI and MCP tools, which show `error`, see no change.
- **`ApiError`** gains `field?: string` and `code?: string`, read by `unwrap` from the JSON body.

- [ ] **Step 1: Write the failing Go tests.**
  - `TestSetupRefusalsNameTheirField`: one row per pattern of the old `setupErrorField` (`web/index.html:4891–4913`). Each refusal (the instance exists, a hostname used by another app, an unknown group, a setup choice refused, a fixed choice, the label, the template source syncing) gives its `field` and `code`:
    - `id`/`taken`;
    - `hosts.office`/`in_use`;
    - `groups.users`/`unknown`;
    - `setup.profile`/`not_allowed`;
    - `setup.data`/`fixed`;
    - `label`/`required`;
    - `""`/`syncing`.
  - `TestSettingsRefusalsNameTheirField`:
    - `setting <key>: …` → `settings.<key>`;
    - a per-group refusal → `settings.quota.group.guests`/`unknown` (the stale group of the mockup);
    - a record field → `settings.shares.record.<id>.name`/`required`;
    - a privileged group → `settings.admin_role.group.family_kids`/`privileged`;
    - the sign-in template pick → `sign_in_template`;
    - a port → `ports.SMB`.
  - `TestWriteErrFieldErrorJSON`: the status, `Content-Type` and body.
  - `TestFieldErrorKeepsMessage`: `Error()` equals today's text for each row (the MCP tools' output is unchanged).
- [ ] **Step 2: Write the failing client test** `ApiError carries field and code`.
- [ ] **Step 3:** Run `go test ./internal/hub/ -run 'Refusals|FieldError' ./internal/httpapi/ -run WriteErrFieldError` and `cd ui && npx vitest run packages/api`. Expected: FAIL.
- [ ] **Step 4: Implement.** Replace each `statusErr(...)` refusal at those sites with `fieldErr(...)`, keeping the text.
- [ ] **Step 5:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm test -w packages/api`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): setup and settings refusals name their field and code`.

### Task 2: OpenAPI schemas for 3c's operations

**Files:**
- Modify: `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.

| Operation | Request → response |
|---|---|
| `putInstancesByIdSettings` | `SettingsBody` → `SaveResult` |
| `postInstancesByIdSettingsPreview` | `SettingsBody` → `Preview` |
| `postInstancesByIdSettingsRetry` | `{}` → `SaveResult` |
| `postInstancesByIdSettingsRecordsByKey` | `{rev}` → `{id, rev}` |
| `putInstancesByIdSettingsEntriesByKeyByUser` | `{value}` → `EntryView` |
| `deleteInstancesByIdSettingsEntriesByKeyByUser` | → `{}` |
| `getInstancesByIdSignin` | → `InstanceSignIn` |
| `getInstancesByIdEnv` | → `EnvView` |
| `putInstancesByIdEnvByName` | `{value}` → `EnvView` |
| `deleteInstancesByIdEnvByName` | → `EnvView` |
| `getTemplatesComposeById` | → `ComposeView` |
| `putTemplatesComposeById` | `{override}` → `ComposeView` |
| `postTemplatesExecById` | `{service, command}` → `{output}` |
| `postTemplatesRestartById` | `{}` → 202 `AsyncOp` |
| `getFolders` | → `FolderView[]` |

- [ ] **Step 1: Write the failing test** `TestOpenAPISettingsExpertSchemas`: `checkSchema` for each row against the handler's types (lift anonymous bodies).
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run OpenAPISettingsExpert`. Expected: FAIL.
- [ ] **Step 3:** Write the schemas. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 4:** Run the same test and `cd ui && npm run typecheck`. Expected: PASS. The todo count drops by 15.
- [ ] **Step 5: Commit** `feat(api): OpenAPI schemas for the Settings and Expert operations`.

### Task 3: The settings draft model

**Files:**
- Create in `ui/apps/hub/lib/settings/`: `values.ts` (the canonical values and `APPLIES`, `NO_RESTART_TEXT`, `SKIP_TEXT`, `RESOLVE_LABEL`, `UNRESOLVED`, verbatim), `draft.ts`, `records.ts`, `groups.ts`, `errors.ts`.
- Test: `ui/apps/hub/test/settings-values.test.ts`, `settings-draft.test.ts`, `settings-records.test.ts`, `settings-groups.test.ts`, `settings-errors.test.ts`.

**Interfaces:**
- **`values.ts`:** `sizeBytes`, `showSize`, `durSeconds`, `showDur`, `canonical(o, raw)`, `choiceLabel(o, v)`, all ports of the old functions.
- **`draft.ts`:**
  - `type Draft = { panel: SettingsPanel; values: Record<string, unknown>; secrets: Record<string, SecretEdit>; groups: Record<string, GroupRow[]>; records: Record<string, RecordsDraft>; ports: Record<string, string>; access: AccessDraft; signinTemplate?: string }`;
  - `initDraft(p: SettingsPanel, signin?: InstanceSignIn): Draft`;
  - `isDirty(d): boolean`;
  - `body(d): SettingsBody`: the old `body(st)`;
  - `effectText(d, preview?: Preview): string`: the old `effectText`, e.g. "Saving reloads Samba · Home".
  - `type SecretEdit = {mode: 'keep' | 'replace' | 'generate' | 'clear'; value?: string}`.
- **`records.ts`** follows contract §13.20 and the old `st.records` comment (`web/settings.js:1122–1140`):
  - `addRecord(d, key, reserved: {id, rev})`;
  - `removeRecord(d, key, id)`;
  - `undoRemove(d, key, id)`: back to its old index;
  - `moveRecord(d, key, id, dir: -1 | 1)`;
  - `served(o, r): {served: boolean; why?: string}`: "Not served: not saved yet", "Give the share a name.";
  - `recordLabel(o, r, index)`: "Share 2 · Paperwork";
  - `recordLines(d, preview)`: the bar's record lines (the mockup's "Adds the share …", "Removes the share Old scans: 3 people lose access to it").
- **`groups.ts`:**
  - `GroupRow = {uid: string; group: string; value: unknown}`;
  - `moveRow`, `addRow`, `removeRow`;
  - `staleRows(rows, directory): string[]`;
  - `whoGetsWhat(rows, resolve, directory, page, size = 3): {rows: {user, value, from, also?}[]; total: number}`: the old `RESOLVE_LABEL` rules, paged (`data-who-list`).
- **`errors.ts`:**
  - `fieldKey(err: ApiError): string | undefined`: maps Task 1's `field` to a draft key (`settings.<key>` → `<key>`; `…group.<g>` → a row key `<key>\u0000<uid>`; `…record.<id>.<f>` → `<key>/<id>/<f>`; `sign_in_template` → `signin-pick`);
  - `barError(err, label)`: "Refused (409): see <label>." or "See <label>.", as the old `placeError`.

- [ ] **Step 1: Write the failing tests:**
  - `canonical values` (the old round trips);
  - `body matches the old body for the Samba fixture` (a golden JSON from the old `body(st)` with the same edits, recorded once from the old UI's Node harness in `webui_records_test.go`);
  - `records: add, remove, undo to the old place, move` (TestRecordsBodyJS, TestRecordAddedJS, TestRecordEditJS);
  - `served words`;
  - `records html words` (TestRecordsHtmlJS: the labels and the "served once its required fields are set…" rule);
  - `who gets what pages 1–3 of 9 with the giving group`;
  - `stale group row`;
  - `fieldKey maps each grammar form`;
  - `effectText words`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/settings-`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): settings draft model: values, records, per-group rows, errors by field`.

### Task 4: The option editors

**Files:**
- Create in `ui/apps/hub/components/settings/editors/`: `option-field.tsx` (the frame: label, `applies` tag, scope tags, description, the `data-err-for` slot), `bool.tsx`, `enum.tsx`, `multi.tsx`, `size.tsx` (num + unit + unlimited), `int.tsx`, `lines.tsx`, `json.tsx`, `text.tsx`, `pick.tsx` (group and person pickers), `folder.tsx`, `secret.tsx`, `memory-hint.tsx`, each with a `*.test.tsx`.

**Interfaces:**
- **`<OptionField o: SettingsOption error?: string>`:**
  - the wrapper `data-opt="<key>"`;
  - the head: the label, `APPLIES[o.applies]` and the scope tags (per person, per group, entered by each person, privileged, records, secret, 🔒 fixed after the first start);
  - the error slot `data-err-for="<key>"`;
  - every editor sits inside `data-ed="<key>"`.
- **Each editor:** `({o, value, onChange, disabled}) => JSX`. The inputs carry `data-part`:
  - `bool`: a switch;
  - `enum`: radios;
  - `multi`: checkboxes;
  - `num` + `unit` + `unl` (size and duration);
  - `int`;
  - `lines`;
  - `json` (with the inline "Not valid JSON: <message> at line <l>, column <c>.");
  - `text`.
- **`<Pick kind: 'group' | 'person'>`:** `data-pick="group|person"` with `data-pick-population`, a combobox over `useDirectory()`.
- **`<FolderPick>`:** `data-folder-pick`. The current folder "Photos (/srv/photos)" with *Change…* (`data-action="folder-change"`) opens a list from `GET /api/folders`, plus *Use the default* (`data-action="use-default"`).
- **`<SecretEditor o state: {set, updated_at, generated}>`:**
  - "Set (updated <date>, generated)", then *Replace* (`data-action="secret-replace"`, which opens a `type=password` input `data-secret-input` with Cancel / `data-action="secret-undo"`), *Generate* (`data-action="secret-generate"`) and *Clear…* (`data-action="secret-clear"`);
  - *Clear…* asks `confirm({title: 'Clear <label>?', body: 'The app loses this secret when you save.', confirmLabel: 'Clear when I save', danger: true})`;
  - the typed value lives only in the input's own state and the draft's `SecretEdit`, never in a rendered attribute.
- **`<MemoryHint o value usage>`** (`data-mem-hint`) is the old memory hint (TestSettingsMemoryHint): "Small adds up to 256 MiB of memory (samba).", plus "… more than this server has free (1.4 GiB)." in the warn colour.

- [ ] **Step 1: Write the failing tests:**
  - `each data-part renders and reports canonical values` (one test per part: `bool`, `enum`, `multi`, `num`, `unit`, `unl`, `int`, `lines`, `json`, `text`);
  - `json shows the parse error at line and column`;
  - `pickers list groups and people` (`data-pick="group"`, `data-pick="person"`, `data-pick-population`);
  - `folder change and use default`;
  - `secret: Replace shows a password field, Cancel empties it`;
  - `secret: Clear asks with the old words`;
  - `a secret typed then unmounted is not in the DOM` (Review Focus 3);
  - `memory hint words and warn`;
  - vitest-axe per editor.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/settings/editors`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the editor lines.
- [ ] **Step 6: Commit** `feat(ui): settings option editors (shared with the setup form)`.

### Task 5: Records groups

**Files:**
- Create: `ui/apps/hub/components/settings/records-group.tsx` and its test.

**Interfaces:**
- **`<RecordsGroup o draft dispatch>`** (`data-records="<key>"`):
  - one card per record (`data-record="<id>"`, title `data-record-title`: "Share 1 · Family photos"), with the served badge or "Not served: <why>";
  - the record's fields are Task 4's editors;
  - ↑ (`data-action="row-up"`), ↓ (`row-down`) and Remove (`row-remove`) are real 44 px buttons, on their own row on the phone;
  - a removed record becomes "Removed when you save: <label> (no file is deleted)." with *Undo* (`data-action="record-undo" data-id`). There is no confirm (ruling, notes 2.3);
  - a new record is a dashed card;
  - *Add <noun>* (`data-action="record-add"`) POSTs `records/<key> {rev}` and adds the reserved record;
  - "At most <max> <nouns>." and "A <noun> is served once its required fields are set and it has <fields>." are shown under it.
- The old "Remove <name>?" confirm (settings.js:1916) is replaced by the undoable removal. Its parity line is ticked by the Undo test.

- [ ] **Step 1: Write the failing tests:**
  - `cards with served and not-served words`;
  - `remove shows the pending line; Undo restores it in place`;
  - `add reserves a record and shows a dashed card`;
  - `at the max, Add is disabled with At most 16 shares.` (Review Focus 4);
  - `↑ ↓ move and keep focus on the moved card's button`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/settings/records-group.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the records lines.
- [ ] **Step 6: Commit** `feat(ui): settings records groups with undoable removal`.

### Task 6: Per-group priority lists, who gets what, per-person entries

**Files:**
- Create: `ui/apps/hub/components/settings/group-rows.tsx`, `who-gets-what.tsx`, `person-entries.tsx`, each with a test.

**Interfaces:**
- **`<GroupRows o rows>`** (`data-row-group="<key>"`, rows `data-rows`):
  - each row (`data-row="<uid>" data-uid`) has a grip (`data-handle`, drag plus keyboard), its rank "1.", the group `<Pick kind="group">`, the value editor, and ▲ / ▼ / ✕ (`row-up`, `row-down`, `row-remove`);
  - "Everyone else with access" is last;
  - *Add group* (`data-action="row-add"`);
  - a stale group's error shows under its row at once;
  - the resolve choice (`data-resolve`, `RESOLVE_LABEL`);
  - a refused group shows `data-refused-group` with the server's words ("Can't grant a privileged value: family_kids — …").
- **`<WhoGetsWhat>`** (`data-who-list`, rows `data-who`): "Who gets what · <n> people", with a search (`data-who-search`), *Previous* / *Next* (`who-prev` / `who-next`) and "1–3 of 9".
- **`<PersonEntries o>`** (`data-entries`):
  - the count line `data-entries-count`: "3 of 4 people with access have entered one";
  - a search (`data-entry-search`) over the list (`data-entries-list`);
  - three sections: delivered (`data-entries-delivered`), "Stored, not delivered" (`data-entries-stored`) and "Not set" (`data-entries-notset`);
  - each row (`data-entry-row`, `data-user`) shows its masked value and date, with *Edit* (`entry-edit`) and *Clear…* (`entry-clear`);
  - the edit form (`data-entry-edit`) has Save / Cancel (`entry-save` / `entry-cancel`);
  - errors show in `data-entry-error`;
  - *Clear…* asks the old "Clear <user>'s <label>? The app stops …" confirm (settings.js:1862);
  - Save PUTs `entries/<key>/<user> {value}`, and Clear DELETEs.

- [ ] **Step 1: Write the failing tests:**
  - `rows move by keyboard and buttons; ranks follow`;
  - `stale group error under the row`;
  - `privileged refusal shows data-refused-group`;
  - `who gets what pages and searches`;
  - `entries sections, edit saves, clear asks with the old words`;
  - `values are masked`: no full value is in the DOM;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/settings/group-rows.test.tsx apps/hub/components/settings/who-gets-what.test.tsx apps/hub/components/settings/person-entries.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the group-row, who and entry lines.
- [ ] **Step 6: Commit** `feat(ui): per-group priority lists, who gets what, per-person entries`.

### Task 7: Sign-in mode, the sign-in template, public exceptions, host ports

**Files:**
- Create: `ui/apps/hub/components/settings/signin-mode.tsx`, `signin-template.tsx`, `public-exceptions.tsx`, `host-ports.tsx`, each with a test.

**Interfaces:**
- **`<SignInMode si>`** is the old `renderSignIn`. Radios `data-signin-toggle`: "Portcullis sign-in, then the app's own login" and "App's own login only". The native choice's warning and "Save to apply: …" are verbatim; it is disabled with its reason when `!si.allow_without_gateway`.
- **`<SignInTemplate>`** is the old `PortcullisSignIn.instanceHtml`. A select `data-signin-pick` with the methods, the "<n> people with access can't meet it: <names> (…)" line, a link to Sign-in methods ↗, and the error slot `data-signin-pick-err`.
- **`<PublicExceptions pa>`** is the old `renderPublicBlock`:
  - the description and the protected-tier warning, verbatim;
  - "Allow public exceptions" with the radios: template default, Only listed shares, All shares;
  - "Listed shares (<n>/<max>):", each token `<Mono>` with Remove (`data-pub-token-remove`);
  - the add input `data-public-id`, validated against `[A-Za-z0-9]{15}` with the old message;
  - the "Active: …" line.
- **`<HostPorts defs ports>`** (`data-port="<key>"`):
  - per port, "<label> <proto> <LAN only> → :<container>", with the host input (`data-unit` for the bind address) and *Reset* (`data-action="port-reset"`);
  - "Leave the host port empty to disable this binding.";
  - the LAN-only warning per port, as drawn.

- [ ] **Step 1: Write the failing tests:**
  - `sign-in mode words and the native warning`;
  - `template pick lists people who can't meet it`;
  - `public exceptions: token rule, remove, active line`;
  - `ports reset and LAN-only warning`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/settings/signin-mode.test.tsx apps/hub/components/settings/signin-template.test.tsx apps/hub/components/settings/public-exceptions.test.tsx apps/hub/components/settings/host-ports.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the sign-in, public and port lines.
- [ ] **Step 6: Commit** `feat(ui): sign-in mode and template, public exceptions, host ports`.

### Task 8: The Settings tab: deliveries, sections, the save bar, server errors, `?opt=`

**Files:**
- Create: `ui/apps/hub/components/settings/settings-tab.tsx`, `deliveries-strip.tsx`, `save-bar.tsx`, `section-nav.tsx`, each with a test.
- Modify: 3b's tab registry (`settings` → `<SettingsTab>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`<SettingsTab id>`** is a `<form data-ps-form noValidate>`. In order:
  - the deliveries strip `data-ps-strip`: "Deliveries · <state>" with *Retry* (`data-action="retry"`, POST `/settings/retry`), then one line per unit with its result (`SKIP_TEXT`) and time;
  - the flash `data-ps-flash`, after a save;
  - a section strip (`section-nav`, desktop only);
  - the sign-in blocks (Task 7);
  - the template's sections as cards (Task 4's editors, Task 5's records, Task 6's rows and entries);
  - host ports;
  - the sticky save bar.
- **`<SaveBar>`** (`data-ps-bar`) is sticky at the bottom of the viewport:
  - the effect `data-ps-effect` ("Saving reloads Samba · Home");
  - the record lines `data-ps-records`;
  - the person-value changes `data-ps-changes` ("Quota: 2 people get a new value");
  - the blocking error `data-ps-bar-error` ("Fix the marked values first." or the server's);
  - the text `data-ps-bar-text`;
  - *Discard* (`data-action="discard"`) and *Save* (`data-action="save"`).
  - On the phone it spans the width, with two equal buttons.
- **The preview:** POST `/settings/preview` with `body(d)`, 400 ms after the last edit. The bar text follows the newest request only. A sequence number drops stale answers (Review Focus 2).
- **Save:** PUT `body(d)`. On success, refetch the panel and show the flash. A secret's input is emptied.
- **On an `ApiError`:** if `fieldKey(err)` is set, the message shows at that field, row or record field, and the bar says `barError`; otherwise it shows in the bar. A 409 offers *Reload* (Review Focus 1).
- **`?opt=<key>`** scrolls to `[data-opt="<key>"]` and flashes it once (the old `data-opt` deep link). An unknown key gets the inline note "No setting <key>: showing all".
- **The leave guard:** `useLeaveGuard('settings', isDirty(d), instName)`.
- **The privileged-group refusal** shows inline (Task 6).

- [ ] **Step 1: Write the failing tests.** Use the Samba and Nextcloud fixtures from `instance-settings.html`.
  - `renders strip, sections, ports and the bar`.
  - `retry posts and shows the run`.
  - `editing debounces one preview after 400 ms and shows the bar lines`.
  - `Save during a preview still saves once` (Review Focus 2).
  - `a stale preview answer doesn't overwrite the bar`.
  - `server error with field lands at the field; without field in the bar`.
  - `409 offers Reload and keeps the draft` (Review Focus 1).
  - `Discard restores the panel and empties secrets` (Review Focus 3).
  - `?opt=shares scrolls and flashes; unknown opt note`.
  - `dirty settings make leaving ask` (3b's guard).
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/settings/settings-tab.test.tsx apps/hub/components/settings/save-bar.test.tsx apps/hub/components/settings/deliveries-strip.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the form, bar, strip, retry and opt lines.
- [ ] **Step 6: Commit** `feat(ui): Settings tab with deliveries, the sticky save bar and field-placed refusals`.

### Task 9: The Expert tab

**Files:**
- Create in `ui/apps/hub/components/expert/`: `expert-tab.tsx`, `env-table.tsx`, `compose-layers.tsx`, `container-shell.tsx`, each with a test.
- Create: `ui/apps/hub/lib/expert/env.ts` (test `ui/apps/hub/test/expert-env.test.ts`).
- Modify: 3b's registry (`expert` → `<ExpertTab>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`env.ts`:**
  - `ENV_NAME_RE = /^[A-Z_][A-Z0-9_]*$/` and the `PORTCULLIS_` prefix rule, with the message "MY_VARIABLE: names are A–Z, 0–9 and “_”, and can't start with PORTCULLIS_.";
  - `envRows(v: EnvView): EnvRow[]`, where `EnvRow = {name; default?: string; source: 'template' | 'hub' | 'settings' | 'yours' | 'secret'; value?: string; state: 'default' | 'overridden' | 'added'; locked?: {why: string; link?: string}}`;
  - the locked words: "set by the Hub — can't be overridden"; "set by a setting — change it under Settings", with the link `?tab=settings`.
- **`<EnvTable id>`** (`data-env-box`):
  - the sentence "Your values are written after every template, Hub and Settings value; an enabled app restarts.";
  - four columns (`data-env-row="<name>"`):
    - the variable (`<Mono>`);
    - its default and source; a secret's default stays "set (hidden)";
    - your value with its state (`data-env-cell`, `data-env-override`);
    - the actions: *Override…* (which opens `data-env-input`), *Save* (`data-env-set`), *Reset to default* (`data-env-reset`), *Remove* for an added one, *Cancel* (`data-env-cancel`);
  - a locked row shows the lock icon and its words;
  - "Add your own variable" (`data-env-add-open`) opens `data-env-add-form` with name (`data-env-new-name`) and value (`data-env-new-value`), *Add* (`data-env-add`) and *Cancel* (`data-env-add-cancel`);
  - messages show in `data-env-msg` ("PHP_MEMORY_LIMIT saved — the app restarts.");
  - below `md`, each variable is a stacked card with Save and Reset sharing the row.
- **`<ComposeLayers id>`:**
  - the command line `docker compose -f …` in `<Mono>`;
  - layer 1, the template's compose (read-only, folded);
  - layer 2, the Hub override (read-only, folded);
  - layer 3, the custom override: open, with its rules, a textarea (`data-x-override`), *Save override* (`data-x-save-override`, PUT `/api/templates/compose/{id}`), *Restart app…* (`data-x-restart`; a `confirm`, then POST `/api/templates/restart/{id}`, then the sheet) and `data-x-override-msg` ("Saved — restart to apply").
- **`<ContainerShell id services>`:**
  - "Runs one command in a container (no interactive programs). Audited.";
  - the service select `data-x-term-svc`, the command input `data-x-term-cmd` and *Run*;
  - the output `<pre data-x-term-out>` (redacted by the server).
- **The leave guard** registers while an override or an add form holds edits.

- [ ] **Step 1: Write the failing tests:**
  - `env rows: sources, states and locks with links`;
  - `Override… then Save PUTs the value; Reset DELETEs`;
  - `add form refuses bad names inline and sends nothing` (Review Focus 5);
  - `a server refusal shows at the row`;
  - `phone: rows stack`;
  - `compose layers fold, override saves, restart asks then opens the sheet`;
  - `shell runs and shows the output as text`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/expert apps/hub/test/expert-env.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the env, `data-x-*` and Plan 1 `data-env-new-*` lines.
- [ ] **Step 6: Commit** `feat(ui): Expert tab with the env-override table, compose layers and the container shell`.

### Task 10: Playwright suite for 3c, and the parity check

**Files:**
- Create: `ui/e2e/settings-tab.spec.ts`, `ui/e2e/expert.spec.ts`, `ui/e2e/settings-fixtures.ts`.
- Create the fixtures: `_api_instances_samba_settings.json`, `_api_instances_nextcloud-family_settings.json`, `_api_instances_nextcloud-family_signin.json`, `_api_instances_nextcloud-family_env.json`, `_api_templates_compose_nextcloud-family.json`, `_api_folders.json`.

**Interfaces:**
- `routeSettings(page, scenario: 'samba' | 'nextcloud' | 'conflict' | 'impersonating')`.

- [ ] **Step 1: Write the failing specs.** For each project and theme:
  - `samba settings`: add a share, remove one, then Undo; the save bar stays in view while scrolling (its `getBoundingClientRect().bottom` equals the viewport height); axe passes; no horizontal scroll at 390 px.
  - `old hash #apps/samba/settings/shares` scrolls to and flashes Shares.
  - `secret never stays` (Review Focus 3): type into Replace → Discard → the input is empty, and `page.content()` lacks the typed string; the same after navigating away and back. Assert that `localStorage` and `sessionStorage` lack it.
  - `conflict` (Review Focus 1).
  - `expert`: add `my_var` → the inline error and no request; add `MY_VAR` → PUT.
  - `impersonating` (Review Focus 6).
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test settings-tab.spec.ts expert.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and the route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS.
- [ ] **Step 6: Commit** `test(ui): Settings and Expert Playwright suites`.

---

## Parity map (3c)

The key is `Apps, Marketplace, instance pages (Plan 3) | <item>`. Paths are under `ui/apps/hub/` unless they say otherwise. One tick covers every line that shares a key (for example `hook data-part` at index.html:4847 and settings.js:465).

| Old item(s) | Task | New test |
|---|---|---|
| test `TestRecordsBodyJS`, `TestRecordAddedJS`, `TestRecordEditJS` | 3 | `test/settings-records.test.ts::records: add, remove, undo to the old place, move` |
| test `TestRecordsHtmlJS` | 3 | `test/settings-records.test.ts::records html words` |
| test `TestSettingsMemoryHint`, hook `data-mem-hint` | 4 | `components/settings/editors/memory-hint.test.tsx::memory hint words and warn` |
| hooks `data-opt`, `data-err-for`, `data-ed`, `data-where`, `data-key` | 4 | `editors/option-field.test.tsx::each data-part renders and reports canonical values` |
| hook `data-part`, values `data-part="bool"`, `"enum"`, `"multi"`, `"num"`, `"unit"`, `"unl"`, `"int"`, `"lines"`, `"json"`, `"text"` | 4 | `editors/*.test.tsx::each data-part renders and reports canonical values` (one test file per part, same test name) |
| hooks `data-pick`, `data-pick-population`, values `data-pick="group"`, `data-pick="person"` | 4 | `editors/pick.test.tsx::pickers list groups and people` |
| hooks `data-folder-pick`, values `data-action="folder-change"`, `data-action="use-default"` | 4 | `editors/folder.test.tsx::folder change and use default` |
| hooks `data-action`, `data-secret-input`, values `data-action="secret-replace"`, `"secret-undo"`, `"secret-generate"` | 4 | `editors/secret.test.tsx::secret: Replace shows a password field, Cancel empties it` |
| value `data-action="secret-clear"`, confirm `'Clear ' + (o.label \|\| key) + '? The app loses this secret when you save.'` | 4 | `editors/secret.test.tsx::secret: Clear asks with the old words` |
| hooks `data-records`, `data-record`, `data-record-title` (`data-id`, a key shared with marketplace.js:187, is ticked by 3a), values `data-action="record-add"`, `"record-undo"`, confirm `'Remove ' + name + '? It stops being served when you save. No file is deleted.'` | 5 | `components/settings/records-group.test.tsx::remove shows the pending line; Undo restores it in place` |
| hooks `data-row-group`, `data-rows`, `data-row`, `data-uid`, `data-handle`, values `data-action="row-up"`, `"row-down"`, `"row-remove"`, `"row-add"` | 6 | `group-rows.test.tsx::rows move by keyboard and buttons; ranks follow` |
| hooks `data-refused-group`, `data-resolve` | 6 | `group-rows.test.tsx::privileged refusal shows data-refused-group` |
| hooks `data-who-list`, `data-who`, `data-who-search`, values `data-action="who-prev"`, `"who-next"` | 6 | `who-gets-what.test.tsx::who gets what pages and searches` |
| hooks `data-entries`, `data-entries-count`, `data-entry-search`, `data-entries-list`, `data-entry-error`, `data-entries-delivered`, `data-entries-stored`, `data-entries-notset`, `data-entry-row`, `data-entry-edit`, `data-user`, values `data-action="entry-save"`, `"entry-cancel"`, `"entry-edit"`, `"entry-clear"`, confirm `'Clear ' + b.dataset.user + "'s " + … + '? The app stops …` | 6 | `person-entries.test.tsx::entries sections, edit saves, clear asks with the old words` |
| hooks `data-signin-toggle` | 7 | `signin-mode.test.tsx::sign-in mode words and the native warning` |
| hooks `data-signin-pick`, `data-signin-pick-err` | 7 | `signin-template.test.tsx::template pick lists people who can't meet it` |
| hooks `data-public-id`, `data-pub-token-remove` | 7 | `public-exceptions.test.tsx::public exceptions: token rule, remove, active line` |
| hooks `data-port`, `data-unit`, value `data-action="port-reset"` | 7 | `host-ports.test.tsx::ports reset and LAN-only warning` |
| hooks `data-ps-form`, `data-ps-strip`, `data-ps-flash` | 8 | `settings-tab.test.tsx::renders strip, sections, ports and the bar` |
| value `data-action="retry"` | 8 | `deliveries-strip.test.tsx::retry posts and shows the run` |
| hooks `data-ps-bar`, `data-ps-bar-text`, `data-ps-effect`, `data-ps-changes`, `data-ps-records`, `data-ps-bar-error`, value `data-action="save"` | 8 | `save-bar.test.tsx::editing debounces one preview after 400 ms and shows the bar lines` |
| value `data-action="discard"` | 8 | `settings-tab.test.tsx::Discard restores the panel and empties secrets` |
| hooks `data-env-box`, `data-env-row`, `data-env-cell`, `data-env-override`, `data-env-input`, `data-env-set`, `data-env-reset`, `data-env-cancel` | 9 | `components/expert/env-table.test.tsx::Override… then Save PUTs the value; Reset DELETEs` |
| hooks `data-env-add-form`, `data-env-add`, `data-env-add-cancel`, `data-env-add-open`, `data-env-msg` | 9 | `env-table.test.tsx::add form refuses bad names inline and sends nothing` |
| hooks `data-x-override`, `data-x-save-override`, `data-x-restart`, `data-x-override-msg` | 9 | `compose-layers.test.tsx::compose layers fold, override saves, restart asks then opens the sheet` |
| hooks `data-x-term-out`, `data-x-term-svc`, `data-x-term-cmd` | 9 | `container-shell.test.tsx::shell runs and shows the output as text` |

Task 9 also ticks the Plan 1 lines `hook data-env-new-name` and `hook data-env-new-value` with `env-table.test.tsx::add form refuses bad names inline and sends nothing`.

## Done when

- Tasks 1–10 are merged in one reviewed PR on main, after Task 1's docs PR, and CI is green.
- `parity.mjs --check` passes, with this map's lines ticked.
- The todo count drops by 15.
- `setupErrorField` has no new-UI counterpart: 3d places setup errors from `field`.
