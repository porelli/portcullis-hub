# Next.js UI — Plan 9d: people.<domain> Org chart and Setup (fields, permissions) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build two pages:
- **`/org/`**, the org chart. It is a tree by a person field, with "Chart by" when there are several such fields. Under the tree it lists the people with no manager and no reports, the manager loops (amber, with the words "manager loop"), and anyone left over.
- **`/setup/`**, for admins only:
  - the service-account note;
  - the Fields card, edited in-row on desktop and through an Edit sheet on a phone;
  - the New field sheet;
  - Delete field, behind the typed name;
  - the Permissions card, with its five delegated permissions in the old order, `sign_in_help` included.

On the Go side, the "field is used in rules of …" refusal names its groups as structured `in_use` refs (7.0's `X-Portcullis-Error-By`), so the dialog can link them without parsing the text. Tick this sub-plan's 15 lines.

**Starts after 9.0 is merged.** It is independent of 9a, 9b, 9c, 9e, 9f and 9g. It replaces only `ui/apps/people/app/org/page.tsx` and the admin branch of `ui/apps/people/app/setup/page.tsx`.

| Sub-plan | File |
|---|---|
| 9.0 | `2026-12-22-nextjs-ui-people-shell.md` |
| **9d** | `2026-12-22-nextjs-ui-people-org.md` (this) |

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `Sheet`, `Dialog`, `Input`, `Mono`, `EmptyState`, `toast`, `Button write`, `useCanWrite`, `READ_ONLY_REASON`, `useMediaQuery`, `expectNoA11yViolations`, `expectNoHorizontalScroll`.
- **Plan 2:** `typedConfirm` (`onApprove`, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `DataTable`'s `renderCard`, `parity-ticks.json`.
- **Plan 3:** 3b's `useLeaveGuard(key, dirty, name)`; 3c's `ApiError.field` / `code`.
- **Plan 7.0:** `setErrorHeaders`, `hub.InUse` / `hub.InUseRef` / `InUseBy`, `X-Portcullis-Error-By`, `ApiError.by`.
- **9.0:** `PeopleShell`, `useRoles` / `has`, `personHref` / `groupHref`, the `/setup/` page's non-admin branch ("Setup is for administrators."), the page roots' `data-panel`, `routePeople` / `people-fixtures.ts`, and the `['directory']` read of `GET /api/directory` that `PickInput` uses.

**Architecture:**
- **Go:** `directory.Error` gains `UsedBy []string` (group names). `DeleteField`'s "field is used in rules of %s" refusal sets it, and its text and its 409 don't change. `dirErr` writes it through 7.0's `setErrorHeaders` as `in_use` with `group:<name>` refs. `hub.InUseRef.Kind` gains `group`.
- **UI:**
  - pure models in `ui/apps/people/lib/org/` (`chart.ts`) and `ui/apps/people/lib/setup/` (`fields.ts`, `perms.ts`);
  - components in `ui/apps/people/components/org/` and `ui/apps/people/components/setup/`.
  - Both pages read `GET /api/directory` under the shared `['directory']` key. Each write invalidates it.
  - The org chart is computed in the browser from `users[].attrs` and the API's `cycles`, as today: this is data, not text.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Icons are lucide (`Network`, `TriangleAlert`, `Settings`, `Plus`, `Pencil`, `Trash2`, `Zap`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22): `.superpowers/brainstorm/plan9-people/content/org-setup.html`, its generator `../gen/setup.py` (`org`, `org_empty`, `PERMS`, `setup_page`, `new_field_sheet`, the delete dialog in `build`), and `../gen/pdata.py` (`FIELDS`, `PEOPLE`). Their words are the copy.
- **The old UI:** `web/directory.js` 2704–2853 (`personFields`, `renderOrg`, `renderSetup`, `syncNewFieldForm`), 2931–2965 (`saveField`, `createField`), 3344–3354 (`field-save`, `field-delete` with `typed(…)`, `perm-save`), 3412–3415 (`kind`, `org-field`), and the `PERMS` table; `internal/httpapi/webui_mysignin_test.go` (`TestPermissionsTableListsSignInHelp`).
- **Go:** `internal/httpapi/people.go` (`handleCreateField`, `handleUpdateField`, `handleDeleteField`, `handleSetPermission`), `internal/httpapi/directory.go` (`dirErr`, the routes), `internal/directory/fields.go` (`DeleteField`), `internal/directory/groups.go` (`SetPermission`'s refusals), `internal/directory/view.go` (`Overview`: `fields`, `permissions`, `cycles`, `service_user`), `internal/directory/fields_test.go` (`TestDeleteFieldInUseRefused`), `internal/httpapi/people_test.go` (`TestFieldRoutes`).
- **Contract:** §5.1 "Errors" (7.0's `X-Portcullis-Error-By`), §9.6 (fields, permissions).

## Global Constraints

These apply to the whole Plan 9 series and are repeated in every sub-plan.

- Plan 1's, Plan 2's and Plan 4's Global Constraints apply unchanged:
  - the static export and the hash-only CSP;
  - no `dangerouslySetInnerHTML`;
  - JSON content type on writes (the one multipart route, `/api/directory/import/review`, keeps its exception);
  - polling paused while hidden;
  - listener separation and the supply chain;
  - direction B, fully mobile, three engines;
  - the repo rules (Edit/Write; `rm` only with literal absolute paths, one per call; never bare `git stash`; after Go changes `go vet ./... && go test -race ./... && gofmt -l .`; after UI changes `make ui && make ui-check`);
  - Hub time (`useHubTime`, `session.time_zone`; never the browser's zone). The one exception is the impersonation lines, which are UTC ("since 10:02 UTC · until 10:32 UTC", notes ambiguity 7).
- **Where the work lands.** One Hub PR on main per sub-plan, behind `HUB_UI=next` + `HUB_DEV=1`. Merge main into the branch before opening it.
- **The contract page first.** Every API change goes in `portcullis-docs/docs/guides/integration-contracts.md` and its Hub copy `web/docs/integration-contracts.md`, in one docs PR per sub-plan, which merges before its Hub PR. The plan's first task names it.
- **API changes.** Each one ships in the sub-plan whose UI uses it first. It comes with:
  - its Go handler and tests;
  - the OpenAPI update (request and response schemas checked by `checkSchema`, and `x-portcullis-schema: todo` removed);
  - the regenerated client (`cd ui && npm run gen:api`, plus the `client.ts` aliases).

  There are no back-compat shims and no migrations until a release. A field the new UI replaces may stay for the old UI, the CLI or MCP, but nothing reads both.
- **The old UI is frozen.** `web/` isn't edited. The exception is an API change that forces a shared Go handler change; then the old UI must keep working, and its `webui_*` tests stay green. Response bodies and status codes the old UI reads don't change: new facts are added fields or headers.
- **Never weaken access control; fail closed.**
  - Every route keeps its listener and its current access rule.
  - All authorization stays on the server. A `can` flag, a role in `/api/session` or a lock icon is a hint for what to draw; the Hub still refuses.
  - An unknown role, `can` value, kind, code or enum value never enables a write or shows an action.
  - The people listener never serves a Hub page or chunk (`TestPeopleListenerHasNoAppRoutes`, `TestNextUIListenersServeOnlyTheirApp`).
  - **One exception, by design:** 9g's `/vpn/` stays reachable off the VPN, as the old VPN page and its `/vpn/assets/` were, so a person with no device can add their first one. Nothing else is widened.
- **Impersonation.**
  - Everything is read-only while impersonating, and everything stays visible. Every write is a `<Button write>` (or built on it), disabled with `READ_ONLY_REASON`. Reads still work.
  - No fresh sign-in starts while impersonating. `usePeopleFresh()` refuses before any popup, and the Hub refuses an impersonated proof with kind `impersonating` (9.0 Task 1).
  - Impersonation refusals are codes. The UI writes the reason inline from the code, never by parsing the text.
- **Secrets.** These are shown once and are never logged, cached or kept:
  - setup links;
  - passwords (reset, file-share, mail, browser-certificate);
  - VPN configs and private keys;
  - PEM bundles.

  They never appear on argv, in logs, in the audit, in error texts, in URLs, in `localStorage` / `sessionStorage`, in the TanStack cache (a mutation's result is read once, with `gcTime: 0`), or in CI output. They live only in the dialog's React state. Done, Esc, closing and `pagehide` drop them, and no DOM node holds one afterwards.
- **Copy.** The mockups' words are the copy. Where they draw nothing, use the old UI's words verbatim. Never "enrol" or "enroll" in people-facing text: say "add" (`TestNoEnrollWording`, 9.0 Task 5).
- **Confirms:**
  - only Plan 2's `confirm()` / `typedConfirm()`, never `window.confirm` or `prompt`;
  - the safe choice (Cancel, Stay, Keep) has the initial focus, and the destructive button is red;
  - a typed confirm is kept only where the old UI typed one (notes choice 5): delete a person, remove all passkeys, reset an administrator's password, delete a group, delete a field, and the stale Keycloak record;
  - a fresh sign-in starts inside the click (`onApprove`, or the click itself), with no `await` before `freshAuth()`.
- **Refusals** show as an inline `role="alert"` next to what they concern (the field, row, card, sheet or dialog), never as a toast. Toasts are for successes only. The UI branches only on `ApiError.kind` / `code` / `field` / `by`, never on message text.
- **Never colour or a `title` alone.** Every badge, membership mark, row state and count carries its word or an `sr-only` label (notes choice 6). A reason the old UI kept in a tooltip is on the page.
- **Sizes and tokens:**
  - touch targets are at least 44 px (`var(--pc-touch)`);
  - warn and danger text use `--pc-warn-text` / `--pc-danger-text`;
  - `<Mono>` is for usernames, group names, ids, serials, fingerprints, keys, hostnames, CIDRs and commands.
  - The shipped font subsets include the Arrows block U+2190–21FF (notes ambiguity 6; 9.0 Task 3 checks it).
- **Forms open in sheets** (full screen below `md`). **Tables become stacked cards below `md`**, with every row action visible (no hover-only actions).
- **Hooks.** Every `data-*` hook and id of a ticked parity line stays on its equivalent element.
- **Server text is text.** Names, reasons, details, labels, history entries and errors are text nodes. A link from server data is drawn only for an `https:` URL (`http:` only on a plain-http page) or a path the app builds itself.
- **Parity.**
  - A line is ticked in `ui/parity-ticks.json` only with a test that pins it, and `node ui/scripts/parity.mjs --check` passes in every PR.
  - Line refs are to `docs/superpowers/ui-parity.md` as of commit `ef572105`. Its people block is unchanged since `71597883`.
  - **Shared keys.** A parity key that has lines in more than one sub-plan (9.0's table) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

For 9d:
- **`/org/` is for everyone signed in, and `/setup/` is for admins.** The Setup page draws its admin branch only when `useRoles().admin`. Every write route keeps its `permAdmin` check on the server.
- **Fields are edited one row at a time.** Each row's Save is enabled only when that row differs from the server, and a dirty row registers `useLeaveGuard('field:<name>', true, 'Setup')`.

## Review Focus

1. **A manager chain that loops, or names someone who isn't there.** For example: hugo → ines → hugo; a person whose manager is themself; a manager `ghost` not in the directory; a 300-deep chain. Each person is shown exactly once. The tree has no loop member in it. The loop card reads "hugo → ines → hugo", and each member carries the amber "manager loop" word and "reports to …". A person whose manager is unknown or themself is a root. The walk never recurses, and a 300-deep chain renders without a stack overflow. Pinned in Task 2.
2. **A field a rule uses.** Delete field `city` while `users_nextcloud-family`'s rule uses it gives 409 and the text unchanged. The dialog stays open with an inline `role="alert"`: "city is used by the rule of <a>users_nextcloud-family</a>: change the rule first.". The group name comes from `by`, links to `groupHref`, and isn't parsed from the text. A refusal with no `by` shows the server's text as it is. Pinned in Tasks 1 and 4.
3. **Two rows edited, one saved.** With `phone` and `city` both dirty, Save on `phone` sends only `phone`'s changed keys (e.g. `{admin_only: true}`). `city` keeps its draft and its enabled Save. The refetch doesn't overwrite a dirty row. The leave guard still asks. Pinned in Task 3.
4. **A permission granted to a group that's no longer eligible.** `permissions.remove` names `office_old`, which is gone or now an admin group. The select still shows it, with the word "(not eligible)", so the current value is never hidden. Save is disabled until the value changes. The server's refusal text shows inline under the row. Pinned in Task 3.
5. **A phone at 390 px.** Fields become cards with *Edit…* and *Delete…* (each 44 px), and *Edit…* opens the same sheet as New field. The permission rows become cards with a full-width select. The tree indents at most 4 levels before it stops indenting, so the page never scrolls sideways. Pinned in Tasks 3 and 5.

---

### Task 1: The field-in-use refusal names its groups (Go and client)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §9.6 ("DELETE /api/directory/fields/{name}": the `in_use` kind with `group:` refs) and §5.1 (the `group` ref kind), in the docs repo and the Hub copy.
- Modify: `internal/directory/service.go` (`Error.UsedBy`, `refuseUsedBy`), `internal/directory/fields.go` (`DeleteField`), `internal/httpapi/directory.go` (`dirErr`), `internal/hub/hub.go` (the `InUseRef.Kind` comment gains `group`), `api/openapi.yaml` (the 409 on `deleteDirectoryField` names the two headers).
- Test: `internal/directory/fields_test.go`, `internal/httpapi/people_test.go`.

**Interfaces:**
- Produces:

```go
// directory: a refusal that names its users (group names).
type Error struct {
	Status int
	Msg    string
	UsedBy []string // group names, sorted; nil for other refusals
}
func refuseUsedBy(groups []string, format string, a ...interface{}) error // 409, UsedBy: groups

// httpapi.dirErr: when de.UsedBy != nil, it writes the headers of
// hub.InUse(de.Status, refs("group", de.UsedBy), "%s", de.Msg) through setErrorHeaders,
// then the same text body and status as today.
```

- [ ] **Step 1: Write the failing tests.**
  - `TestDeleteFieldInUseRefused` (existing) gains: `errors.As(err, &de)` gives `de.UsedBy == []string{"users_nextcloud-family"}`, and the text is still "field is used in rules of users_nextcloud-family".
  - `TestFieldDeleteInUseHeaders` (`people_test.go`): `DELETE /api/directory/fields/city` with `{"confirm":"city"}` → 409, the body unchanged, `X-Portcullis-Error-Kind: in_use`, `X-Portcullis-Error-By: group:users_nextcloud-family`. A field used by no rule → 200 `deleted` and neither header. A wrong confirm → 400 and neither header.
- [ ] **Step 2:** Run `go test ./internal/directory/ -run DeleteFieldInUseRefused ./internal/httpapi/ -run FieldDeleteInUseHeaders`. Expected: FAIL.
- [ ] **Step 3: Implement.** No other directory refusal sets `UsedBy`. The old UI's `webui_*` tests and the MCP tool tests stay green unchanged.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(api): the field-in-use refusal names its groups as in_use refs`.

### Task 2: The org chart model and page

**Files:**
- Create: `ui/apps/people/lib/org/chart.ts` (test `ui/apps/people/test/org-chart.test.ts`).
- Create in `ui/apps/people/components/org/`: `org-page.tsx`, `org-node.tsx`, each with a test.
- Modify: `ui/apps/people/app/org/page.tsx` (it renders `<div data-panel="org"><OrgPage /></div>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`chart.ts`:**

```ts
type OrgPerson = { username: string; display_name?: string; attrs?: Record<string, string[]> };
type Chart = {
  field: string;                       // the person field charted
  tree: OrgNode[];                     // roots that have reports, sorted
  alone: string[];                     // no manager (or an unknown / self one) and no reports, sorted
  loops: { members: string[]; reportsTo: Record<string, string> }[]; // each in walk order
  others: string[];                    // safety net: not placed above (normally empty)
  inLoop: ReadonlySet<string>;         // the walk's loops plus the API's cycles
};
type OrgNode = { username: string; reports: OrgNode[] };
/** The person fields, in the overview's order. */
function personFields(fields: {name: string; kind: string; label?: string}[]): {name: string; label: string}[];
/** pick: the stored choice when it's still a person field, else `manager`, else the first. */
function chartField(fields: {name: string}[], pick: string | null): string | null;
/** The old renderOrg, iterative (no recursion), every person placed once. */
function buildChart(people: OrgPerson[], field: string, apiCycles: string[][]): Chart;
```

- **`<OrgPage>`:**
  - the header "Org chart", with "Who reports to whom, by the <field label> field";
  - **with no person field:** the empty state "No org chart yet" / "No person field yet, so there is no org chart.", plus, for admins, " Add a “manager” field of kind person under Setup." and *Open Setup* (`/setup/`);
  - **with more than one:** "Chart by" `<select id="pd-orgfield" data-on="org-field">` with the fields' labels. The choice is kept for this page load only, with no storage;
  - **the tree:** `<section class="card pd-orgtree">` with `<ul role="tree">` (each node `role="treeitem"`, `aria-expanded` for nodes with reports), and "Nobody has a <field> yet." when it's empty;
  - "No <field>, no reports", in a card;
  - "Manager loops", in amber with `TriangleAlert`, the line "These people’s <field> chain goes round in a circle; change one of them to break it.", and one card per loop: the path `a → b → a` (`<Mono>`), then each member;
  - "Others", when the safety net isn't empty.
- **`<OrgNode username display? note? loop?>`:**
  - a 44 px link to `personHref(username)` (`data-act="open-user"`, `data-user`), with the display name muted;
  - `note` ("3 reports", "reports to ines");
  - with `loop`, a warn tag with the icon and the word "manager loop" (no `title` needed: the word is on the page).
  - Below `md`, nesting indents 16 px per level up to 4 levels, then stays flat (Review Focus 5).

- [ ] **Step 1: Write the failing tests.**
  - `org-chart.test.ts`, `tree, alone and report counts` (`pdata`'s people: alice with 3 reports (bob, dana, frank), bob → erin, dana → carol and gina, zoe alone).
  - `org-chart.test.ts`, `loops, self, unknown and deep chains` (Review Focus 1: hugo ↔ ines gives one loop `["hugo", "ines"]` with `reportsTo` filled, and neither is in `tree`; `x` managing `x` → in `alone`; a manager `ghost` → its report is a root; the API's cycle `["p", "q"]` marks both `inLoop`; 300 people in one chain build without throwing, and every username appears exactly once across `tree`, `alone`, `loops` and `others`).
  - `org-chart.test.ts`, `chart field: stored, manager, first` (`chartField`).
  - `org-page.test.tsx`, `Chart by appears with two person fields` (`#pd-orgfield`, `data-on="org-field"`; choosing Mentor re-charts without a request).
  - `org-page.test.tsx`, `no person field: admin and non-admin wording` (the mockup's two texts; *Open Setup* for admins only).
  - `org-node.test.tsx`, `opens the person; loop has its word` (`/people/?name=hugo`, "manager loop" in the text, a name `a<b` as text).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/org-chart.test.ts apps/people/components/org`. Expected: FAIL.
- [ ] **Step 3: Implement.** Port the old walk (`walk` map with 1 = on the path, 2 = done) iteratively, and build the tree with an explicit stack.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `#pd-orgfield` and `data-on="org-field"`.
- [ ] **Step 6: Commit** `feat(ui): people org chart with loops, by any person field`.

### Task 3: Setup: the service account, the Fields card and the Permissions card

**Files:**
- Create: `ui/apps/people/lib/setup/fields.ts`, `ui/apps/people/lib/setup/perms.ts` (tests `ui/apps/people/test/setup-fields.test.ts`, `setup-perms.test.ts`).
- Create in `ui/apps/people/components/setup/`: `setup-page.tsx`, `fields-card.tsx`, `field-row.tsx`, `perms-card.tsx`, each with a test.
- Modify: `ui/apps/people/app/setup/page.tsx` (the admin branch renders `<div data-panel="setup"><SetupPage /></div>`), `ui/parity-ticks.json`.

**Interfaces:**
- **`fields.ts`:**
  - `type FieldDraft = {label: string; values: string; share_with_apps: boolean; admin_only: boolean}`, where `values` is the textarea text, one value per line;
  - `draftOf(f: DirField): FieldDraft`;
  - `fieldPatch(f: DirField, d: FieldDraft): Partial<{label: string; values: string[]; share_with_apps: boolean; admin_only: boolean}>`. It carries only the changed keys. `values` is trimmed with blanks dropped, is sent only for `kind === 'list'`, and is compared as an ordered list;
  - `fieldProblem(d)`: "A label is needed." when the label is blank, else `''`.
- **`perms.ts`:**
  - `PERMS` is the old table, in order:

    | id | label | what |
    |---|---|---|
    | `edit_details` | Edit details | change people’s details, one by one or by CSV import |
    | `invite` | Invite people | create accounts (no groups) and re-invite the ones they created |
    | `remove` | Remove people | delete accounts |
    | `sign_in_help` | Help with sign-in | setup link, remove passkeys, revoke certificates |
    | `ssh_access` | SSH access | grants without sudo, root or forwarding on delegable host groups |

  - `permOptions(groups, current: string): {value: string; label: string; rule: boolean; eligible: boolean}[]`. It starts with "nobody" (`''`), then every group that is neither `builtin` nor `admin`, sorted. A `current` group outside that list is appended with `eligible: false` (Review Focus 4).
- **`<SetupPage>`:**
  - the header "Setup", with "Fields that describe people, and the permissions delegated to groups";
  - a local `<nav class="jump" aria-label="On this page">` with Fields and Permissions;
  - the info note `.pd-service-account`, "Service account: <Mono>portcullis-hub</Mono> — used by the Hub to manage users and groups; it can’t sign in.", drawn only when `service_user` is set;
  - then the two cards.
- **`<FieldsCard>`** is `<section aria-labelledby="pd-fields-h">` with `<h2 id="pd-fields-h">Fields</h2>` and the mockup's sub line.
  - **From `md`:** a table with the columns Name, Label, Kind, Values, Several, Share with apps, Admin-only and the actions. Each `<FieldRow>` is a `<tr data-fieldrow="<name>">` with:
    - the label input (`aria-label="Label of <name>"`);
    - the values textarea, for list fields only, else "—";
    - the two checkboxes (`aria-label="share <name> with apps"`, `"<name> is admin-only"`);
    - *Save* (`data-act="field-save"`, enabled only when `fieldPatch` isn't empty and `fieldProblem` is `''`);
    - *Delete…* (`data-act="field-delete"`, red text).

    "No fields yet." when there are none.
  - **Below `md`:** one card per field: "<Mono>name</Mono> · label", the kind as a word, "values: …", "several values · shared with apps · **admin-only**", *Edit…* and *Delete…*. *Edit…* opens Task 4's `<FieldSheet mode="edit">`.
  - *New field…* sits under it.
  - Save sends `PUT /api/directory/fields/<enc name>` with `fieldPatch`, toasts "Field <name> saved", and invalidates `['directory']`. A refusal shows under the row (`role="alert"`). A dirty row keeps its draft through a refetch (Review Focus 3).
- **`<PermsCard>`** is `<section aria-labelledby="pd-perms-h">` with `<h2 id="pd-perms-h">Permissions</h2>` and the line "Each permission goes to the members of one group (manual or rule-based). Delegates never act on themselves, administrators or members of a permission group. Everything else stays admins only."
  - It has one row per `PERMS` entry: the label (bold), what it does, and `<select id="pd-perm-<id>" data-perm="<id>">` from `permOptions`. A rule-based group reads "<name> (rule-based)" with `Zap` `aria-hidden`; a non-eligible one reads "<name> (not eligible)".
  - *Save* (`data-act="perm-save"`) is enabled only when the select differs. It sends `PUT /api/directory/permissions/<id>` `{group}` and toasts "Permission saved". A refusal shows inline under the row.
  - Below `md` the rows become cards with a full-width select.
- Every Save and Delete is a `<Button write>`.

- [ ] **Step 1: Write the failing tests.**
  - `setup-perms.test.ts`, `five permissions in order, sign_in_help with its words` (`TestPermissionsTableListsSignInHelp`: ids `edit_details,invite,remove,sign_in_help,ssh_access`; "Help with sign-in (setup link, remove passkeys, revoke certificates)"; the last is "SSH access").
  - `setup-perms.test.ts`, `options: nobody first, no built-in or admin groups, current kept` (Review Focus 4).
  - `setup-fields.test.ts`, `patch carries only what changed` (label only; values for list fields only, trimmed and in order; nothing changed → `{}`; a blank label → "A label is needed.").
  - `fields-card.test.tsx`, `rows with hooks; Save on when the row changes` (`#pd-fields-h`, `tr[data-fieldrow="phone"]`, `field-save` disabled, then enabled after ticking Admin-only; the PUT body `{admin_only: true}`; the toast "Field phone saved").
  - `fields-card.test.tsx`, `two dirty rows: one saved, the other kept` (Review Focus 3).
  - `fields-card.test.tsx`, `phone: cards with Edit and Delete` (`useMediaQuery` false).
  - `perms-card.test.tsx`, `select, Save on change, PUT and toast` (`#pd-perms-h`, `data-perm="invite"`, `perm-save`; the body `{group: "helpers"}`; "office_milan (rule-based)").
  - `setup-page.test.tsx`, `service account note, jump links, impersonation read-only` (every Save and Delete is disabled with `READ_ONLY_REASON`).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/setup-fields.test.ts apps/people/test/setup-perms.test.ts apps/people/components/setup`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `TestPermissionsTableListsSignInHelp`, `#pd-fields-h`, `data-fieldrow`, `field-save`, `#pd-perms-h`, `data-perm` and `perm-save`.
- [ ] **Step 6: Commit** `feat(ui): people Setup: fields edited by row, delegated permissions`.

### Task 4: The New field and Edit field sheet, and Delete field

**Files:**
- Create in `ui/apps/people/components/setup/`: `field-sheet.tsx`, `delete-field.tsx`, each with a test.
- Modify: `ui/apps/people/components/setup/fields-card.tsx` (it opens them), `ui/parity-ticks.json`.

**Interfaces:**
- **`<FieldSheet mode="new" | "edit" field?>`** is a `Sheet` (full screen below `md`) titled "New field" (or "Edit <name>"), with "Describes people; everyone signed in can see it". It is a `<form data-form="new-field">` (the old form's hook; edit mode uses it too) with:
  - **Name** (`#nf-name`, help "Lowercase letters, digits and _. It can’t change later."), read-only in edit mode;
  - **Label** (`#nf-label`);
  - **Kind** (`#nf-kind`): "free text" (`text`), "list (values you maintain)" (`list`) or "person (e.g. manager)" (`person`), read-only in edit mode;
  - **Values** (`#nf-values`, "One per line."), shown only for `list`;
  - three checkboxes:
    - **Several values** ("A person can have more than one."), disabled and unticked for `person`, with the reason "Not for a person field." under it;
    - **Share with apps** ("Apps see it in the person’s profile."), ticked by default;
    - **Admin-only** ("Only admins change it; rules of groups with extra rights may use it.").
  - The actions are *Cancel* and *Add field* (*Save* in edit mode).
  - **New** sends `POST /api/directory/fields` `{name, label, kind, multi, share_with_apps, admin_only, values?}` (the `createField` body; `values` only for `list`) and toasts "Field <name> added".
  - **Edit** sends Task 3's `fieldPatch` and toasts "Field <name> saved".
  - A 3c `FieldError` (`{error, field, code}`) shows under its input; any other refusal shows at the top of the sheet. Both are `role="alert"`. The sheet stays open.
- **`deleteField(name, by?)`** calls Plan 2's `typedConfirm`:
  - title "Delete the field <name>?";
  - the body "Deletes **<name>** and its values from everyone. Refused while a rule uses it.";
  - the typed name, *Cancel* focused, and the red *Delete field* (`data-act="field-delete"`);
  - `onApprove` sends `DELETE /api/directory/fields/<enc name>` `{confirm: name}` and toasts "Field <name> deleted".
  - **A refusal** keeps the dialog open with `role="alert"`. When `isInUse` and `by` hold `group` refs, it reads "<name> is used by the rule of <links>: change the rule first." with each group a link to `groupHref`, joined ", ". Otherwise it shows the server's text (Review Focus 2).

- [ ] **Step 1: Write the failing tests.**
  - `field-sheet.test.tsx`, `ids, kind rules and the POST body` (`#nf-name`, `#nf-label`, `#nf-kind`, `#nf-values`, `form[data-form="new-field"]`; `person` disables and unticks Several values and hides Values; `list` with "Milan\n\nLyon " → `values: ["Milan", "Lyon"]`; the toast "Field city added").
  - `field-sheet.test.tsx`, `a field error sits under its input` (a 400 `{error: "name must be lowercase", field: "name", code: "invalid"}` → the alert under `#nf-name`, and the sheet stays open).
  - `field-sheet.test.tsx`, `edit mode: name and kind read-only, only changes sent`.
  - `delete-field.test.tsx`, `typed name, Cancel focused, DELETE with confirm` (Delete stays disabled until "city" is typed; the body `{confirm: "city"}`).
  - `delete-field.test.tsx`, `in use: the groups from by, as links` (Review Focus 2: a 409 with `by: [{kind: 'group', id: 'users_nextcloud-family'}]` → the sentence, with a link to `/groups/?name=users_nextcloud-family`; no `by` → the server's text).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/setup`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `field-delete`, `data-form="new-field"`, `#nf-name`, `#nf-label`, `#nf-kind` and `#nf-values`.
- [ ] **Step 6: Commit** `feat(ui): people Setup: New and Edit field sheet, Delete field behind the typed name`.

### Task 5: Playwright suite for Org chart and Setup, and the parity check

**Files:**
- Create: `ui/e2e/people-org.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (adds `routeOrg` only).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data (`pdata.FIELDS`, `PEOPLE`, the hugo ↔ ines loop, `permissions` from `setup.PERMS`): `_api_directory_org.json` and `_api_directory_nofields.json`.

**Interfaces:** `routeOrg(page, scenario: 'org' | 'no-fields' | 'field-in-use' | 'impersonating')` follows 9.0's `routePeople` pattern.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `org chart`: as bob, `/org/` shows the tree with alice's 3 reports, "No manager, no reports" with zoe, and the loop card "hugo → ines → hugo" with two "manager loop" words. A node opens `/people/?name=bob`. "Chart by" switches to Mentor.
  - `no person field`: alice sees *Open Setup*; bob sees the shorter text.
  - `setup as admin`: the service account note, the five fields and the five permissions. Ticking `phone`'s Admin-only enables its Save, and saving toasts "Field phone saved".
  - `new field`: the sheet opens (full screen at 390). Kind person locks Several values. *Add field* posts.
  - `delete in use` (`field-in-use`): typing `city` and Delete field shows the inline refusal with the group link, and the dialog stays.
  - `setup as bob`: "Setup is for administrators." and no `/api/directory/fields` request.
  - `impersonating`: every Save, Delete and *New field…* is disabled with the reason, and the tree still opens people.
  - `phone` (Review Focus 5): fields are cards with *Edit…*, and `document.scrollingElement.scrollWidth <= clientWidth`.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-org.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and `routeOrg`.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's 15 lines ticked.
- [ ] **Step 6: Commit** `test(ui): people Org chart and Setup Playwright suite`.

---

## Parity map (9d: 15 lines)

Keys are `people.<domain> (Plan 9) | <item>`. Paths are under `ui/apps/people/` unless they say otherwise.

| Old item(s) | Task | New test |
|---|---|---|
| id `#pd-orgfield`; value `data-on="org-field"` | 2 | `components/org/org-page.test.tsx::Chart by appears with two person fields` |
| test `TestPermissionsTableListsSignInHelp` | 3 | `test/setup-perms.test.ts::five permissions in order, sign_in_help with its words` |
| id `#pd-fields-h`; hook `data-fieldrow`; value `data-act="field-save"` | 3 | `components/setup/fields-card.test.tsx::rows with hooks; Save on when the row changes` |
| id `#pd-perms-h`; hook `data-perm`; value `data-act="perm-save"` | 3 | `components/setup/perms-card.test.tsx::select, Save on change, PUT and toast` |
| value `data-act="field-delete"` | 4 | `components/setup/delete-field.test.tsx::typed name, Cancel focused, DELETE with confirm` |
| value `data-form="new-field"`; ids `#nf-name`, `#nf-label`, `#nf-kind`, `#nf-values` | 4 | `components/setup/field-sheet.test.tsx::ids, kind rules and the POST body` |

The hook `data-form` itself (directory.js:2059) is 9c's line. This plan only uses its `new-field` value.

**Lines (ui-parity.md @ `ef572105`):** 1427, 1588–1601.

## Done when

- Tasks 1–5 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked.
- `TestOpenAPISchemaTodoCount` logs no more `todo` operations than before (this plan adds no route).
- With `HUB_DEV=1 HUB_UI=next`, `/org/` and `/setup/` work end to end on the fixture Hub in three engines, two viewports and both themes.

## Not in this plan

- Editing a person's field values: 9b (the Edit details sheet).
- The group rule editor's field choices and the "any field" switch: 9c.
- Who holds a permission, shown on the group page's Uses card: 9c.
