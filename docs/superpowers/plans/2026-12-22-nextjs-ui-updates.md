# Next.js UI — Plan 2: Updates — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the new UI's Updates area so that every one of the 65 "Updates (Plan 2)" lines of `docs/superpowers/ui-parity.md` is ticked and pinned by a test. The area covers:
- the `/updates/` page: the fleet list, the batch view, Database upgrades and the maintenance window;
- the instance's Updates tab (`/apps/instance/?id=…&tab=updates`);
- the operation progress sheet;
- every confirmation;
- the sidebar's two Updates counts.

It also adds the structured API fields the design needs, and folds in Plan 1's parked items that touch this area.

**Architecture:**
- The Go side gains two structured fields on op-record steps: per-image pull progress (`images`) and a batch app's `outcome`. The detail string stays alongside them.
- The Updates operations get full OpenAPI schemas, checked against the Go types, so the generated client types them.
- On the UI side, pure model functions in `ui/apps/hub/lib/updates/` turn API data into words and row states. TanStack Query hooks read and poll. Components in `ui/apps/hub/components/updates/` render. A generic `<OpProgressSheet>` lives in `ui/apps/hub/components/op/`, and Plan 3 reuses it for every other op.
- Old `data-upd-*` hooks are kept on the equivalent new elements, as the mockups draw them.

**Tech Stack:** Plan 1's stack, unchanged:
- Next.js static export, React, TypeScript strict;
- Tailwind v4, shadcn/Radix, lucide;
- TanStack Query and Table, react-hook-form and zod;
- openapi-typescript and openapi-fetch;
- Vitest and Testing Library, vitest-axe;
- Playwright 1.65.1 and @axe-core/playwright;
- Go 1.27.

No new npm or Go dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Plan 1:** `docs/superpowers/plans/2026-12-21-nextjs-ui-foundation.md`, for its Interfaces: `api`, `unwrap`, `ApiError`, `SessionLostError`, `usePoll`, `AppShell`/`NavItem`, `confirm`, `typedConfirm`, `useFreshAuth`/`freshAuth`, `DataTable`, `Sheet`, `Mono`, `Badge`, `Button write`, `useCanWrite`, `useQueryParam`, `toast`, `expectNoA11yViolations`, `expectNoHorizontalScroll`.
- **Mockups:** `.superpowers/brainstorm/plan2-updates/content/` (workspace root): `updates-list.html`, `instance-update.html`, `batch.html`, `major-confirm.html` and `notes.md`. They are assumed approved as drawn. Their copy is the copy to use, and where this plan quotes a string, use it verbatim.
- **The old UI:** `web/updates.js`, plus the op panel in `web/index.html` (around lines 1520–1730).

**Dependency on Hub PR #97 (`fix/update-pull-progress`, not merged yet).** #97 changes how the update's and the DB upgrade's Pull step reports progress:
- It adds `pullWithProgress` / `pullOpImages`.
- Each image becomes one detail entry: `<ref> — 312 of 690 MB` / `— done` / `— failed` / `— cancelled` / `— waiting for the worker`.
- It adds the `imagePull` states `"" | pulling | done | left | failed | cancelled | backoff`.

Task 3 builds the structured per-image fields on that code. It **starts only after #97 is merged to main**. Tasks 9 and 12 consume Task 3's fields. They don't parse the detail string as a fallback (no back-compat code before a release), so if #97 is still open when Tasks 1–8 are done, they wait for it.

**Where the work lands.** Plan 1 landed on main behind `HUB_UI=next` + `HUB_DEV=1` (Hub #89). Each task here is one reviewed PR on main in the same way. The old UI (`web/`) stays frozen.

## Global Constraints

- Everything in Plan 1's Global Constraints applies unchanged: static export, the hash-only CSP, no `dangerouslySetInnerHTML`, JSON content type on writes, the secret rules, polling paused while hidden, listener separation, the supply chain, direction B, fully mobile, three engines, and the old-UI freeze.
- **Polling cadence (today's):**
  - `GET /api/updates` every 3000 ms while `batch.running` or any instance has `updating`, otherwise no interval;
  - the op record: 1000 ms while the progress sheet is open and the op runs, 2000 ms for a detached row whose details are open, otherwise none;
  - the sidebar counts: once per page load, then whenever `['updates']` is refetched or invalidated.
- **No `window.confirm`, `alert` or `prompt`.** Every confirm is Plan 1's `confirm()` or `typedConfirm()`, extended in Task 7. Cancel (or *Keep going*, *Keep the current mode*) gets the initial focus.
- **Colour:**
  - **Kind badges:** patch `secondary` (neutral grey), minor `info`, major `danger`.
  - **The fleet's status is plain text, not a pill.** A row carries at most two coloured badges: the kind, plus `security` when overdue.
  - **Batch outcome badges:** updated `success`, failed `danger`, updating teal (`default`), queued `secondary`, skipped and not started `warn`. Each badge also carries its word.
- **Buttons:**
  - A major update's confirm button is teal (not `danger`), because a failed update rolls back.
  - Red is used for *Yes, stop* and *Upgrade N databases*, as drawn.
- **Monospace (`<Mono>`)** for instance ids, image refs and tags, revisions, versions and HH:MM values.
- **The maintenance window is server time.** HH:MM values are shown verbatim, followed by "server time". They are never converted to the browser's timezone.
- **Refusals before confirms.** An Update fetches a fresh preview (`GET /api/instances/{id}/update`) first. If it has `refusals`, no dialog opens, and the refusal shows as an inline `role="alert"` next to the button, never as a toast.
- **Fresh sign-in.** The fresh sign-in of *Upgrade all databases* starts inside the approve click, with no `await` before `freshAuth()` (Task 7's `onApprove`). The dialog stays open until the request ends.
- **Hooks.** Every old `data-upd-*` hook and id in the parity list is kept on its equivalent element (`#upd-mode`, `#upd-win-start`, `#upd-win-end`, `#upd-sec-days`, `data-upd-row="<id>"`, …). The DB typed confirm uses `#cf-typed` / `#cf-approve`, which also carry `data-upd-db-typed` / `data-upd-db-go`.
- **The contract page first.** Any API change (Task 3) goes in `portcullis-docs/docs/guides/integration-contracts.md` and its Hub copy `web/docs/integration-contracts.md`. That docs PR merges before the Hub PR.
- **Repo rules for every task:**
  - use Edit/Write for files;
  - `rm` only with literal absolute paths, one per call;
  - never use bare `git stash`;
  - after a Go change, run `go vet ./... && go test -race ./... && gofmt -l .`;
  - after a UI change, run `make ui && make ui-check`;
  - run `cd ui/e2e && npx playwright test` before each PR.

## Review Focus

1. **A stale plan between the preview and the start.** The template syncs, or another admin starts the update, after the preview and before Update is clicked, and the server answers 409 (plan changed, or already running). The 409 message appears in the open confirm dialog as an inline alert, the dialog stays open, no progress sheet opens, and the preview is fetched again. Pinned in Task 10.
2. **A long digest-pinned image ref at 390 px.** A ref like `ghcr.io/<org>/<long path>/<name>:<tag>@sha256:<64 hex>` in a per-image line or a Change cell truncates with a `title` holding the full ref, and the page never scrolls sideways. Pinned in Tasks 9 and 14.
3. **A batch app that no longer exists.** The app was deleted or changed mid-batch: it has a batch step but no `UpdateView`. It stays in the batch list with its step label and outcome, an empty Change cell and no row action. It is never dropped, and nothing crashes. Pinned in Task 12.
4. **A browser in another timezone.** With `TZ=Pacific/Auckland` in the test environment, the header, the "applied in the next window" note and the form still show `03:00–05:00 server time` verbatim. Pinned in Task 11.
5. **Impersonation.** While `useSession().impersonation` is set, every write in the area is disabled and shows "Read-only while impersonating": Update…, Update now, the two batch buttons, Check for updates, Save, the mode select, Resume, Stop after the current app, the sheet's Stop and Upgrade all databases…. Reads, *Show progress* and Details still work. Pinned in Task 14.

---

### Task 1: Ticking the parity checklist

The checklist is generated, so it can't be ticked by hand (`parity.test.mjs` fails on any edit). Tasks 6 and 9–14 each add their ticks here.

**Files:**
- Create: `ui/parity-ticks.json`.
- Modify: `ui/scripts/parity.mjs`, `ui/scripts/parity.test.mjs`, `docs/superpowers/ui-parity.md` (regenerated).

**Interfaces:**
- Produces `ui/parity-ticks.json`: `{"<area> | <item>": "<test file path relative to repo root>::<test name>"}`. The key is the line's first two cells exactly, for example `"Updates (Plan 2) | hook \`data-upd-go\`"`.
- `render(items, ticks)` writes `- [x] … | new test: <file>::<name>` for a ticked item. `generate()` reads the ticks file.

- [ ] **Step 1: Write the failing tests** in `parity.test.mjs`:
  - `a tick renders [x] with its test`: a fixture item plus a tick renders `- [x] A | hook \`data-x\` | f.js:1 | — | new test: ui/x.test.ts::does x`.
  - `a tick naming no existing test fails`: the check exits 1 with `parity tick <key>: <name> not found in <file>` when the file doesn't contain the test name as a string literal (`it('…'` / `test('…'` / `func Test…`).
  - `a tick for an unknown item fails` with `parity tick <key>: no such checklist line`.
  - `the area table shows ticked/total`: a row reads `| Updates (Plan 2) | 3 / 65 |`.
- [ ] **Step 2:** Run `cd ui && npx vitest run scripts/parity.test.mjs`. Expected: FAIL.
- [ ] **Step 3: Implement.** Ticks are matched by key, and the test name is checked with a plain substring search of the named file. The `--check` mode also fails on stale ticks.
- [ ] **Step 4:** Run the same command, then `node ui/scripts/parity.mjs`. Expected: PASS, and `ui-parity.md` is unchanged apart from the table format.
- [ ] **Step 5: Commit** `feat(ui): parity checklist ticks from ui/parity-ticks.json`.

### Task 2: OpenAPI schemas and method checks for the Updates operations

**Files:**
- Modify: `api/openapi.yaml`.
  - Add the tag `updates`, and use it on every operation below.
  - Write each operation's request and response schemas.
  - Remove its `x-portcullis-schema: todo`.
- Modify: `internal/httpapi/openapi_test.go` (extend `checkSchema`), `ui/packages/api/src/schema.d.ts` (regenerated), `ui/packages/api/src/client.ts` (type aliases).
- Test: `internal/httpapi/openapi_test.go`, `internal/httpapi/updates_methods_test.go`.

The operations:

| Operation | Request → response |
|---|---|
| `getUpdates` | → `UpdatesList` |
| `postUpdatesApply` | `{kind: "minor"\|"major"}` → 202 `AsyncOp` |
| `postUpdatesStop` | `{op_id?}` → `OpRecord` |
| `getUpdatesDbUpgrades` | → `DBBatchPreview` + `fresh_auth` |
| `postUpdatesDbUpgrades` | `{plan_hash, typed, code, code_verifier, nonce}` → 202 `AsyncOp` |
| `getInstancesIdUpdate` | → `UpdatePreview` |
| `postInstancesIdUpdate` | `{plan_hash}` → 202 `AsyncOp` |
| `putInstancesIdUpdateMode` | `{mode}` → `UpdateView` |
| `postInstancesIdUpdateResume` | `{}` → `UpdateView` |
| `getSettingsUpdates` / `putSettingsUpdates` | `UpdateSettings` |
| `getInstancesIdOp` | `?op_id` → `OpRecord` |
| `postInstancesIdOpStop` | `{op_id?}` → `OpRecord` |
| `postSourcesSync` | `{}` → `{last: SourceSyncStatus}` |

`getInstancesIdOp` and `postInstancesIdOpStop` are used by the progress sheet. `postSourcesSync` is Check for updates.

**Interfaces:**
- Produces `components.schemas`: `UpdatesList`, `UpdateWindow`, `UpdateView`, `UpdateChange`, `RevisionView`, `UpdateSecurity`, `UpdateFailure`, `TemplateMajorChange`, `UpdateDatabaseChange`, `UpdateNow`, `UpdatePreview`, `OpStep`, `OpRecord`, `Created`, `DatabaseUpgradeView`, `DBBatchPreview`, `DBBatchItem`, `ServicePlan`, `UpdateSettings`, `AsyncOp`, `SourceSyncStatus`.
- `client.ts` exports a type alias of the same name for each one (`export type UpdatesList = components['schemas']['UpdatesList']`, …).

- [ ] **Step 1: Write the failing test** `TestOpenAPIUpdatesSchemas`.
  - For each operation above, `checkSchema` compares its 200/202 schema with the Go type: `hub.UpdatesList`, `hub.UpdatePreview`, `hub.OpRecord`, the handler's anonymous DB-preview struct (lift it to a named `dbBatchPreviewView` type), `state.UpdateSettings`, `hub.AsyncOp`, …
  - It also checks each request schema against the handler's body struct (lift the anonymous ones to named types in the same file).
- [ ] **Step 2: Extend `checkSchema`** to cover:
  - a field with `omitempty` is not in `required`;
  - `reflect.Slice` → `type: array` with `items` checked;
  - `reflect.Map` → `type: object` with `additionalProperties` checked;
  - integers → `type: integer`;
  - `time.Time` → `type: string, format: date-time`;
  - an embedded struct (`UpdatePreview` embeds `UpdateView`) → its fields flattened into the parent's `properties`;
  - a pointer without `omitempty` stays `oneOf [object, null]`, and a pointer with `omitempty` is the plain object, not required.

  Enumerate string enums in the YAML, with the values from the Go constants:
  - `UpdateView.status`: `current|available|database|mail|failed`;
  - `kind`: `patch|minor|major`;
  - `mode`: `manual|auto_minor|auto_all`;
  - `OpStep.state`: `waiting|running|done|failed|stopped|undone`;
  - `DatabaseUpgradeView.state`: `pending|kept|held|failed`.
- [ ] **Step 3: Write the failing test** `TestUpdatesOperationsRefuseOtherMethods` in `updates_methods_test.go`.
  - On the old-UI handler, each Updates path called with a method it doesn't register answers 405 and doesn't call the Hub (use the existing recording fake).
  - Under `NextUI` it answers the JSON 404 of parked item N1. Assert the current behaviour and name N1 in a comment.
  - `/api/sources/sync` is the only method-less pattern Updates uses. Its own check allows exactly GET and POST: PUT and DELETE → 405.

  The five handlers with `x-portcullis-method-check: none` (`/api/sources`, `/api/status`, `/api/templates`, `/api/templates/logs/{id}`, `/api/templates/status/{id}`) aren't Updates endpoints. They stay with Plans 3 and 5, and the PR description says so.
- [ ] **Step 4:** Run `go test ./internal/httpapi/ -run 'OpenAPI|UpdatesOperations'`. Expected: FAIL.
- [ ] **Step 5: Write the YAML schemas.** Regenerate the client with `cd ui && npm run gen:api`, then add the aliases.
- [ ] **Step 6:** Run `go test ./internal/httpapi/ -run 'OpenAPI|UpdatesOperations' -v`. Expected: PASS, and `TestOpenAPISchemaTodoCount` logs 15 fewer `todo` operations than before. Then run `cd ui && npm run typecheck`. Expected: PASS.
- [ ] **Step 7: Commit** `feat(api): OpenAPI schemas for the Updates operations, checked against the Go types`.

### Task 3: Structured per-image pull progress and batch outcome (Go; starts after #97 merges)

**Files:**
- Modify (first, separate docs PR): the contract's §11.7 "The op record" (a step's `images` and `outcome`) and §11.12 (the batch's per-app step), and the Hub copy `web/docs/integration-contracts.md`.
- Modify: `internal/hub/progress.go` (`Step`, plus a new `Progress.Images` and `Progress.Outcome`), `internal/hub/startprogress.go` (`pullWithProgress` reports the entries), `internal/hub/oppull.go`, `internal/hub/updates_auto.go`, `internal/hub/dbupgrade_batch.go`, `api/openapi.yaml` (`OpStep`), and the regenerated `schema.d.ts`.
- Test: `internal/hub/oppull_test.go`, `internal/hub/updates_auto_test.go`, `internal/hub/dbupgrade_batch_test.go`, `internal/httpapi/openapi_test.go`.

**Interfaces:**
- Produces:

```go
// ImagePull is one image of a pull step (Step.Images).
type ImagePull struct {
	Ref   string `json:"ref"`   // redacted like the detail
	State string `json:"state"` // waiting | pulling | done | left | failed | cancelled | backoff
	Done  int64  `json:"done"`  // bytes
	Total int64  `json:"total"` // bytes; 0 until known
	Sized bool   `json:"sized"` // Total is known
}
// Step gains:
//   Images  []ImagePull `json:"images,omitempty"`  // pull steps only
//   Outcome string      `json:"outcome,omitempty"` // a batch's per-app step: updated | failed | skipped | not_started | stopped
func (p *Progress) Images(key string, pct int, detail string, images []ImagePull) // throttled like Percent
func (p *Progress) Outcome(key, outcome, detail string)                         // sets both, unthrottled
```

  - `imagePull`'s `""` state maps to `waiting`.
  - The DB batch uses the same outcome values, with `updated` standing for "upgraded".
  - `stopped` is a step whose own op was stopped, or a step ended "not started: the batch was stopped". The latter is `not_started`. Keep the two apart exactly as the detail words do today.

- [ ] **Step 1: Write the failing tests.**
  - `TestUpdateOpPullStructuredImages` (extends #97's `TestUpdateOpPullStreamsWithoutDeadline`): mid-pull, the record's `pull` step has `images` `[{ref:<a>, state:"pulling", done:312*MB, total:690*MB, sized:true}, {ref:<b>, state:"done", …}, {ref:<c>, state:"waiting", done:0, total:0, sized:false}]`, and `detail` is still `"<a> — 312 of 690 MB; <b> — done; <c> — waiting"`.
  - `TestUpdateOpPullFailedImagesStructured`: after a failure, the states are `failed` and `cancelled`.
  - `TestPullOpImagesOnWorkerBackoff`: the state is `backoff` while a 429 is waited out.
  - `TestUpdateBatchStepOutcome`: a batch with one updated app, one failed, one skipped (another op running), one not started after a Stop, and one whose own op was stopped gives `outcome` `updated`, `failed`, `skipped`, `not_started`, `stopped`, with the detail strings unchanged.
  - `TestDBBatchStepOutcome`: the same for `db_upgrade_batch`, with `updated` for an upgraded app.
  - The `images` refs are redacted with `secretRedactor`, like the detail: a ref carrying a registry credential never appears in clear.
  - `TestOpenAPIUpdatesSchemas` (Task 2) now also covers `OpStep.images` (`ImagePull`) and `OpStep.outcome` (an enum).
- [ ] **Step 2:** Run `go test ./internal/hub/ -run 'Structured|Outcome|Backoff' ./internal/httpapi/ -run OpenAPI`. Expected: FAIL.
- [ ] **Step 3: Implement.** `pullWithProgress`'s `set` callback gains the entries (`func(pct int, detail string, images []ImagePull)`). The start path's `pullImages` passes them too: a start's images step gets them for free, and Plan 3 shows them. Every `p.Detail(key, "updated …"|"failed: …"|…)` in the two batches becomes `p.Outcome(key, …, <the same detail>)`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .`. Expected: PASS and no gofmt output. Then run `cd ui && npm run gen:api && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(updates): structured per-image pull progress and batch outcomes in the op record`.

### Task 4: Plan 1 parked items N2 and N3 (polling on session loss, HTML 5xx wording)

**Files:**
- Modify: `ui/packages/ui/src/shell/use-poll.ts`, `ui/packages/api/src/client.ts`.
- Test: `ui/packages/ui/src/shell/use-poll.test.tsx`, `ui/packages/api/src/client.test.ts`.

**Interfaces:**
- `usePoll(key, fn, ms, {enabled?})` keeps its signature, with two new behaviours:
  - **Session loss:** after `fn` rejects with `SessionLostError`, that hook never polls again (`refetchInterval` → false) until the page reloads.
  - **Back-off:** after `n` consecutive other failures, the interval is `min(ms * 2^n, 60_000)`. It resets on the first success.
- `export const UNAVAILABLE_KIND = 'unavailable'`. A `text/html` answer to an `/api/` call with status 500–599 is not a session loss. It throws `new ApiError("The Hub isn't answering right now (HTTP <status>). Try again in a moment.", status, 'unavailable')` and never reloads.
- The refused-reload message (the 10 s guard) keeps its current wording for other statuses.

- [ ] **Step 1: Write the failing tests.**
  - `usePoll stops after SessionLostError`: `fn` rejects with it once; after 5 intervals with fake timers, `fn` was called exactly once.
  - `usePoll backs off on errors`: with ms=1000, `fn` rejects 3 times; the calls land at about 0, 2000, 6000 and 14000 ms (the waits double: 2000, 4000, 8000 ms). After one success the next wait is 1000 ms again. The interval is capped at 60000 ms.
  - `HTML 502 is unavailable, not signed out`: a `text/html` 502 → `ApiError` with status 502 and kind `unavailable`, the message as above, and no `onSessionLost` callback.
  - `HTML 403 still is session lost`: a `text/html` 403 (group-gate "ended") → `SessionLostError`, the same as today.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/ui/src/shell/use-poll.test.tsx packages/api/src/client.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Use a `useRef` failure counter, and a `lost` flag read by `refetchInterval` and `enabled`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `fix(ui): polling stops on session loss and backs off on errors; HTML 5xx reads as unavailable`.

### Task 5: Tokens: arrows in the fonts, a light-theme logo mark

**Files:**
- Modify: `ui/packages/tokens/build.mjs` (both `@font-face` rules), `ui/packages/tokens/tokens.ts` and `theme.css` (the new `--pc-mark-arch` and `--pc-mark-bars` tokens), `ui/packages/tokens/contrast.test.ts`, `ui/packages/tokens/generated-css.test.ts`.
- Create: `ui/packages/ui/src/brand-mark.tsx` plus its test. Export it from `index.ts`.
- Modify: `ui/packages/ui/src/shell/app-shell.tsx`, which puts the mark before the portal name.

**Interfaces:**
- `<BrandMark className? />` is an inline SVG copied from `web/mark.svg`'s two paths. The bars are filled with `var(--pc-mark-bars)` (`#e3ac52` in both themes) and the arch with `var(--pc-mark-arch)` (dark `#e8edf5`, light `#171717`). It is `aria-hidden="true"`: the portal name next to it is the text.

- [ ] **Step 1: Write the failing tests.**
  - `generated-css.test.ts`: every `@font-face` `unicode-range` in `portcullis-base.css` and `theme.css` contains `U+2190-2193`.
  - `contrast.test.ts`: in both themes, `--pc-mark-arch` on `--pc-bg` and on `--pc-surface` reaches at least 3:1 (WCAG 1.4.11 non-text).
  - `brand-mark.test.tsx`: the SVG has `aria-hidden`, uses the two custom properties, and contains no hard-coded arch colour.
- [ ] **Step 2:** Run `npm test -w packages/tokens -w packages/ui`. Expected: FAIL.
- [ ] **Step 3: Implement.** Then check that both woff2 files really contain glyphs for U+2190–2193. Run `python3 -I -m fontTools.subset --help >/dev/null` to see whether fontTools exists; otherwise run `pip install --user fonttools` in a throwaway venv, then:

  `python3 -I -c "from fontTools.ttLib import TTFont; c=TTFont('<file>').getBestCmap(); print([hex(u) for u in range(0x2190,0x2194) if u in c])"`

  If any arrow is missing, add the fontsource `latin-ext` (or `symbols`) subset file of the same pinned version, self-hosted beside the others, with its own `@font-face` and range. Record the check's output in the PR description.
- [ ] **Step 4:** Run `npm test -w packages/tokens -w packages/ui && npm run build`. Expected: PASS.
- [ ] **Step 5: Commit** `fix(tokens): arrows in the fonts' unicode-range; theme-aware logo mark`.

### Task 6: Two sidebar counts for Updates (NavItem badge API)

**Files:**
- Modify: `ui/packages/ui/src/shell/app-shell.tsx` and its test, `ui/packages/ui/src/index.ts`, `ui/apps/hub/app/hub-shell.tsx`.
- Create: `ui/apps/hub/lib/updates/badges.ts` and `badges.test.ts`.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- Produces:
  - `export type NavBadge = { key: string; count: number; tone: 'neutral' | 'danger'; label: string }`.
  - `NavItem` replaces `badge?` with `badges?: () => NavBadge[] | undefined`, and gains `id?: string`, set on the link. Nothing else uses `badge` yet.
  - Each badge with `count > 0` renders as `<span data-badge={key} title={label}>` holding `<span aria-hidden="true">{count}</span>` and `<span class="sr-only">{label}</span>`. `neutral` is `bg-surface-2 text-text-muted`, and `danger` is `bg-danger text-danger-fg`.
- In `badges.ts`:
  - `badgeCounts(l: UpdatesList | undefined): {minor: number; major: number; db: number}` is the old `badgeCounts` exactly. Pending means available, database, failed, or a held mail provider; majors count as `major`, everything else as `minor`; a database `kept` row isn't counted.
  - `updatesNavBadges(c)` returns `[{key:'minor', tone:'neutral', count:c.minor, label:'<n> patch or minor update(s) pending'}, {key:'major', tone:'danger', count:c.major+c.db, label:'<n> major update(s), <m> database upgrade(s) pending'}]`. The major label leaves out any part that is 0.
  - `useUpdatesList()` comes from Task 8. For this task, `hub-shell.tsx` calls a `useQuery(['updates'], …)` with no interval; Task 8 replaces it with the shared hook.
- The Updates nav item gets `id: 'updates-tab'`.

- [ ] **Step 1: Write the failing tests.**
  - `badges.test.ts`, `badgeCounts counts like the old tab`: a fixture of an available minor, a failed patch, a database-first major, a held mail minor, a current app, a pending db and a kept db gives `{minor: 3, major: 1, db: 1}`.
  - `badges.test.ts`, `labels`: `"3 patch or minor updates pending"`, `"1 major update, 1 database upgrade pending"`, and `"2 major updates pending"` when db = 0.
  - `app-shell.test.tsx`, `renders two badges with labels`: `#updates-tab [data-badge=minor]` has text 4 and title "4 patch or minor updates pending"; `[data-badge=major]` uses the danger class; a 0 count renders nothing; the link's accessible name contains both labels.
- [ ] **Step 2:** Run `cd ui && npm test`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run `npm test`. Expected: PASS.
- [ ] **Step 5: Tick** `hook data-upd-badge` (Updates). Also tick the shell lines `hook data-upd-badge`, `id #updates-tab`, `value data-upd-badge="major"` and `value data-upd-badge="minor"` under "Shell, fresh-auth, old links (Plan 1)". Run `node ui/scripts/parity.mjs`.
- [ ] **Step 6: Commit** `feat(ui): nav items carry several labelled badges; Updates shows minor and major counts`.

### Task 7: Dialog extensions: rich bodies, approve-in-click and inline errors

**Files:**
- Modify: `ui/packages/ui/src/confirm-dialog.tsx`, `typed-confirm-dialog.tsx` and their tests.

**Interfaces:**
- `ConfirmOptions` gains:
  - `body: React.ReactNode` (was string);
  - `cancelLabel?: string` (default "Cancel");
  - `onApprove?: () => Promise<void>`;
  - `hooks?: { dialog?: string; approve?: string; cancel?: string }`, data-attribute names set to `""` on those elements.
- `TypedConfirmOptions` gains the same, plus:
  - `note?: React.ReactNode`, shown under the input;
  - `hooks.input?` and `hooks.phrase?` (the `<code>` showing `expected`).
- **Behaviour:**
  - Cancel has the initial focus in `confirm`, and the input has it in `typedConfirm`.
  - With `onApprove`, the approve click calls it synchronously in the click handler (so a popup it opens keeps the user activation). The button shows busy and is disabled.
  - If it rejects, the error's message (capped at 200 characters, like `toast.error`) shows in a `role="alert"` in the dialog, which stays open and lets the user try again.
  - If it resolves, the dialog closes and the promise resolves `true`.
  - Cancel or Escape while busy closes the dialog and resolves `false`. The caller cancels its own work.

- [ ] **Step 1: Write the failing tests.**
  - `Cancel is focused on open`.
  - `onApprove runs inside the click`: a spy records that `onApprove` was called before the click handler returned. Use a synchronous flag set in `onApprove` and read right after `fireEvent.click`.
  - `a rejected onApprove shows the message inline and keeps the dialog open`.
  - `a resolved onApprove closes and resolves true`.
  - `hooks set the data attributes`: `[data-upd-db-go]` is `#cf-approve`.
  - `typed: the phrase shows in the hook element`.
  - Every dialog passes vitest-axe.
- [ ] **Step 2:** Run `npm test -w packages/ui`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): confirm dialogs with rich bodies, approve-in-click and inline errors`.

### Task 8: The Updates model and data hooks

**Files:**
- Create in `ui/apps/hub/lib/updates/`: `model.ts`, `batch.ts`, `images.ts`, `queries.ts`, each with a `*.test.ts`.
- Modify: `ui/apps/hub/app/hub-shell.tsx`, to use `useUpdatesList`.

**Interfaces:**
- Consumes Task 2's types and Task 3's `OpStep.images` / `outcome`.
- **`model.ts`:**
  - `tagOf(ref)`: the ref without its digest.
  - `shortTag(ref)`: the part after the last `:` of `tagOf`, or `—`.
  - `changeText(c: UpdateChange): string`, e.g. `"core 6.7.15 → 6.7.18"`.
  - `isUpToDate(u): boolean`: the old `isCurrent`.
  - `MODES`, `MODE_SHORT`, `modeLabel(m)`: the old tables, verbatim.
  - `kindVariant(kind): 'secondary' | 'info' | 'danger'`.
  - `statusText(u: UpdateView, w: UpdateWindow): { text: string; note?: string; tone: 'muted' | 'warn' | 'danger' | 'accent' }`.
  - `rowAction(u, batchRunning): { kind: 'progress' | 'update' | 'review' | 'database' | 'mail' | 'wait' | 'none' }`:
    - `progress` when `updating`;
    - `wait` (shown as "wait for the batch") when a batch runs;
    - `mail` for a held mail provider;
    - `review` for `failed`;
    - `database` for `database`;
    - `update` for `available`;
    - otherwise `none`.
  - `batchCandidates(l, kind: 'minor' | 'major'): UpdateView[]`: the server's rule exactly. The status is `available`, it isn't failed or updating, and its kind's rank is at most `kind`'s (patch < minor < major).
  - `headerStatus(l, now: Date, short: boolean): string`.
  - `elapsed(fromISO, now): string`, giving `45s`, `3m 05s` or `1h 02m`.
  - `plural(n, one)`.
- **`batch.ts`:**
  - `type Outcome = 'updated' | 'failed' | 'skipped' | 'not_started' | 'stopped' | 'queued' | 'running' | 'checking'`.
  - `stepOutcome(s: OpStep): Outcome`. It takes `s.outcome` when set; otherwise `running` with an `op_id`, `checking` when running without one, and `queued` when there is no state.
  - `batchRows(b: OpRecord, l: UpdatesList): BatchRow[]`, where `BatchRow = { index: number; key: string; instance: string; db: boolean; outcome: Outcome; change?: string; took?: string; before?: number; detail?: string; opId?: string; updating?: UpdateNow; label: string }`. The rows follow the steps' order; `before` is the number of queued or running apps ahead.
  - `batchSummary(b: OpRecord, now: Date)` returns `{ title, who, start, end?, running, done, total, counts: Record<'updated' | 'failed' | 'skipped' | 'not_started' | 'stopped', number>, stoppedBy?, stoppedAt? }`:
    - the titles are `Update all`, `Maintenance window updates` (no actor) and `Upgrade all databases` (`db_upgrade_batch`);
    - the start is the earliest step start once ended, and `b.at` while running.
  - `OUTCOME_WORDS`: `updated` (`upgraded` for db), `failed`, `skipped`, `not started`, `stopped with the batch`.
- **`images.ts`:** `imageLine(i: ImagePull): { ref: string; text: string; tone: 'muted' | 'warn' | 'danger' | 'default'; percent?: number }`:

  | State | Text | Tone | Percent |
  |---|---|---|---|
  | `pulling` + sized | `"312 of 690 MB"` (MB = bytes / 1e6, rounded as #97's `megabytes`) | default | done / total |
  | `pulling` unsized | `"starting"` | muted | |
  | `done` | `"done"` | default | |
  | `waiting` | `"waiting"` | muted | |
  | `backoff` | `"waiting for the worker"` | warn | |
  | `failed` | `"failed"` | danger | |
  | `cancelled` | `"cancelled"` | muted | |
  | `left` | `"left to compose"` | muted | |

  An unknown state shows the raw value, muted.
- **`queries.ts`:**
  - `useUpdatesList()`: key `['updates']`, through `usePoll` at 3000 ms while running, otherwise no interval.
  - `useUpdateSettings()`, `useUpdatePreview(id, {enabled})`.
  - `useOpRecord(instance, opId | undefined, mode: 'sheet' | 'detail' | 'once')`: polls 1000 or 2000 ms while `running`. An ended record isn't polled (`staleTime: Infinity`) and is fetched again only when reopened.
  - The mutations `useStartUpdate`, `useSetUpdateMode`, `useResumeUpdates`, `useApplyBatch`, `useStopBatch`, `useSaveUpdateSettings`, `useSyncSources`, `useStartDBBatch` each invalidate `['updates']`, and the instance ones also invalidate `['update', id]`.

- [ ] **Step 1: Write the failing tests.** Each takes its exact strings from the mockups and `web/updates.js`.
  - `changeText`: `{service:'core', from:'fireflyiii/core:version-6.7.15@sha256:ab…', to:'fireflyiii/core:version-6.7.18'}` → `"core version-6.7.15 → version-6.7.18"`.
  - `statusText`:
    - an available app with `automatic` → `{text: 'Update available', note: 'applied in the next window 03:00–05:00'}`;
    - a held major on `auto_minor` → `'Held: major update'` with the note `'waits for you: its mode applies patch + minor only'`;
    - an overdue security update → the note `'held 9 days, past the 7-day security delay'`;
    - `failed` → `'Paused: the last update failed'`;
    - `database` → `'Database upgrade first'`;
    - a held mail provider → `'Update available'` with the note `'confirmed on its Mail tab, with a fresh sign-in'`.
  - `rowAction`: each branch, including `wait` while `batch.running` for an available app.
  - `batchCandidates`: a failed minor and an updating patch are excluded; `'minor'` excludes majors and `'major'` includes them; mail and database statuses are excluded.
  - `headerStatus`: the desktop line `"7 apps wait for an update (2 major) · 1 database upgrade · templates checked today 14:02 · maintenance window 03:00–05:00 server time"`, the phone line `"7 apps wait (2 major) · 1 database upgrade · checked 14:02 · window 03:00–05:00"`, and while running `"Update all is running · 3 of 7 apps done · templates checked today 14:02"`.
  - `stepOutcome`: each structured outcome; a running step without `op_id` → `checking`.
  - `batchRows`: the order is kept; `before` is 1 and 2 for the two queued rows in `batch.html`'s fixture; an app with no `UpdateView` keeps its row with `change` undefined (Review Focus 3).
  - `batchSummary`: `batch.html`'s ended fixture gives `{updated:3, failed:1, skipped:1, stopped:2}`, `stoppedBy` set, and the title `Update all`.
  - `imageLine`: every row of the table above.
  - `elapsed`: 45 s, 185 s and 3720 s.
  - `useUpdatesList polls only while running`: with fake timers, a running fixture is fetched again after 3000 ms; an idle fixture isn't fetched again within 10000 ms.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/lib/updates`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): Updates model, batch and image helpers, and data hooks`.

### Task 9: The operation progress sheet

**Files:**
- Create in `ui/apps/hub/components/op/`: `op-progress-sheet.tsx`, `op-steps.tsx`, `op-progress-context.tsx`, `op-words.ts`, each with a `*.test.tsx`.
- Modify: `ui/apps/hub/app/hub-shell.tsx` (mounts `<OpProgressProvider>`), `ui/parity-ticks.json`.

**Interfaces:**
- Produces:
  - `<OpProgressProvider>` and `useOpProgress(): { open(instance: string, opId?: string): void }`;
  - `<OpSteps record: OpRecord app: string />`, a pure render shared with Task 12's inline details;
  - `opWords(op: string): { ing: string; title(app, phase): string }`. In this task it covers `update` and `db_upgrade`: "Updating", "Upgrading the database of"; Plan 3 extends it.
- **The sheet:**
  - It is a `Sheet`: `side="right"` from `md` up and `side="bottom"` below, with a sticky footer holding Stop and Close, each 44 px tall and full width on the phone.
  - The title is `opWords.title`: "Updating firefly-iii", "Updating gitea failed" or "firefly-iii was not updated".
  - The sub-line is "Started by <actor|the maintenance window> at HH:MM · you can close this, it keeps going" while running, "… · ended at HH:MM" once ended, and "Stopped by <x> at HH:MM · the previous version is back" after a Stop.
- **The steps:**
  - Each step shows its state icon plus its state in words. A running step shows its percent, or for a pull step its `images` lines: the ref in `<Mono>`, truncated with `title`, its `imageLine` text on the right, and a thin bar when `percent` is set.
  - Steps whose key starts with `undo:` form an "Undo" group.
  - The record's error shows in a `role="alert"`, and its output in a `<details>` titled "Output".
- **Stop:**
  - Stop is shown while `running && stoppable && !point_of_no_return`, as a `<Button write>`.
  - Clicking it replaces the footer with an inline confirm: `<p id="opp-confirm-q">Stop updating <id> and undo what it did?</p>`, then *Keep going* (focused, `data-opp-stop-cancel`) and *Yes, stop* (danger, `data-opp-stop-go`, `aria-describedby="opp-confirm-q"`).
  - *Yes, stop* POSTs `/api/instances/{id}/op/stop` with `{op_id}`. While `stopping` the sheet shows "Stopping…".
- **Announcements:** an `aria-live="polite"` region announces only phase changes (running → ok / failed / stopped).

- [ ] **Step 1: Write the failing tests.** Use the fetch mock, with fixtures from `instance-update.html`'s five states.
  - `renders per-image lines`: three `images` → three lines with the texts `312 of 690 MB`, `done` and `waiting`; a progressbar with `aria-valuenow=45`.
  - `waiting for the worker is amber with a clock`, and `failed / cancelled` show their words.
  - `a long digest ref truncates with a title` (Review Focus 2): the line element has class `truncate` and a `title` equal to the full ref.
  - `undo steps are grouped under Undo` (the failed-after-switch fixture).
  - `Stop asks inline, Keep going is focused, Yes stop posts op_id`: no `window.confirm` call; the POST body is `{"op_id":"<id>"}`.
  - `Stop is hidden past the point of no return`.
  - `polls at 1000 ms while open and running, not once ended`.
  - `announces once on running → failed`: the live region's text changes once across two polls with the same phase.
  - The sheet passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/op`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** `hook data-upd-open-panel` (with Task 12's test) and `hook data-upd-now`. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): operation progress sheet with per-image pull lines and inline Stop`.

### Task 10: The instance's Updates card, the update flow and the major confirm

**Files:**
- Create in `ui/apps/hub/components/updates/`: `instance-updates-card.tsx`, `use-update-flow.tsx` and their tests.
- Modify: `ui/apps/hub/app/apps/instance/instance.tsx`. When `useQueryParam('tab') === 'updates'`, it renders `<InstanceUpdatesCard id>` under the heading; other tabs keep the placeholder until Plan 3, which moves the card into its tab bar.
- Modify: `ui/parity-ticks.json`.

**Interfaces:**
- Produces `useUpdateFlow(): { start(id: string): Promise<void>; refusal: Record<string, string | undefined> }`, shared with the fleet rows. `start` runs these steps:
  1. Fetch the preview again.
  2. If it has refusals, set `refusal[id]` (refusals joined with "; ") and stop.
  3. Otherwise ask with `confirm()`, using the body below.
  4. On approve, `onApprove` POSTs `{plan_hash}`.
  5. A 409 or any `ApiError` rejects, so the message shows in the dialog (Review Focus 1), and the preview query is invalidated.
  6. On a 202, `useOpProgress().open(id, op_id)` opens the sheet.
  7. When the op ends ok, `toast` shows "<id> updated (backup <archive>)".

  The confirm body:
  - **Title:** "Major update of <id>" for a major, otherwise "Update <id>?".
  - **Text:** the old wording. A major gets "This is a major update of <id>: it may change how the app behaves.", otherwise "Update <id> (<kind>)?".
  - **The changes:** a list of `changeText` with their kind badges.
  - **Last:** "<id> stops while it is backed up and updated, and is rolled back on failure."
  - **Button:** "Update <id>", teal.
- **The card** (`data-upd-section`, and `data-upd-box` inside):
  - the status pills (the card keeps pills: notes 3);
  - for a held major, an info note "Held for you. <id>'s mode applies patch and minor updates only, so the maintenance window leaves this major one alone.";
  - `data-upd-reason`;
  - Runs and Available, with revisions shortened to 12 characters in `<Mono>`;
  - `data-upd-changes` as a `DataTable` (Service, Change, From, To) that stacks on the phone;
  - the template-major line and the database-majors line;
  - `data-upd-security`, with the overdue warning;
  - the shared-files note;
  - `data-upd-failed`, with *Resume automatic updates* (`data-upd-resume`) and a *Show what happened* link that opens `failed.op_id`'s record in the sheet;
  - the mode `<select id="upd-mode" data-upd-mode>` with the old three labels;
  - the warning text, then *Update now* (`data-upd-go`, labelled "Update now…" for a major);
  - `data-upd-result`, holding the inline refusal or error;
  - while an update runs, "An update of <id> is running." with *Show progress*.
- **The mode change:** choosing `auto_all` asks first with `confirm({title:'Apply majors automatically?', body:'Let the maintenance window apply major updates to <id> without asking? Each is still backed up first and rolled back on failure.', cancelLabel:'Keep the current mode', confirmLabel:'Allow majors'})`. Cancelling restores the select. Saving shows the toast "Update mode of <id> saved".
- **Resume** shows the toast "Automatic updates of <id> resumed".

- [ ] **Step 1: Write the failing tests.** Use the fetch mock and the mockup fixtures.
  - `shows the held-major note and the changes table`.
  - `a refusal shows inline and opens no dialog`: a preview with `refusals:['the database db (PostgreSQL 16 → 18) must be upgraded first']` → `[data-upd-result] [role=alert]` has that text, and no dialog exists.
  - `major confirm lists the changes, Cancel focused, teal button`: the dialog's approve button has no danger class and reads "Update nextcloud".
  - `a 409 on POST shows in the dialog and opens no sheet` (Review Focus 1).
  - `a 202 opens the sheet with the op id`.
  - `auto_all asks; Keep the current mode restores the select and sends no PUT`.
  - `Resume posts {} and toasts`.
  - `Show what happened opens the failed op record`: GET `…/op?op_id=<failed.op_id>`.
  - `/apps/instance/?id=x&tab=updates renders the card`, and the legacy hash `#apps/x/updates` redirects there (through `redirectLegacyHash`).
  - With an impersonation session, *Update now*, *Resume* and the select are disabled.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/updates/instance-updates-card.test.tsx apps/hub/test/instance-page.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the instance-card lines and the two confirms. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): instance Updates card, update flow with refusals first, major confirm`.

### Task 11: The Updates page: header, fleet list and maintenance window

**Files:**
- Create in `ui/apps/hub/components/updates/`: `updates-page.tsx`, `fleet-table.tsx`, `maintenance-window-form.tsx`, `batch-confirms.ts` and their tests.
- Modify: `ui/apps/hub/app/updates/page.tsx`, which renders `<UpdatesPage />` in a `<div id="updates-root">`, and `ui/parity-ticks.json`.

**Interfaces:**
- **The header:**
  - the title "Updates", with `headerStatus` as its status line;
  - the primary action *Update all minors…* (`data-upd-all`), disabled when `batchCandidates(l,'minor')` is empty;
  - the secondary actions *Check for updates* (`data-upd-check`) and *Update all (majors too)…* (`data-upd-all-major`, `data-majors="<comma ids>"`), the latter shown only when there are majors and no batch is running;
  - below `md`, the two secondary actions move into a ⋯ button (`aria-label="More update actions"`) that opens a bottom `Sheet`.
- **`batchConfirms`:**
  - `confirmMinors(apps)` uses the title "Update all patch and minor updates?", the old minors text, the list of apps with kind badges, and "Update <n> apps".
  - `confirmMajorsToo(apps, majors)` uses "Update every app, majors included?", the old text with each major and its changes, "<k> patch or minor updates run too.", and "Update <n> apps".
  - Both use `onApprove` to POST `/api/updates/apply` `{kind}`. A 409 shows in the dialog. Success shows the toast "Updating…".
- **Check for updates** POSTs `/api/sources/sync` `{}`, then shows the toast "Templates checked".
- **`<FleetTable>`** (`data-upd-fleet`) is a `DataTable` with the columns Instance, Status, Kind, Changes and Mode, plus the row action:
  - each row has `data-upd-row="<id>"`;
  - the instance links to `/apps/instance/?id=<id>`, and the mail provider gets a "mail provider" tag;
  - the status is plain text with its note; the kind and `security` are badges; the changes are `changeText` lines; the mode is `MODE_SHORT` with `title` = `modeLabel`;
  - the action follows `rowAction`:

    | Action | Element |
    |---|---|
    | `update` | `data-upd-one="<id>"`, `data-kind`, label "Update…", running `useUpdateFlow().start` |
    | `progress` | *Show progress* |
    | `review` | a link to `?id=&tab=updates` |
    | `database` | a link to `?id=&tab=database`, label "Database…" |
    | `mail` | a link with `data-upd-mail` to `?id=&tab=mail`, a lock icon, label "Update on Mail tab" |
    | `wait` | the text "wait for the batch" |

  - a ⋯ `DropdownMenu` holds "Open <id>'s Updates tab", "Change update mode…" and "Backups of <id>" (`/backups/?instance=<id>`);
  - below `md`, rows stack as cards, as drawn;
  - up-to-date apps are hidden, with a footer "<n> apps are up to date (hidden). Show them" (`data-upd-toggle-current`), which toggles to "Hide them";
  - an empty fleet shows "No instances.", and an all-current fleet shows "Every app is up to date.".
- **`<MaintenanceWindowForm>`** sits at the bottom of the page:
  - react-hook-form + zod with `window_start` / `window_end` matching `^([01]\d|2[0-3]):[0-5]\d$` and `security_days` an integer from 1 to 90;
  - the inputs `#upd-win-start` / `#upd-win-end` / `#upd-sec-days` carry their `data-` hooks, and Save is `data-upd-settings-save`;
  - the security-delay description reads "Doctor warns when a security fix waits longer.";
  - Save PUTs `/api/settings/updates`, then shows the toast "Update settings saved". A server error shows inline.

- [ ] **Step 1: Write the failing tests.** Use the `updates-list.html` fixture as `_api_updates.json`.
  - `rows and actions match the mockup`: 7 rows; immich has "Update…"; gitea a "Review…" link; wikijs "Database…"; stalwart a `data-upd-mail` link to `/apps/instance/?id=stalwart&tab=mail`; firefly-iii "Show progress".
  - `status is text; at most two badges per row`.
  - `up-to-date toggle`: "14 apps are up to date (hidden). Show them" → 21 rows → "Hide them".
  - `minors confirm lists the five apps and says Update 5 apps`.
  - `majors-too confirm names nextcloud and paperless-ngx with their changes and says Update 7 apps`.
  - `a 409 on apply stays in the dialog`.
  - `Check posts /api/sources/sync`.
  - `window form validates HH:MM and 1–90 and PUTs`: "3:00" → an inline error and no request; a valid value → PUT `{"window_start":"03:00","window_end":"05:00","security_days":7}`.
  - `server time is never converted` (Review Focus 4): with `process.env.TZ='Pacific/Auckland'` set in the test file's setup, the header contains `03:00–05:00 server time`.
  - `phone: secondary actions in the ⋯ sheet` (`matchMedia` at 390 px).
  - The page passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/updates`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the page, fleet, row, window and batch-confirm lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Updates page with fleet list, batch confirms and the maintenance window`.

### Task 12: The batch view

**Files:**
- Create: `ui/apps/hub/components/updates/batch-panel.tsx` and its test.
- Modify: `updates-page.tsx` and `fleet-table.tsx` (the "Other apps" mode), and `ui/parity-ticks.json`.

**Interfaces:**
- Consumes `batchRows`, `batchSummary`, `stepOutcome`, `useOpRecord`, `<OpSteps>` and `useOpProgress`.
- **While `batch.running`:**
  - the panel comes first on the page;
  - `data-upd-batch` holds the summary line "<title> started by <who> at HH:MM · running <dur> · <done> of <n> apps done";
  - *Stop after the current app* (`data-upd-batch-stop`, `data-op="<op_id>"`) POSTs `/api/updates/stop` `{op_id}`, then shows the toast "The batch stops after the current app";
  - a segmented bar (`aria-hidden`) shows the outcomes;
  - the counts are buttons (`data-upd-count="<outcome>"`). Each opens its rows' details and scrolls to and focuses the first;
  - `data-upd-batch-backups` holds "<n> backups taken: <links to /backups/?instance=<id>>", built from the ended child records' `result.archive`;
  - the ordered list has the columns #, Instance, Outcome (a badge with `data-upd-batch-state`), Change and Took, plus Details;
  - below it, "Other apps" is the fleet without the batch's apps, with the action "wait for the batch".
- **Once ended:** the summary block reads "Last batch: <title> — started by … at …, ended … (<dur>). <counts> (stopped by <x> at HH:MM)." It has an *Open batch details* toggle (`aria-expanded`) that shows the same list. The batch stays until the next one starts. An updated app stays in the list: there is no loose list (this replaces `data-upd-rest`).
- **Details** (`data-upd-det-toggle="<key>"`, with `aria-controls` pointing at `data-upd-det="<key>"` inside `data-upd-det-row`):

  | Row state | What Details shows |
  |---|---|
  | open by default | running and failed rows, until the admin toggles a row (that choice is kept for the page's life) |
  | running | `<OpSteps>` from `UpdateView.updating`, plus *Open progress panel* (`data-upd-open-panel="<id>"`) |
  | ended, with an `op_id` | the record (`useOpRecord(…, 'once')`) |
  | 404 | "Updating <id> — its record is no longer kept" and "The Hub no longer keeps this operation's record (it keeps the last 20 per app): its outcome can't be read. Check the app to see where it is." |
  | the Hub answered another op id | "The record can't be read right now: the Hub answered another operation." |
  | queued | "Waiting for its turn (<n> app(s) before it)." |
  | checking | "Checking that <id> can be updated…" (db: "Checking that the database of <id> can be upgraded…") |
  | skipped or not started | its detail |

  An open Output `<details>` and the focus survive a poll, because React keeps the nodes (this replaces `data-sig`). An `aria-live` region announces phase changes of open rows.

- [ ] **Step 1: Write the failing tests.** Use the `batch.html` fixtures.
  - `running batch: summary, counts, ordered list`: the rows are in step order; vaultwarden shows "queued · 1 app before it".
  - `count button opens the failed rows and focuses the first`.
  - `Stop after the current app posts op_id`.
  - `an updated app stays in the batch list`.
  - `a step without an UpdateView keeps its row` (Review Focus 3): there is no action, the change is empty, and nothing throws.
  - `404 record → no longer kept text`; `another op id → the error text`.
  - `an open Output stays open across a poll`: toggle `<details open>`, advance 3000 ms, and the same element is still open.
  - `ended: Last batch line with stopped by, Open batch details toggles the list`.
  - `backups taken links to /backups/?instance=`.
  - `Other apps rows say wait for the batch`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/updates/batch-panel.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the batch lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): batch view with per-app outcomes, inline details and backups taken`.

### Task 13: Database upgrades and *Upgrade all databases…*

**Files:**
- Create: `ui/apps/hub/components/updates/database-upgrades.tsx` and its test.
- Modify: `updates-page.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **The section:** `<DatabaseUpgrades l>` (`data-upd-databases`) is shown only when `l.databases` isn't empty.
  - The intro reads "Each upgrade stops its app, takes and verifies a backup, and rolls back on any failure. Run one from the app's Database tab, or all of them, one app after another (the first failure stops the rest)."
  - Rows carry `data-upd-db="<instance>/<service>"`, with the columns Instance, Database (`<Mono>` service plus engine), Version ("16 → 18") and State.
  - The State badge and note follow the old `DB_STATE` table, verbatim. While a `db_upgrade_batch` runs, `data-upd-db-step` shows "upgrading…" or the step's detail, with one Details per instance.
  - *Open* (`data-upd-db-open`) links to `/apps/instance/?id=<i>&tab=database`.
- ***Upgrade all databases…*** (`data-upd-db-all`) is shown when no batch runs and a row is `pending` or `kept`.
  - It GETs `/api/updates/db-upgrades`. If `plan_hash` is empty, a `confirm()` with only a Close button says "None of them can run now." and lists the items.
  - Otherwise it opens `typedConfirm` with:
    - `title: 'Upgrade all databases'`;
    - `expected: p.typed`;
    - `body`: the intro "These upgrades run one app after another. Each app stops while its database is backed up, verified and upgraded, and is rolled back on failure; the first failure stops the rest.", then the items (`data-upd-db-item`), with a refused item showing a "won't run" badge and its reasons;
    - `note: "You'll be asked to sign in again (a fresh sign-in) before it starts."`;
    - `confirmLabel: 'Upgrade <k> databases'`, where k is the items without refusals;
    - `danger: true`;
    - `hooks: {dialog:'data-upd-db-dialog', input:'data-upd-db-typed', phrase:'data-upd-db-phrase', approve:'data-upd-db-go', cancel:'data-upd-db-cancel'}`.
  - Its `onApprove` calls `freshAuth(p.fresh_auth)` first, with no `await` before it, then POSTs `{plan_hash, typed, code, code_verifier, nonce}`, then shows the toast "Upgrading databases…".
  - A missing `fresh_auth` rejects with "Fresh sign-in isn't available: try again in a moment.". Cancelling the dialog calls `cancelFreshAuth()`.

- [ ] **Step 1: Write the failing tests.**
  - `rows show state words and Open links`.
  - `the button is hidden while a batch runs`.
  - `typed confirm: the server phrase, approve enabled only on an exact match`: `#cf-typed` with "upgrade the databases of 2 apps" enables `#cf-approve[data-upd-db-go]`.
  - `matomo shows won't run with its reason; label says Upgrade 2 databases`.
  - `freshAuth is called synchronously in the approve click`: mock `freshAuth`; a flag set in the mock is true right after `fireEvent.click`.
  - `POST carries the proof and the typed phrase`.
  - `an error stays in the dialog`.
  - `no plan_hash → None of them can run now`.
  - `no fresh_auth → the inline message`.
  - `Cancel calls cancelFreshAuth`.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/updates/database-upgrades.test.tsx`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the database and fresh-auth lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): Database upgrades with the typed confirm and fresh sign-in`.

### Task 14: Playwright suite for the Updates area, and the parity check

**Files:**
- Create: `ui/e2e/updates.spec.ts`, `ui/e2e/updates-fixtures.ts`.
- Create: the static GET fixtures under `internal/httpapi/testdata/uismoke/next/hub/`: `_api_updates.json`, `_api_settings_updates.json`, `_api_instances_firefly-iii_update.json`, `_api_instances_nextcloud_update.json`, and the matching `_op` files. The data comes from the mockups.
- Modify: `ui/parity-ticks.json`. The suite's test names are the ticks for the lines a unit test can't pin fully: layout, theme, phone.

**Interfaces:**
- Consumes `test`, `expectNoA11yViolations`, `expectNoHorizontalScroll` and `settle`, and the projects `{chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}`.
- Scenario data that changes during a test (a running batch that ends, an op that fails, POST answers) uses `page.route()` in `updates-fixtures.ts`, as `routeUpdates(page, scenario: 'idle' | 'running-batch' | 'ended-batch' | 'op-pulling' | 'op-failed' | 'impersonating')`.
- Every test runs in both themes: a `for (const theme of ['dark', 'light'])` loop sets `localStorage['pc-theme']` through `addInitScript`.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `updates list`: `/updates/` loads; `#updates-tab [data-badge=minor]` reads 4 and `[data-badge=major]` reads 3; the 7 rows are there; axe passes; no horizontal scroll; no console or CSP errors.
  - `old hash #updates lands on /updates/`.
  - `update flow`: Update… on immich → the confirm → *Update immich* → the progress sheet opens (right side at desktop, bottom on the phone). The per-image lines show; Stop → *Keep going* is focused → *Yes, stop* POSTs. Axe passes with the sheet open.
  - `refusal inline`: wikijs's Update… shows the alert and no dialog opens.
  - `batch running`: the panel comes first, the count buttons work, Details opens inline, "Other apps" says wait for the batch; no horizontal scroll at 390 px.
  - `long digest ref` (Review Focus 2): a fixture image ref of 140 characters gives `scrollWidth <= clientWidth` on the sheet and the page at 390 px.
  - `typed DB confirm`: `#cf-approve` stays disabled until the phrase matches. Stub fresh-auth by routing the authorize URL to a page that posts the callback message, using Plan 1's fresh-auth e2e helper if one exists; otherwise route the POST and assert the popup was requested from the click.
  - `impersonating` (Review Focus 5): every write control in the list, the card and the sheet is disabled and says "Read-only while impersonating"; *Show progress* still opens the sheet.
  - `instance tab`: `/apps/instance/?id=nextcloud&tab=updates` shows the held note and the major confirm, with Cancel focused.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test updates.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and route helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5: Run the parity check.** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with the table reading `| Updates (Plan 2) | 65 / 65 |`. Then run `grep -c '^- \[ \] Updates (Plan 2)' docs/superpowers/ui-parity.md`. Expected: `0`.
- [ ] **Step 6: Commit** `test(ui): Updates Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (all 65 "Updates (Plan 2)" lines)

Each line's tick names the test given here: `<file>::<test name>`. Paths are under `ui/apps/hub/components/` unless they say otherwise. "e2e" means `ui/e2e/updates.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| id `#tab-updates`, id `#updates-root` | 11 | `updates/updates-page.test.tsx::renders in #updates-root` |
| route `/^updates$/` | 14 | e2e `old hash #updates lands on /updates/` |
| hook `data-upd-section`, `data-upd-box`, `data-upd-reason`, `data-upd-changes`, `data-upd-security` | 10 | `updates/instance-updates-card.test.tsx::shows the held-major note and the changes table` |
| hook `data-upd-failed`, `data-upd-resume` | 10 | `…instance-updates-card.test.tsx::Resume posts {} and toasts` |
| hook `data-upd-mode`, id `#upd-mode`, confirm "Let the maintenance window apply major updates…" | 10 | `…::auto_all asks; Keep the current mode restores the select and sends no PUT` |
| hook `data-upd-go`, confirm "This is a major update of…" | 10 | `…::major confirm lists the changes, Cancel focused, teal button` |
| hook `data-upd-result` | 10 | `…::a refusal shows inline and opens no dialog` |
| confirm `msg` (the row's Update confirm) | 11 | `updates/fleet-table.test.tsx::rows and actions match the mockup` + e2e `update flow` |
| hook `data-upd-one`, `data-kind`, `data-upd-row` | 11 | `fleet-table.test.tsx::rows and actions match the mockup` |
| hook `data-upd-mail` | 11 | same test (the stalwart link) |
| hook `data-upd-toggle-current` | 11 | `fleet-table.test.tsx::up-to-date toggle` |
| hook `data-upd-fleet`, `data-upd-check` | 11 | `updates-page.test.tsx::Check posts /api/sources/sync` |
| hook `data-upd-all`, confirm "Apply every patch and minor update…" | 11 | `updates-page.test.tsx::minors confirm lists the five apps and says Update 5 apps` |
| hook `data-upd-all-major`, `data-majors`, confirm "Apply every update now, majors included…" | 11 | `updates-page.test.tsx::majors-too confirm names nextcloud and paperless-ngx with their changes and says Update 7 apps` |
| hook `data-upd-win-start`, `data-upd-win-end`, `data-upd-sec-days`, `data-upd-settings-save`, ids `#upd-win-start`, `#upd-win-end`, `#upd-sec-days` | 11 | `maintenance-window-form.test.tsx::window form validates HH:MM and 1–90 and PUTs` |
| hook `data-upd-batch` | 12 | `updates/batch-panel.test.tsx::running batch: summary, counts, ordered list` |
| hook `data-upd-batch-state` | 12 | same test |
| hook `data-upd-count` | 12 | `batch-panel.test.tsx::count button opens the failed rows and focuses the first` |
| hook `data-upd-batch-stop`, `data-op` | 12 | `batch-panel.test.tsx::Stop after the current app posts op_id` |
| hook `data-upd-batch-backups` | 12 | `batch-panel.test.tsx::backups taken links to /backups/?instance=` |
| hook `data-upd-det-toggle`, `data-upd-det`, `data-upd-det-row` | 12 | `batch-panel.test.tsx::404 record → no longer kept text` |
| hook `data-sig` (keep the open panel across polls) | 12 | `batch-panel.test.tsx::an open Output stays open across a poll` |
| hook `data-upd-rest` (replaced by one batch list) | 12 | `batch-panel.test.tsx::an updated app stays in the batch list` |
| hook `data-upd-now` | 9 | `op/op-steps.test.tsx::renders per-image lines` + e2e `batch running` |
| hook `data-upd-open-panel` | 12 | e2e `update flow` (the sheet opens from the row) |
| hook `data-upd-databases`, `data-upd-db`, `data-upd-db-open`, `data-upd-db-step` | 13 | `updates/database-upgrades.test.tsx::rows show state words and Open links` |
| hook `data-upd-db-all`, `data-upd-db-box`, `data-upd-db-dialog`, `data-upd-db-item`, `data-upd-db-cancel` | 13 | `database-upgrades.test.tsx::matomo shows won't run with its reason; label says Upgrade 2 databases` |
| hook `data-upd-db-phrase`, `data-upd-db-typed`, id `#upd-db-typed` (now `#cf-typed`), `data-upd-db-go` | 13 | `database-upgrades.test.tsx::typed confirm: the server phrase, approve enabled only on an exact match` |
| fresh-auth `PortcullisFreshAuth.start`, fresh-auth `openDBBatch(root)` | 13 | `database-upgrades.test.tsx::freshAuth is called synchronously in the approve click` |
| hook `data-upd-badge` (updates.js:717) | 6 | `lib/updates/badges.test.ts::badgeCounts counts like the old tab` |

Task 6 also ticks the Plan 1 area's lines that belong to this feature: `hook data-upd-badge` (index.html:874), `id #updates-tab`, `value data-upd-badge="major"` and `value data-upd-badge="minor"`. The test for all four is `packages/ui/src/shell/app-shell.test.tsx::renders two badges with labels`.

The progress panel's own lines in `web/index.html` (the `opp-*` hooks, under Plan 3's area) stay for Plan 3, which reuses `<OpProgressSheet>` for every op and ticks them there.

## Done when

- Tasks 1–14 are merged through reviewed PRs, and CI is green. Task 3 lands after Hub #97, with its docs PR merged first.
- `node ui/scripts/parity.mjs --check` passes with "Updates (Plan 2)" at 65 / 65.
- `TestOpenAPISchemaTodoCount` logs at least 15 fewer `todo` operations than on main before this plan.
- With `HUB_DEV=1 HUB_UI=next`, `/updates/` and `/apps/instance/?id=…&tab=updates` work end to end on the fixture Hub, in three engines, two viewports and both themes.
- The Plan 3 mockup checkpoint (Apps, Marketplace, instance pages; phone and desktop) is ready to show the user.
