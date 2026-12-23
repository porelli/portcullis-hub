# Portcullis UI rewrite (Next.js static export) — design

Status: draft for review, 2026-12-21. Repos: portcullis-hub (the main one), portcullis (core), portcullis-keycloak, portcullis-docs.

## Intent

The user wants Portcullis to look modern, polished and professional, with **every page in one consistent style and structure**. Today the Hub is about 1.7 MB of hand-written vanilla JS that builds HTML strings. Every other surface (group-gate pages, the Keycloak theme, enroll, the docs) has its own look. The rewrite replaces the Hub and people UIs with a typed, component-based app and gives every surface one shared design system.

## User decisions (verbatim rulings)

- **Next.js, as a static export served by the Hub.** There is no Next.js server (2026-12-18).
- **Approach A: rewrite everything and switch once** (2026-12-21). The new UI is built in full, then replaces the old one in one cutover. There is no period with old and new tabs side by side.
- **Visual direction B, "Ops console", dark-first** (2026-12-21): dense tables, monospace versions and ids, one teal accent, plus a light theme. The mockup was the Updates screen with a sidebar, a page header with the primary action, and a table.
- **No GraphQL.** Keep the REST API, describe it in OpenAPI, and generate a typed client (2026-12-21, my recommendation, not objected to).

## Goals

1. **The new UI covers everything:** the Hub admin UI and the people.&lt;domain&gt; UI, with every feature the old UI has. Feature parity is the cutover gate.
2. **One design system** (tokens, type, spacing, components) used by:
   - the Next apps;
   - the group-gate pages (step-up, needs-stronger, present-certificate, ended, signout, signed-out, signin-unavailable, portal, site bar, impersonation banner, VPN-only);
   - the Keycloak login theme and the extension's FreeMarker pages;
   - enroll's invite page.
   The docs site keeps Zensical's standard theme (user ruling 2026-12-23: documentation isn't migrated or restyled).
3. **Same or stronger security posture:**
   - every page gets a strict CSP, including the main Hub page, which has none today;
   - same CSRF rules and same listener separation;
   - no external fetches.
4. **Type safety end to end:** TypeScript strict mode, with API types generated from an OpenAPI spec that is checked against the Go routes.
5. **Accessibility:**
   - full keyboard use;
   - visible focus;
   - WCAG 2.2 AA contrast in both themes;
   - correct ARIA, which Radix primitives provide;
   - respect for `prefers-reduced-motion` (the gate animation).

## Non-goals

- No change to the API's behaviour or the authorization model. The rewrite consumes the API as it is, apart from the cleanups listed in "API".
- No server-side rendering, no Next.js server, no edge functions, no `next/image` optimisation.
- No i18n: the UI stays English-only, as today.
- No GraphQL, websockets or SSE. The UI keeps today's polling cadence.
- The group-gate, Keycloak and enroll pages are **not** turned into Next pages. They stay server-rendered by their owners: group-gate (Python, then Rust), Keycloak (FreeMarker), enroll (Go). They share the design system's CSS and markup patterns.

## Anti-goals (a failure even if it "works")

- A cutover that loses a feature, a guard or a confirmation the old UI had. That includes fresh-auth prompts, typed confirmations (`#cf-typed`), impersonation refusal, LAN-only notes, and the "AI never skips" backup rule.
- Any inline script that isn't hash-pinned in the CSP, or any `dangerouslySetInnerHTML` of server data.
- Shipping npm packages fetched at runtime from a CDN, or a build that needs network access beyond the npm registry.
- The people.&lt;domain&gt; listener able to serve any admin page or chunk.
- Breaking core's Playwright e2e suites without updating them in the same change set.

## Constraints

- **Static export only.** `next build` with `output: 'export'` writes plain files, and the Hub serves them from `embed.FS`.
- **Runtime data.** No page may depend on template values at render time. The values Go templates inject today (Domain, HubURL, PeopleURL, PortalName, User, BootstrapAdmin) come from a new `GET /api/session`; people.&lt;domain&gt; gets its equivalent on its own listener.
- **IDs are runtime data.** Next can't pre-render `/apps/<id>`. Routes use fixed paths with query parameters, such as `/apps/instance/?id=nextcloud&tab=backups`. The Hub serves the matching exported HTML file.
- **Old links keep working.** Old hash links (`#apps/<id>/<tab>`, `#settings/<sec>`, …) appear in notifications, emails, the CLI and the docs. They redirect client-side to the new paths through a table, and `webui_nav_test.go`'s check moves to that table. The Hub stops emitting hash links at cutover.
- **CSP.** Next's static export emits inline bootstrap scripts.
  - At build time, a post-build step computes the sha256 of every inline script per HTML file and writes a manifest.
  - The Hub sends `script-src 'self' 'sha256-…'` for that file, plus `object-src 'none'; base-uri 'none'; frame-ancestors 'none'`, and today's `connect-src` needs (same origin and the Keycloak fresh-auth origin).
  - Styles are compiled CSS files, with no inline `style` attributes from the framework. Tailwind output is a static file.
- **CSRF.** The existing `CrossOriginProtection` plus "every write is `Content-Type: application/json`" stays. The generated client always sets it. The one multipart route (`/api/directory/import/review`) keeps its exception.
- **Supply chain.**
  - `package-lock.json` is committed, the build runs `npm ci --ignore-scripts`, and Node is pinned by image digest.
  - Dependabot covers npm, and the dependency list is kept short (see "Stack").
  - The Hub's CLAUDE.md rule "vanilla JS, no build step, no npm" is replaced by this policy.
- **Build.**
  - The Hub's Dockerfile gains a Node stage that builds the export.
  - The Go stage embeds the output.
  - CI builds the UI before `go test`, because tests that need assets read the built output.
  - For Go-only work, `make ui` builds it once, and a missing build fails the Go tests with a clear message. There is no committed build output.
- **Listener separation.**
  - There are two Next apps: `ui/apps/hub` and `ui/apps/people`. They share `ui/packages/*` and have **separate export directories**.
  - The Hub listener embeds only the hub export, and the people listener only the people export plus the shared VPN, sign-in and impersonation-stop pages it serves today.
  - `TestPeopleListenerHasNoAppRoutes` is extended to the new file sets.
- **Tests that pin the UI.**
  - Core's e2e suites depend on ids and data attributes. The new UI keeps every selector those suites use (the list is in "Tests"), or updates the suites in the same release.
  - The logo files stay pinned by sha256 as today.

## Approaches considered

- **A. Rewrite everything, switch once (chosen by the user).**
  - For: the look is consistent from day one; there's one cutover and one migration of tests and links; there's no mixed UI.
  - Against: a long-lived branch that drifts from main, nothing ships until it's done, and the cutover is one large change.
- **B. Tab by tab, design system first.**
  - For: every step can ship and be rolled back.
  - Against: old and new tabs sit side by side for a while.
  - Not chosen.
- **C. Restyle the existing JS first, rewrite later.**
  - For: the fastest visible result.
  - Against: every page is touched twice.
  - Not chosen.

### How A's risks are handled (my calls)

- **One long-lived integration branch, `feat/ui-next`, in the Hub repo.**
  - Work lands on it as small, reviewed PRs, one per feature area.
  - main is merged into it at least daily, and CI runs on it, including the full Hub test suite against the old UI, which still exists on that branch until cutover.
- **Complete freeze of the old UI on main during the rewrite (user ruling, 2026-12-21).**
  - The old UI (`web/`, the Go html/template pages) is not changed on main, neither features nor ordinary bug fixes. UI bugs found meanwhile go into the parity checklist and are fixed in the new UI.
  - The only exception (my call, flagged) is a security fix that can't wait for cutover, in line with "never weaken access control".
  - API and server changes still land on main, and the branch picks them up through the generated client.
  - Pending UI follow-ups (the 2026-12-18 Hub UI requests and parked UI items) are built in the new UI only.
- **Screen sizes (user ruling, 2026-12-21): both apps fully mobile.**
  - Every screen of the Hub admin UI and people.&lt;domain&gt; is designed for phones as well as desktop: a collapsible sidebar as a drawer, dense tables that become stacked rows or cards below the `md` breakpoint, touch targets of at least 44 px, and no hover-only actions.
  - Each feature area's mockup checkpoint shows the phone and desktop layouts.
  - Playwright runs each suite at a phone viewport (390×844) and at a desktop one.
- **A parity checklist** lists every view, panel, action, confirmation and guard of the old UI, generated from the old UI's `data-*` hooks, routes and the 39 `webui_*` test files. Each item is ticked only when the new UI has it and a test pins it. Cutover is gated on 100%.
- **Cutover is one Hub release.**
  - It is preceded by a full run on the test server: all core e2e suites, plus a manual pass by the user in Chrome and Safari.
  - Rollback is the previous Hub image. The API doesn't change at cutover, so rolling back is safe.

## Stack (my calls)

- **Framework and language:** Next.js (App Router) with `output: 'export'`, React, and TypeScript in strict mode.
- **UI layer:**
  - Tailwind CSS v4;
  - shadcn/ui components, copied into `ui/packages/ui` (they are source, not a dependency);
  - Radix primitives underneath for accessibility;
  - lucide icons.
- **Data:**
  - TanStack Query for data fetching, polling and cache;
  - TanStack Table for dense tables (sort, filter, column visibility);
  - forms with react-hook-form and zod, with schemas generated where the OpenAPI spec defines them.
- **API client:** generated from the OpenAPI spec with `openapi-typescript` and `openapi-fetch`.
- **Tests:**
  - Vitest and Testing Library for components;
  - Playwright (the repo already pins 1.65.1) for the browser tests against a fixture Hub, extending today's `uismoke`;
  - axe-core checks in the Playwright suite.
- **Workspace:** npm workspaces holding `ui/apps/hub`, `ui/apps/people`, `ui/packages/ui` (components), `ui/packages/tokens` (the design system) and `ui/packages/api` (the generated client).

## Design system (direction B, "Ops console")

- **Themes:** dark by default, with a light theme too. The choice is stored per browser and follows `prefers-color-scheme` until the user sets one.
- **Type:**
  - Inter, or the system UI font: self-hosted, never from a CDN;
  - a monospace face for versions, ids, hashes, paths and commands.
- **Colour:**
  - neutral greys;
  - one teal accent for primary actions and the current navigation item;
  - semantic colours that are colour-blind safe and always paired with a text label: info/minor blue, warning amber, danger/major red, success green.
  - The final values come from the Raised-gate logo (concept 1, chosen 2026-11-12).
- **Density:**
  - compact tables by default, with row actions in a menu;
  - a 4 px spacing scale;
  - 13–14 px body text.
- **Layout:**
  - a left sidebar holding the 9 sections (Apps, Updates, Backups, Doctor, Usage, Live, Access, Settings, Audit) with count badges;
  - a page header with the title, a status line and the primary action;
  - content below the header;
  - drawers or sheets for details, and modal dialogs for confirmations.
- **Confirmations** are in-page dialogs, never `window.confirm()`, which automation tools auto-dismiss, as we saw in the esphome bug. Dangerous actions use the typed-confirmation pattern that exists today.
- **Tokens:**
  - The single source is `ui/packages/tokens`: CSS custom properties plus a Tailwind theme.
  - The same build also produces `portcullis-tokens.css` and a small `portcullis-base.css`, holding the components that server-rendered pages need: page frame, card, button, alert, form field and the site bar.
  - Those two files are copied, byte for byte with a sha256 check, into core's group-gate, the Keycloak theme and enroll.
- **people.&lt;domain&gt;** uses the same system. Family members use it, so its pages favour plain-language status lines over dense tables. The same components are used either way.

## Surfaces

| Surface | Owner | What changes |
|---|---|---|
| Hub admin UI (9 sections, Marketplace, instance pages, Settings and Access subtabs) | Hub `ui/apps/hub` | Full rewrite |
| people.&lt;domain&gt; (directory, people and group pages, invites, Sign-in page, VPN page, impersonation-stop) | Hub `ui/apps/people` | Full rewrite |
| `confirm.html` (both listeners) | Hub | Rewritten as a page in each app |
| group-gate pages | core (Python today, Rust after the switch) | Restyled with the shared CSS. They stay script-free, with the CSS sha256 kept in their CSP. Done in the Rust gate if the switch has happened by then, otherwise in both |
| Keycloak login theme and extension pages | core `keycloak/themes/portcullis`, portcullis-keycloak | Restyled: `portcullis.css` becomes tokens + base, the FTL markup follows the shared patterns, `keycloak.v2` stays the parent |
| enroll invite page | core `enroll/web/invite.html` | Restyled |
| Docs site | portcullis-docs (Zensical) | Unchanged: Zensical's standard theme (user ruling 2026-12-23) |

All of the restyles ship in the same release as the Hub cutover, so the whole product changes look at once.

## API

- **An OpenAPI 3.1 spec of the existing ~333 routes,** at `api/openapi.yaml` in the Hub repo. A Go test checks that every route registered on both muxes is in the spec, with the same method and path, and that the spec lists no route that doesn't exist.
- **Request and response schemas** come from the existing Go types. Generate them where a tool fits, and write the rest by hand once. The contract page (`integration-contracts.md`) stays the normative description, and the spec is checked against it as far as practical.
- **New: `GET /api/session`** on each listener. It returns the values templates inject today: domain, URLs, portal name, user, bootstrap-admin flag, impersonation state and fresh-auth config. It is read once per page load.
- **Cleanups during the rewrite,** limited to endpoints only the old UI uses. Merge or drop UI-only endpoints the new UI doesn't need. Each one is listed in its PR and in the contract page, and nothing used by the CLI, MCP tools or agents changes.

## Behaviours to carry over exactly (non-exhaustive; the parity checklist is the full list)

- **Fresh-auth:** the popup flow (`freshauth.js` / `freshauth-callback.js`), with the callback landing on `/?code&state` on each listener.
- **Impersonation:** the banner and the refusal of writes (`RefuseWhileImpersonated`). The UI disables writes and explains why.
- **Operation progress, Stop, and live polling:**
  - operation progress through the op endpoints;
  - Stop;
  - Live every 10 s;
  - drift every 15 s.
  - Polling pauses when the tab is hidden.
- **Downloads:**
  - the .p12 + password dialog (the Blob URL is revoked right away and the secret is dropped on close or pagehide);
  - the QR codes, using a maintained npm package instead of the vendored copy.
- **Secrets:** they never go in URLs, localStorage, logs or error toasts.

## Tests

- **Component tests** replace the 39 `webui_*` node tests. Each old test file maps to a new test file, and the mapping is in the parity checklist.
- **Playwright on a fixture Hub** covers every section and every confirmation flow, in both themes, with axe checks.
- **Core e2e** keeps these selectors, or they are updated in the same release:
  - `#site-nav`, `#impersonating`, `#pc-imp-banner`, `#pc-imp-stop`, `#settings-network`;
  - `#cf-typed`, `#cf-approve`;
  - `[data-msi-act=totp-add]`, `[data-msi-panel="mail"]`;
  - `[data-ma-app=…]`, `[data-ma-pw]`, `[data-mail-admin-view-open]`, `[data-state="approved"]`;
  - the Marketplace hooks (`#mkt-root [data-mkt-card]`, `[data-mkt-search]`, `#mkt-drawer`).
- **Go tests:** CSP header per file from the hash manifest; listener file-set separation; `/api/session`; the OpenAPI route check; the old-hash redirect table.

## Left to the builder

- Exact component breakdown, file layout inside the apps, and naming.
- Which Go-type-to-schema tool to use, if any.
- The exact colour values within direction B, derived from the logo (contrast-checked).
- The order of feature areas on the integration branch (suggested: shell + Updates first, then Apps/instance, Settings, Access, the rest, people last).
- Whether `confirm`, VPN and impersonation-stop live as pages in both apps or in a tiny third export.

## Calls settled after the builder check (mine; correct any)

- **The Rust gate and enroll.**
  - group-gate pages are restyled **only in the Rust gate, after the switch**. The Rust/Python comparison and shadow run are never re-baselined for a restyle, and the gate restyle is the last item before cutover.
  - enroll is restyled in whichever implementation is live when the gate restyle starts. If the Rust enroll port follows later, its comparison baseline is the restyled page.
- **What "one release" means.** No repo is tagged, and core pulls the Hub's `edge`. The cutover is **coordinated merges on the same day** in the fixed order docs (content notes only) → portcullis-keycloak (wait for its `edge` image) → Hub `feat/ui-next` → main (wait for `edge`) → core (selector and theme updates).
  - Before it, the last old-UI Hub image digest is recorded in the cutover PR.
  - Rollback: pin `HUB_IMAGE` to that digest and revert the Hub merge.
  - The API doesn't change at cutover, so core needs no rollback.
- **`style-src`:**
  - `style-src 'self' 'unsafe-inline'`, as on every page that has a CSP today;
  - `script-src` stays hash-only.
  - Reason: Radix and shadcn render `style` attributes. Inline style can't run script, and the strict part that matters is `script-src`.
- **Browsers:** Chrome, Safari and Firefox (Playwright on chromium, webkit and firefox), plus the user's manual pass in Chrome and Safari.
- **Design checkpoints:** before each feature area is built, the user sees a mockup of its main screens, so a visual rejection lands before the work rather than at cutover.

## Open for review (my calls; correct any of these)

1. The security-fix exception to the complete freeze.
2. Two Next apps with separate exports, for listener separation.
3. Query-parameter routes, plus a redirect table for old hash links.
4. Restyling the gate, Keycloak, enroll and docs in the same release as the cutover.
5. The stack list above (Tailwind v4, shadcn/ui, TanStack Query and Table, openapi-fetch, Vitest).
