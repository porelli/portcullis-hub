# Next.js UI — Plan 1: Foundation — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build everything every feature area needs, on the integration branch `feat/ui-next`, with the old UI still the default:
- the npm workspace and static-export build;
- Go embedding and serving with per-file hash CSP;
- `/api/session`;
- the OpenAPI route spec and generated client;
- the design system and base components;
- both app shells (desktop and phone), fresh-auth, and the old-link redirect table;
- the parity checklist;
- the CI / Docker / Playwright harness.

**Architecture:**
- Two Next.js apps (`ui/apps/hub`, `ui/apps/people`) export to `ui/dist/hub` and `ui/dist/people`.
- A Go package `ui` embeds `ui/dist`, and the Hub serves it per listener when `HUB_DEV=1` and `HUB_UI=next`. The env switch is temporary: cutover (Plan 12) deletes it and the old UI.
- Shared code lives in `ui/packages/{tokens,ui,api,routes}`.

**Tech Stack:**
- Next.js (App Router, `output: 'export'`), React and TypeScript (strict);
- Tailwind CSS v4, shadcn/ui on Radix, and lucide;
- TanStack Query and TanStack Table;
- react-hook-form and zod;
- openapi-typescript and openapi-fetch;
- Vitest and Testing Library;
- Playwright 1.65.1 and @axe-core/playwright;
- Go 1.27.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md` (approved 2026-12-21). Read it before any task.

## The plan series

Plans 2–12 are written one at a time, each after the user approves that area's mockups (the spec's design checkpoints). Each one consumes this plan's Interfaces.

| # | Plan |
|---|---|
| 1 | Foundation (this plan) |
| 2 | Updates |
| 3 | Apps, Marketplace, instance pages |
| 4 | Backups |
| 5 | Doctor + Usage + Live |
| 6 | Access (SSH, VPN devices, sign-in history) |
| 7 | Settings (all subtabs) |
| 8 | Audit + confirm page |
| 9 | people.&lt;domain&gt; (directory, people and group pages, invites, Sign-in page, VPN page, impersonation-stop) |
| 10 | Restyles: Keycloak theme and extension pages, enroll, docs theme |
| 11 | group-gate restyle, in the Rust gate after its switch |
| 12 | Parity sign-off and cutover |

## Global Constraints

- Static export only: `output: 'export'`, `images.unoptimized: true`, `trailingSlash: true`. No server code, no `next/headers`, no route handlers, no middleware.
- No page uses Go template values. Runtime values come from `GET /api/session`.
- ID routes use fixed paths with query parameters (e.g. `/apps/instance/?id=nextcloud&tab=backups`). Path segments are never runtime ids.
- **CSP on every served HTML file:**
  - `default-src 'self'; script-src 'self' <the file's sha256 hashes>; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'`;
  - `<the Keycloak origin>` is added to `connect-src` and `form-action` only where fresh-auth needs it.
- `script-src` never contains `'unsafe-inline'` or `'unsafe-eval'`. No `dangerouslySetInnerHTML` with server data, ever (an ESLint rule bans the prop outright).
- Every non-GET request sends `Content-Type: application/json`, except the multipart `/api/directory/import/review`.
- Secrets never go in URLs, localStorage, sessionStorage, console logs or toasts.
- Polling uses today's cadence (Live 10 s, drift 15 s) and pauses while `document.visibilityState === 'hidden'`.
- The people listener serves only `ui/dist/people` files. The Hub listener serves only `ui/dist/hub`.
- **Supply chain:**
  - every npm version is pinned exactly in `package.json`, and `package-lock.json` is committed;
  - installs run `npm ci --ignore-scripts`;
  - Node is pinned by image digest in the Dockerfile and by exact version in CI;
  - no CDN or runtime fetch of code or fonts (fonts are self-hosted files).
- **Design system direction B, "Ops console":**
  - dark default plus a light theme, following `prefers-color-scheme` until the user chooses (the choice is stored in localStorage key `pc-theme`, values `dark` or `light`);
  - one teal accent;
  - semantic colours always paired with a text label;
  - monospace for versions, ids, hashes, paths and commands;
  - WCAG 2.2 AA contrast in both themes.
- **Fully mobile:**
  - the sidebar is a drawer below the `md` breakpoint (768 px);
  - tables become stacked rows below `md`;
  - touch targets are at least 44 px;
  - no hover-only actions;
  - Playwright runs at 390×844 and 1440×900.
- **Browsers:** Playwright runs chromium, webkit and firefox.
- **Old UI freeze:** `web/` and the Go `html/template` pages are not modified by any task in this plan.
- **Repo rules for every task:**
  - use Edit/Write for files;
  - `rm` only with literal absolute paths, one per call;
  - never use bare `git stash`;
  - never name the private repo, AWS profiles or account ids;
  - follow the Hub's CLAUDE.md;
  - the contract page (`portcullis-docs/docs/guides/integration-contracts.md`, Hub copy `web/docs/integration-contracts.md`) is changed first for any new endpoint.

## Review Focus

1. **Expired sign-in mid-session.** forward-auth answers an API call with a redirect or an HTML page instead of JSON. The client must detect a non-JSON response or a cross-origin redirect and reload the page, so sign-in runs again. It must never show raw HTML or a JSON parse error. Pinned in Task 6.
2. **Theme flash.** A dark-preferring user must not see a light flash on load. The theme is set before first paint by a tiny inline script whose hash is in the CSP. Pinned in Tasks 3 and 9.
3. **Cross-listener chunk request.** A `/_next/static/...` path that exists only in the hub export, requested on the people listener, gets 404, and so does any path traversal (`..`, encoded `%2e%2e`). Pinned in Task 2.
4. **Deep link with an unknown or missing `id`.** `/apps/instance/` with no `id`, or one that doesn't exist, shows a not-found state inside the shell, never a blank page or a crash. The shell provides the `NotFound` state. Pinned in Task 9.
5. **Long names on a phone.** A 60-character portal name or user email in the header or drawer at 390 px truncates with an ellipsis and a title tooltip, and never overflows horizontally. Pinned in Task 12 (Playwright `scrollWidth <= clientWidth`).

---

### Task 1: The npm workspace and the two static-export apps

**Files:**
- Create: `ui/package.json`, `ui/package-lock.json`, `ui/tsconfig.base.json`, `ui/eslint.config.mjs`, `ui/.npmrc` (`ignore-scripts=true`, `fund=false`, `audit=false`).
- Create: `ui/apps/hub/{package.json,next.config.ts,tsconfig.json,app/layout.tsx,app/page.tsx}` and the same for `ui/apps/people`.
- Create: `ui/dist/README.md` (committed; explains that `make ui` fills this folder) and `.gitignore` entries `ui/dist/*` and `!ui/dist/README.md`.
- Modify: add a `Makefile` with targets `ui` (`cd ui && npm ci && npm run build`) and `ui-check` (`npm run typecheck && npm run lint && npm test`).

**Interfaces:**
- Produces:
  - npm scripts in `ui/package.json`: `build` (all apps, then Task 3's manifest step), `typecheck`, `lint`, `test` (Vitest, all workspaces), `gen:api` (Task 6);
  - export output paths `ui/dist/hub/` and `ui/dist/people/`.

- [ ] **Step 1: Write the failing check.** `ui/scripts/check-dist.mjs` exits 1 unless `ui/dist/hub/index.html` and `ui/dist/people/index.html` exist, and no file under `ui/dist/*/` is named `*.txt` with RSC payloads outside `_next/`. Add it as the last step of `npm run build`.
- [ ] **Step 2:** Run `cd ui && npm run build`. Expected: FAIL (there are no apps yet).
- [ ] **Step 3: Scaffold the apps.**
  - `next.config.ts` sets `output: 'export'`, `distDir`, `images: { unoptimized: true }`, `trailingSlash: true` and `poweredByHeader: false`.
  - Next writes its export to `out/` by default. The build script copies or moves each app's export to `ui/dist/<app>/` (use Next's `distDir` only if it gives the export path directly in this Next version).
  - `tsconfig` is strict with `noUncheckedIndexedAccess: true`.
  - The ESLint config extends next/core-web-vitals and adds the `react/no-danger` rule as an error.
  - Pin every dependency to an exact version: the latest stable at the time, recorded in the lockfile.
- [ ] **Step 4:** Run `cd ui && npm ci && npm run build && npm run typecheck && npm run lint`. Expected: PASS, and the two `index.html` files exist.
- [ ] **Step 5: Commit** `feat(ui): npm workspace with two static-export Next apps`.

### Task 2: The Go `ui` package: embed, serve and keep the listeners apart

**Files:**
- Create: `ui/embed.go` (package `ui`, `//go:embed all:dist`), `ui/serve.go`, `ui/serve_test.go`.
- Modify: `internal/httpapi/server.go`. In `Handler()` and `PeopleHandler()`, when `s.cfg.NextUI` is true, mount `ui.Handler(ui.Hub)` / `ui.Handler(ui.People)` at `/` instead of `handleIndex`, `/static/` and the template pages.
- Modify: `cmd/hub`. `HUB_UI=next` sets `Config.NextUI` only with `HUB_DEV=1`; otherwise the Hub refuses to start, matching the existing `HUB_FIXER_IMAGE` pattern. An unset `HUB_UI` means the old UI.
- Test: `ui/serve_test.go`, plus `internal/httpapi/nextui_listener_test.go`.

**Interfaces:**
- Produces:
  - `type App string` with `const Hub App = "hub"` and `const People App = "people"`;
  - `func Handler(app App) (http.Handler, error)`, which errors when the app's `index.html` is missing, with the message `ui: dist/<app>/index.html missing — run "make ui"`;
  - `func Files(app App) ([]string, error)` (every served path, used by tests);
  - `func CSP(app App, file string) string`, which in this task returns the Global Constraints policy with no hashes (Task 3 adds them).

- [ ] **Step 1: Write the failing tests** in `ui/serve_test.go`. Use a test-only `fstest.MapFS` swapped in through an unexported `var distFS fs.FS = dist`.
  - `GET /` → `index.html`, 200, `Cache-Control: no-cache`.
  - `GET /apps/instance/` → `apps/instance/index.html`.
  - `GET /apps/instance` → 308 to `/apps/instance/`, query kept.
  - `GET /_next/static/chunks/a-123.js` → 200, `Cache-Control: public, max-age=31536000, immutable`, `Content-Type: text/javascript; charset=utf-8`.
  - Every response has `X-Content-Type-Options: nosniff` and `Referrer-Policy: no-referrer`.
  - `GET /nope/` → 404, serving the app's exported `404.html` with status 404.
  - `GET /../people/index.html`, `GET /%2e%2e/x` and `GET /_next/../index.html` → 404.
  - A missing `index.html` → `Handler` returns the error text above.
- [ ] **Step 2: Write the failing test** `TestNextUIListenersServeOnlyTheirApp` in `internal/httpapi/nextui_listener_test.go`. With both dists in a MapFS, a hub-only file such as `_next/static/chunks/hubonly.js` is 404 on `PeopleHandler()`, and the reverse holds for a people-only file. `/api/` routes are unchanged on both listeners: compare against the existing `TestPeopleListenerHasNoAppRoutes` route list.
- [ ] **Step 3:** Run `go test ./ui/ ./internal/httpapi/ -run 'Serve|NextUI'`. Expected: FAIL.
- [ ] **Step 4: Implement `Handler`.**
  - Clean the path with `path.Clean`, and reject it if it contains `..` after unescaping.
  - Map `/x/` to `x/index.html`.
  - Files under `_next/static/` are immutable; everything else is `no-cache`.
  - Set the content type from the extension.
  - Set the CSP for `.html` files from `CSP(app, file)`.
- [ ] **Step 5:** Run the same tests. Expected: PASS. Also run `go test ./...`: the old-UI tests are unaffected.
- [ ] **Step 6: Commit** `feat(ui): embed and serve the Next exports per listener (HUB_UI=next, dev only)`.

### Task 3: Per-file CSP hash manifest

**Files:**
- Create: `ui/scripts/csp-manifest.mjs` and `ui/scripts/csp-manifest.test.mjs` (Vitest).
- Modify: `ui/serve.go` (read `dist/<app>/csp.json`), `ui/serve_test.go`.

**Interfaces:**
- Produces: `ui/dist/<app>/csp.json`, shaped `{"<file path relative to the app's dist>": ["sha256-<base64>", …]}` for every `.html` file. `CSP(app, file)` builds the header from the Global Constraints string and those hashes.

- [ ] **Step 1: Write the failing Vitest tests.**
  - For an HTML fixture with two inline `<script>` blocks and one `<script src>`, the manifest lists exactly the two sha256 values of the inline bodies (bytes as written, base64).
  - A file whose inline script carries an `on*=` attribute anywhere (`onclick=` etc.) makes the script exit 1 with `inline event handler in <file>`.
  - `<script type="application/json">` data blocks are not hashed, because they don't execute.
- [ ] **Step 2: Write the failing Go test** `TestServedHTMLHasMatchingCSP`, over the real `ui/dist` when present (`t.Skip` with "run make ui" when absent locally; CI sets `PORTCULLIS_UI_REQUIRE=1` to make it a failure).
  - For every served `.html` file, parse the inline scripts with `golang.org/x/net/html`, hash them, and assert that each hash is in the served `Content-Security-Policy`.
  - Assert the policy contains no `'unsafe-inline'` in `script-src`.
- [ ] **Step 3:** Run both. Expected: FAIL.
- [ ] **Step 4: Implement.** The manifest step runs after `next build` in `npm run build`. Use a real HTML parser (parse5) in the script, not regexes.
- [ ] **Step 5:** Run `cd ui && npm run build && npm test && cd .. && PORTCULLIS_UI_REQUIRE=1 go test ./ui/`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(ui): per-file script hash CSP from a build manifest`.

### Task 4: `GET /api/session` on both listeners

**Files:**
- Modify (first): the contract page in portcullis-docs, §5.1. Add the endpoint, marked **NEW (UI rewrite)**, and copy it to `web/docs/integration-contracts.md`. This is a separate docs PR, merged before the Hub PR, following the repo's merge-order rule.
- Create: `internal/httpapi/session.go`, `internal/httpapi/session_test.go`.

**Interfaces:**
- Produces: `GET /api/session` → 200 with a JSON body:

```json
{"listener":"hub"|"people","domain":"…","hub_url":"https://hub.<d>","people_url":"https://people.<d>","portal_name":"…","user":"<username>","email":"…","is_admin":true,"bootstrap_admin":false,
 "impersonation":null|{"admin":"…","target":"…","expires_at":"RFC3339"},
 "fresh_auth":{"authorize_url":"…","client_id":"…","redirect_uri":"…"}}
```

  - The values are exactly the ones `handleIndex`/people.html get today. Reuse those functions; don't duplicate the logic.
  - `Cache-Control: no-store`.
  - It goes through the existing middleware chain unchanged.

- [ ] **Step 1: Write the failing tests.**
  - On each listener, the fields equal what the old template data would hold, for an admin, a non-admin on people, and an impersonation session.
  - The response has no field holding a token.
  - The people listener answers `"listener":"people"`.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run Session`. Expected: FAIL.
- [ ] **Step 3:** Implement `func (s *Server) handleSession(w http.ResponseWriter, r *http.Request)` and register it on both muxes.
- [ ] **Step 4:** Run the same test. Expected: PASS. Run `go test ./internal/httpapi/`. Expected: PASS, with `TestPeopleListenerHasNoAppRoutes` updated to allow `/api/session`.
- [ ] **Step 5: Commit** `feat(httpapi): GET /api/session for the static UI`.

### Task 5: Route recorder and OpenAPI route-coverage spec

**Files:**
- Create: `internal/httpapi/routes.go` (a `recordingMux`) and `internal/httpapi/openapi_test.go`.
- Modify: `internal/httpapi/server.go`, and any file that registers routes, so registration goes through `recordingMux` (a mechanical change: same patterns, same handlers).
- Create: `api/openapi.yaml`, OpenAPI 3.1.

**Interfaces:**
- Produces:
  - `func (s *Server) Routes() (hub, people []Route)`, where `type Route struct{ Method, Pattern string }` and Method is `""` for patterns that have none;
  - `api/openapi.yaml` with one operation per route. Each operation has `operationId` (camelCase from method and path), `tags` (the UI area), and `x-portcullis-listener: hub|people|both`.
  - Schemas: `components.schemas.Error` (`{error: string, error_kind?: string}`) on every operation's 4xx/5xx. Request and response schemas are **filled per area in Plans 2–9**; in this plan an operation may use `{}` with `x-portcullis-schema: todo`.

- [ ] **Step 1: Write the failing test** `TestOpenAPICoversEveryRoute`.
  - Every `/api/` route on either mux appears in `api/openapi.yaml` with the same method, path (with Go `{id}` written the same way) and listener.
  - The spec has no operation that isn't registered.
  - Routes without a method in their pattern, such as `/api/templates/status/` (prefix handlers), are listed with `x-portcullis-methods` from the handler's method check. Find each one by reading its handler.
- [ ] **Step 2: Write the failing test** `TestOpenAPISchemaTodoCount`, which prints how many operations are still `todo`. It never fails in this plan. Plan 12 turns it into "must be 0".
- [ ] **Step 3:** Run `go test ./internal/httpapi/ -run OpenAPI`. Expected: FAIL.
- [ ] **Step 4:** Implement the recorder, which wraps `*http.ServeMux` and records every `Handle` / `HandleFunc` pattern. Then write `api/openapi.yaml`. Generate the first draft with a throwaway program over `Routes()`, then hand-edit the tags.
- [ ] **Step 5:** Run `go test ./internal/httpapi/`. Expected: PASS.
- [ ] **Step 6: Commit** `feat(api): OpenAPI route-coverage spec checked against both muxes`.

### Task 6: The generated API client

**Files:**
- Create: `ui/packages/api/{package.json,src/schema.d.ts (generated),src/client.ts,src/client.test.ts}`.
- Modify: `ui/package.json`. `gen:api` runs `openapi-typescript ../api/openapi.yaml -o packages/api/src/schema.d.ts`. CI checks that the generated file is unchanged (`git diff --exit-code`).

**Interfaces:**
- Produces:
  - `export const api` (an openapi-fetch client): `credentials: 'same-origin'`, base URL `''`, and `Content-Type: application/json` on every non-GET request whose body isn't `FormData`;
  - `export class ApiError extends Error { status: number; kind?: string }`;
  - `export function unwrap<T>(r): T`, which throws `ApiError` from `{error, error_kind}`;
  - `export function onSessionLost(cb: () => void)`;
  - the default behaviour is `location.reload()` when a response is a redirect to another origin (`response.type === 'opaqueredirect'` or a final `response.url` origin ≠ `location.origin`), or is 200 with a non-JSON `Content-Type` on an `/api/` call.

- [ ] **Step 1: Write the failing Vitest tests** (msw, or a fetch mock).
  - A POST sends `Content-Type: application/json`.
  - A FormData POST doesn't set it.
  - `{error:"x", error_kind:"no_platform"}` with 409 → `ApiError` with status 409 and kind `no_platform`.
  - An HTML 200 answer → the `onSessionLost` callback fires, and the error isn't surfaced to the caller as a parse error.
  - A secret-looking body is never passed to `console`: spy on `console.*` and assert it isn't called.
- [ ] **Step 2:** Run `cd ui && npm test -w packages/api`. Expected: FAIL.
- [ ] **Step 3:** Implement it with `redirect: 'manual'` on fetch, so a forward-auth redirect is detectable.
- [ ] **Step 4:** Run the same tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): typed API client with session-loss handling`.

### Task 7: Design tokens and the shared CSS files for server-rendered pages

**Files:**
- Create: `ui/packages/tokens/{package.json,tokens.ts,theme.css,build.mjs,contrast.test.ts}`.
- The build writes `ui/dist/shared/portcullis-tokens.css` and `ui/dist/shared/portcullis-base.css`, plus `ui/dist/shared/SHA256SUMS`.

**Interfaces:**
- Produces:
  - CSS custom properties on `:root[data-theme=dark]` (also the default) and `:root[data-theme=light]`: `--pc-bg`, `--pc-surface`, `--pc-surface-2`, `--pc-border`, `--pc-text`, `--pc-text-muted`, `--pc-accent`, `--pc-accent-fg`, `--pc-info`, `--pc-warn`, `--pc-danger`, `--pc-success` (each with an `-fg`), `--pc-focus`, `--pc-radius`, `--pc-font-sans`, `--pc-font-mono`;
  - a 4 px spacing scale `--pc-space-1..12`;
  - a Tailwind v4 `@theme` mapping in `theme.css`;
  - `portcullis-base.css` classes for server-rendered pages: `.pc-page`, `.pc-card`, `.pc-btn` (`.pc-btn--primary`, `.pc-btn--danger`), `.pc-alert` (`--info`, `--warn`, `--danger`), `.pc-field`, `.pc-sitebar`.
  - The accent is teal, the fonts are self-hosted files in `ui/packages/tokens/fonts/`, and the final colour values are derived from the Raised-gate logo (`web/mark.svg`).

- [ ] **Step 1: Write the failing test** `contrast.test.ts`. For both themes, text on bg, text on surface, text-muted on bg, accent-fg on accent, and every semantic `-fg` on its colour reach at least 4.5:1, using the WCAG relative luminance formula. Focus on bg reaches at least 3:1.
- [ ] **Step 2:** Run `npm test -w packages/tokens`. Expected: FAIL.
- [ ] **Step 3:** Implement the tokens and the build. The build writes plain CSS with no `@import` of remote files.
- [ ] **Step 4:** Run the tests and `npm run build`. Expected: PASS, and `SHA256SUMS` lists both CSS files.
- [ ] **Step 5: Commit** `feat(ui): direction-B design tokens and shared CSS for server-rendered pages`.

### Task 8: Base component library

**Files:**
- Create: `ui/packages/ui/src/{button,badge,dialog,confirm-dialog,typed-confirm-dialog,sheet,dropdown-menu,input,form,table,data-table,toast,skeleton,empty-state,not-found,mono}.tsx`. Use shadcn sources adapted to the tokens, plus a `*.test.tsx` per component.

**Interfaces:**
- Produces:
  - `<ConfirmDialog title body confirmLabel danger? onConfirm>` (returns a Promise);
  - `<TypedConfirmDialog expected="<text>" …>`. Its input has `id="cf-typed"` and its confirm button `id="cf-approve"`, the ids core's e2e already uses. The button is enabled only when the input is exactly `expected`.
  - `<DataTable columns data mobile="stack">`: a TanStack Table that renders a stacked-rows layout below `md` (each row a card with label/value pairs);
  - `<Mono>` for versions and ids;
  - `<NotFound what>` and `<EmptyState>`;
  - `toast.error(message)`, which strips anything after 200 characters, matching the API error length.

- [ ] **Step 1: Write the failing tests.**
  - Each component passes `vitest-axe` with no violations.
  - `TypedConfirmDialog` keeps confirm disabled until there is an exact match, including trailing spaces.
  - `ConfirmDialog` resolves `false` on Escape and on overlay click.
  - `DataTable` in a 390 px container renders the stacked layout: assert no `<table>`, and a label/value pair per cell.
  - No component calls `window.confirm`, `alert` or `prompt`: a test greps the package source.
- [ ] **Step 2:** Run `npm test -w packages/ui`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same tests. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): base components (dialogs, typed confirm, data table, toast)`.

### Task 9: App shells: layout, navigation, theme, session, impersonation banner, polling

**Files:**
- Create in `ui/packages/ui/src/shell/`: `session.tsx`, `theme.tsx`, `theme-init.ts`, `app-shell.tsx`, `impersonation-banner.tsx`, `use-poll.ts`, and tests.
- Modify: `ui/apps/hub/app/layout.tsx` (sidebar sections Apps, Updates, Backups, Doctor, Usage, Live, Access, Settings, Audit, each a placeholder page `app/<section>/page.tsx` showing `<EmptyState>`); `ui/apps/people/app/layout.tsx` (its own nav: People, Groups, Sign-in, My apps; placeholders).

**Interfaces:**
- Produces:
  - `<SessionProvider>` plus `useSession(): Session`. Its type is generated from Task 5's spec for `/api/session`. While loading it renders a skeleton; on an error it shows a retry state.
  - `<ThemeProvider>` plus `useTheme(): {theme, setTheme}`.
  - `theme-init.ts` is the source of a tiny inline `<head>` script. It sets `document.documentElement.dataset.theme` from localStorage `pc-theme`, else from `prefers-color-scheme`, before paint. Its hash goes in the CSP through Task 3.
  - `<AppShell nav={NavItem[]} >` with `type NavItem = {href: string, label: string, icon: LucideIcon, badge?: () => number | undefined}`. It shows the sidebar from `md` up and a drawer below (a hamburger button, `aria-label="Open navigation"`). The header shows the portal name and user, truncated with a `title` tooltip, plus the theme toggle. The current item gets `aria-current="page"`.
  - `<ImpersonationBanner>`, with ids `pc-imp-banner` and Stop `pc-imp-stop`, the ids core's e2e uses. While impersonating, `useSession().impersonation` makes `useCanWrite()` return false. Write buttons built with `<Button write>` are then disabled, with the reason "Read-only while impersonating".
  - `usePoll(key, fn, ms)` wraps TanStack Query `refetchInterval` and returns `false` while `document.visibilityState === 'hidden'`.
  - A query-string router helper `useQueryParam(name)`.

- [ ] **Step 1: Write the failing tests.**
  - The theme init picks `light` from a stored value over a dark `prefers-color-scheme`.
  - Below `md` the nav is in a drawer and the hamburger exists; from `md` up the sidebar is visible.
  - With an impersonation session, a `<Button write>` is disabled and shows the reason.
  - `usePoll` doesn't call `fn` while hidden, and calls it again within one interval after becoming visible.
  - An instance-style page with no `id` renders `<NotFound>`.
- [ ] **Step 2:** Run `npm test`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run `npm test && npm run build`. Expected: PASS. `csp.json` lists the theme-init hash for every HTML file.
- [ ] **Step 5: Commit** `feat(ui): app shells, theme, session, impersonation banner, polling`.

### Task 10: Fresh-auth popup and callback

**Files:**
- Create: `ui/packages/ui/src/freshauth/{opener.ts,callback.ts,*.test.ts}`.
- Modify: both apps' root page (`app/page.tsx`), which runs `handleFreshAuthCallback()` first.

**Interfaces:**
- Consumes: `useSession().fresh_auth` (Task 4).
- Produces:
  - `freshAuth(opts?: {kcAction?: string}): Promise<{code, state, error, kc_action_status}>`;
  - `handleFreshAuthCallback(): boolean`.
  - Both carry over exactly the behaviour documented in `web/freshauth-callback.js` and `web/freshauth.js`:
    - the code and state are removed from the URL and history at once;
    - they are posted only to a same-origin opener, at exactly this origin;
    - the page shows "Signed in. You can close this window." and calls `close()`;
    - `kc_action_status` is forwarded;
    - a callback carrying only `kc_action_status` is handled.

- [ ] **Step 1: Write the failing tests.**
  - With `?code=c&state=s` and a same-origin opener mock, the opener receives `{type:'portcullis-fresh-auth', code:'c', state:'s', error:'', kc_action_status:''}` targeted at `location.origin`, and `history.replaceState` removed the query.
  - A cross-origin opener (accessing its location throws) receives nothing.
  - No query → returns false and does nothing.
- [ ] **Step 2:** Run. Expected: FAIL.
- [ ] **Step 3:** Implement. Keep `freshauth.js`'s comments, adapted, as the doc comments.
- [ ] **Step 4:** Run. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): fresh-auth popup and callback`.

### Task 11: Old-link redirect table and the parity checklist

**Files:**
- Create: `ui/packages/routes/{legacy.json,legacy.ts,legacy.test.ts}`, and `internal/httpapi/legacy_routes_test.go`.
- Create: `ui/scripts/parity.mjs`, which generates `docs/superpowers/ui-parity.md`.

**Interfaces:**
- Produces:
  - `legacy.json`: an ordered list of `{"hash": "<regex matching the old hash, from index.html's ROUTES table>", "to": "/path/?q=$1…", "app": "hub"|"people"}`;
  - `redirectLegacyHash(location): string | null`, which every root page calls before rendering;
  - `ui-parity.md`: a checklist with one line per old-UI feature, each line `- [ ] <area> | <item> | <old source file:line> | <old test file> | new test: —`.

- [ ] **Step 1: Write the failing tests.**
  - TS: every example hash in `legacy.json`'s `examples` field maps to the given path. Unknown hashes return null.
  - Go `TestEveryEmittedHashHasANewRoute`: reuse the hash-collecting part of `webui_nav_test.go` (every hash the Hub emits in notifications, mail, CLI output and MCP text). Each collected hash must match some `legacy.json` entry.
- [ ] **Step 2:** Run both. Expected: FAIL.
- [ ] **Step 3:** Write `legacy.json` from `web/index.html`'s ROUTES table and people.html's hash routes. Map each route to the new path scheme: sections `/apps/`, `/updates/`, …; the instance at `/apps/instance/?id=&tab=&opt=`; the Marketplace at `/apps/marketplace/?id=`; Settings at `/settings/?section=`; people at `/people/?name=` and `/groups/?name=`.
- [ ] **Step 4:** Write `parity.mjs`. It reads `web/*.js` and `web/*.html` for `data-*` action hooks, `id`s, ROUTES, `confirm(` and fresh-auth calls, and `internal/httpapi/webui_*_test.go` for tested functions. It writes the checklist grouped by Plans 2–9's areas.
- [ ] **Step 5:** Run both tests, and `node ui/scripts/parity.mjs`. Expected: PASS, and `ui-parity.md` is generated with every line unticked. Commit both.
- [ ] **Step 6: Commit** `feat(ui): legacy hash redirects and the generated parity checklist`.

### Task 12: Build, CI, Playwright harness and repo rules

**Files:**
- Modify: `Dockerfile`. Add `FROM node:<LTS>-alpine@sha256:<digest> AS ui` (a pinned digest with the version comment the file uses), which runs `npm ci --ignore-scripts` then `npm run build` in `/ui`. Then `COPY --from=ui /ui/dist ./ui/dist` before `go build`.
- Modify: `.github/workflows/build.yml`.
  - Add a `ui` job: `actions/setup-node` with an exact pinned Node version, then `npm ci --ignore-scripts`, `npm run gen:api && git diff --exit-code`, `npm run typecheck`, `npm run lint`, `npm test` and `npm run build`. Upload `ui/dist` as an artifact.
  - The `test` job downloads the artifact before `go test` and sets `PORTCULLIS_UI_REQUIRE=1`.
  - Extend the Playwright install to `chromium webkit firefox`.
- Create: `ui/e2e/{playwright.config.ts,fixtures-hub.ts,shell.spec.ts}`. The fixture Hub is a Go test binary (`internal/httpapi/testdata/uismoke` pattern) started with `HUB_DEV=1 HUB_UI=next` and the JSON fixtures; reuse `check.js`'s fixture approach.
- Modify: `.github/dependabot.yml`, adding the `npm` ecosystem for `/ui` (grouped, weekly) like the existing entries.
- Modify: `CLAUDE.md`. Replace the "vanilla JS, no build step, no npm" rule with the spec's supply-chain policy. Add a `ui/` row to the Layout table and note the old-UI freeze.

**Interfaces:**
- Produces:
  - `npx playwright test` in `ui/e2e`, with projects `{chromium, webkit, firefox} × {phone 390×844, desktop 1440×900}`;
  - the helpers `expectNoA11yViolations(page)` and `expectNoHorizontalScroll(page)`, which Plans 2–9 use.

- [ ] **Step 1: Write the failing spec `shell.spec.ts`.** For each project:
  - the Hub shell loads with no console errors and no CSP violations (listen for `securitypolicyviolation` and `console` error events);
  - axe finds no violations;
  - the drawer works at phone size;
  - the theme toggle switches `data-theme` and persists across a reload;
  - a 60-character portal name and email at 390 px give `scrollWidth <= clientWidth` (Review Focus 5);
  - the same checks pass for the people shell.
- [ ] **Step 2:** Run `cd ui/e2e && npx playwright test`. Expected: FAIL until the fixture Hub runs.
- [ ] **Step 3:** Implement the fixture-Hub launcher and the CI and Docker changes.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test` locally. Then build the image `docker build -t hub-ui-test .` and run `docker run --rm hub-ui-test hub --help`. Expected: all PASS. Push the branch and confirm the CI run is green.
- [ ] **Step 5: Commit** `ci(ui): build the Next exports in Docker and CI; Playwright shell suite in three engines and two viewports`.

---

## Done when

- `feat/ui-next` has Tasks 1–12 merged through reviewed PRs, and CI is green.
- With `HUB_DEV=1 HUB_UI=next`, both listeners serve the new shells. Without the switch, the Hub is byte-for-byte the old UI.
- `ui-parity.md` exists, with all items unticked.
- The Plan 2 mockup checkpoint (Updates, phone and desktop) is ready to show the user.
