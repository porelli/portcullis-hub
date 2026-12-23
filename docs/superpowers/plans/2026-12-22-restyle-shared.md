# Plan 10.0: the shared server-page CSS (tokens, base, fonts, pins, copy check) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the Hub's token build produce the two shared files every server-rendered page uses: `portcullis-tokens.css` and a new `portcullis-base.css` with the classes the Plan 10 mockups draw. Alongside them it produces the fonts bundle (the Arrows-block subsets, their `@font-face` and their licences), a committed sha256 pin list, and the two scripts the owners copy to check and refresh their byte-for-byte copies.

**Repo:** portcullis-hub, one PR on main. **Merge gate:** `cd ui && npm test -w packages/tokens` green (shared sums, scripts, CSS structure, contrast, fonts); `ui/e2e/shared-css.spec.ts` green in {chromium, webkit, firefox} × {390×844, 1440×900} × {dark, light}; `make ui && make ui-check` green.

**Plan 10 is four sub-plans.** 10.0 is the base: 10a–10c each copy its output. 10.0 has to be reviewed first because the owners pin its sums. 10a–10c don't depend on each other, except that 10c's Task 1 carries the core plumbing (see 10a and 10b).

| Sub-plan | Repo(s) | File |
|---|---|---|
| **10.0** | Hub | `2026-12-22-restyle-shared.md` (this) |
| 10a | core (Rust gate) | `2026-12-22-restyle-gate.md` |
| 10b | portcullis-keycloak + core theme | `2026-12-22-restyle-keycloak.md` |
| 10c | core (enroll) | `2026-12-22-restyle-enroll.md` |

**Ships in the cutover release.** Every Plan 10 PR waits for cutover day and then merges in the spec's fixed order:
1. docs: 10a's docs note (content only; the docs site keeps Zensical's standard theme, user ruling 2026-12-23, so there is no 10d);
2. portcullis-keycloak: 10b's extension PR; then wait for its `edge` image;
3. Hub: **10.0**, then the Hub cutover PR;
4. core: 10c, then 10b's core PR, then 10a last.

10.0 is reviewed and approved early, so that 10a–10c can copy from its head. Its own merge waits for the Hub step. Each owner's PR records the 10.0 head commit it copied from. On cutover day, before step 1, each owner's pin file must be byte-identical to `ui/packages/tokens/shared.sha256` at 10.0's head (`diff`). A difference means re-copying before anything merges.

**Starts after Plan 2 (`feat/ui-updates`) is merged.** 10.0 reuses Plan 2's work and does not redo it:
- `fonts/subset.sh`, the rebuilt subsets with U+2190–21FF, `woff2.ts` and `fonts.test.ts`;
- the widened `unicode-range`;
- `warnText` / `dangerText`, `markBars` / `markArch`, and the `.pc-mark-arch` rule.

If Plan 2 hasn't merged when 10.0 starts, wait for it.

**Architecture:**
- **Sources.** `portcullis-base.css` stops being a template string in `build.mjs`. It becomes plain CSS partials in `ui/packages/tokens/base/`, which `build.mjs` concatenates in file-name order. The gate art lives in four SVG files in `ui/packages/tokens/art/`, which the build inlines as `data:` URIs where `art.css` names them.
- **Output.** `dist/shared/` holds:
  - `portcullis-tokens.css` and `portcullis-base.css`;
  - `fonts/portcullis-fonts.css` (the two `@font-face` rules, moved out of base), the two `.woff2` subsets and their two licence files;
  - `check-shared-css.sh` and `copy-shared-css.sh`;
  - `SHA256SUMS` over all of the above.
- **The pin.** `ui/packages/tokens/shared.sha256` is committed and must equal the built `SHA256SUMS` byte for byte. A token change can't land without a pin change, and the owners copy the pin.
- The Next apps keep importing only `portcullis-tokens.css` (`ui/packages/ui/src/styles.css`), so base changes reach no Next page.

**Tech Stack:** Node (the existing `build.mjs`), vitest, Playwright (Plan 1's e2e setup), bash for the two owner scripts. No new npm dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`: "Design system" (the shared files, copied byte for byte with a sha256 check), "Surfaces", and "Calls settled after the builder check" (one release, the fixed order). Also read:
- **Mockups** (approved 2026-12-22): `.superpowers/brainstorm/plan10-restyle/content/` (workspace root). Read `notes.md` in full ("The shared files", "Fonts", "CSP impact"), and `shared.html` for every class in dark, light and phone.
- **The CSS as drawn:** `.superpowers/brainstorm/plan10-restyle/gen/p10css.py`. Every rule that starts with `.pc-` is the source of `portcullis-base.css`, translated as follows:
  - `.phone X` becomes `@media (max-width: 640px) { X }`;
  - `.t-dark` / `.t-light` scoping becomes the tokens;
  - the mockup board's own rules are dropped: `.frame*`, `.focusdemo`, `.desk …` geometry (replaced by `--pc-u`, Task 2), `.dz-*` (the dropped docs theme), and the `.kc-*` notes;
  - the art's `__ARCH_DARK__`-style placeholders become the build's `data:` URIs.

## Global Constraints

These apply to the whole Plan 10 series and are repeated in every sub-plan.

- **The user's rulings, 2026-12-22, are binding:**
  1. **Gate replay tests:** HTML page bodies may be compared by what they show (text, ids, links, form attributes). Headers, redirects, cookies, the CSP header and every allow/deny decision stay byte-exact. The recorded vector file is never edited or re-recorded.
  2. **Keycloak:** PatternFly's CSS is dropped; the layout and macro templates are overridden; the stock messages are reworded (sentence case, "sign in"). Every form field, hidden input, id and action is kept.
  3. **Gate pages:** only the slim brand bar (the portal keeps its full site bar), the system font (no web font), and the lighter arch and bars on light pages.
  4. **The three header exceptions (a later ruling the same day, which refines 1).** The gate replay may allow exactly three header differences, and everything else stays byte-exact:
     - `Content-Length` equals the new body's length;
     - in the CSP header, only the old style hash is swapped for the new one;
     - recorded denials gain exactly the sign-in CSP, right after `Content-Type`.
  5. **Enroll's replay** may compare HTML pages the same way as the gate, with the same three header exceptions and the recorded file untouched.
- **Never weaken access control; fail closed.** No restyle changes a status, a redirect, a cookie, a route, or an allow/deny decision.
- **CSP may only get stricter.** A page that has a CSP keeps every directive as strict as today. A page without one may gain one.
- **Secrets** are never on argv, in logs, in the audit, in error texts, or in CI output. This includes screenshots, traces and HTML dumps of pages that show a secret or carry a token in their URL.
- **The mockups' words are the copy.** Where they draw nothing, today's words stay verbatim.
- **Server pages follow `prefers-color-scheme`.** They have no theme switch. The docs site is out of scope: it keeps Zensical's standard theme.
- **Gate pages are script-free:** no `<script>`, no `on*=` attribute, no `javascript:` URL, and no `style=` attribute (`style-src` is hash-only there).
- **Browser checks.** Where a surface has a browser harness, checks run at 390×844 and 1440×900, in dark and light (`color_scheme` emulation). They assert no horizontal scroll, touch targets of at least 44 px on phone, a visible `:focus-visible` ring, and no console or CSP errors.
- **The shared files are copied byte for byte.** Every owner checks its copies with the copied `check-shared-css.sh` against its copied pin file, in CI, and marks the copies `-text` in `.gitattributes` so no checkout rewrites their line endings.
- **No back-compat, shims or migrations until a release.** Old classes, old images and old sheets are deleted in the same change, not kept beside the new ones.
- **Repo rules:**
  - use Edit/Write, never inline `sed`/`perl` on repo files;
  - `rm` only with literal absolute paths, one per call;
  - never a bare `git stash`;
  - never edit the main checkouts `/Volumes/workspace/portcullis/{portcullis,portcullis-hub,portcullis-templates,portcullis-docs,portcullis-keycloak}`: work in worktrees.
- **Hub-specific:** after UI changes, `make ui && make ui-check`. Plan 1's supply-chain rules apply: no new npm dependency.

## Review Focus

1. **A token edit without a pin update.** Changing one colour in `tokens.ts` and running the tests fails with the file name (`portcullis-tokens.css`) and both hashes. The message never says only "mismatch". Pinned in Task 4.
2. **A copy with CRLF line endings or a BOM** (an editor or a Windows checkout). `check-shared-css.sh` fails and names the copy. A copy that is missing, or a pinned name that no copy row lists, fails too. Pinned in Task 5.
3. **A 390 px phone with a 40-character username and a long domain** (`very-long-subdomain.example-organisation.org`). The site bar wraps as drawn and the brand truncates with an ellipsis. The page never scrolls sideways, and Sign out stays reachable. Pinned in Task 6.
4. **Forced colours (Windows high contrast).** Buttons, inputs, the current site tab, alerts and the banner keep a visible border or outline, because their tinted backgrounds disappear. Pinned in Tasks 2 and 6.
5. **Reduced motion.** Under `prefers-reduced-motion: reduce`, base has no transition and no animation (the Keycloak gate animation is 10b's own sheet). Pinned in Task 2.

---

### Task 1: Tokens: the `*-text` colours and the art colours

**Files:**
- Modify: `ui/packages/tokens/tokens.ts`, `ui/packages/tokens/build.mjs` (`generateProperties`, `generateTokensCSS`, `generateThemeCSS`), `ui/packages/tokens/theme.css` (regenerated).
- Test: `ui/packages/tokens/contrast.test.ts`, `ui/packages/tokens/generated-css.test.ts`.

**Interfaces:**
- Consumes: Plan 2's `warnText`, `dangerText`, `markBars` and `markArch`, and its `--pc-warn-text`, `--pc-danger-text`, `--pc-mark-bars` and `--pc-mark-arch` properties.
- Produces:
  - `tokens.colors.{dark,light}.infoText` and `successText`, emitted as `--pc-info-text` and `--pc-success-text`, plus `--color-info-text` and `--color-success-text` in `theme.css`. The values are the mockup's:

    | Token | Dark | Light |
    |---|---|---|
    | `infoText` | `#93c5fd` | `#1e40af` |
    | `successText` | `#34d399` | `#047857` |

    `warnText` and `dangerText` keep Plan 2's values.
  - `tokens.art = { dark: { arch: '#e8edf5', archOpacity: 0.9, bars: '#e3ac52', barsOpacity: 0.6 }, light: { arch: '#1c2738', archOpacity: 0.6, bars: '#c48a2c', barsOpacity: 0.7 } }`. The art is a set of `data:` URIs, which can't read custom properties, so these values are baked into the SVGs (Task 2). No `--pc-arch` / `--pc-brass` property is added: the mark uses Plan 2's `--pc-mark-*`.

- [ ] **Step 1: Write the failing tests.**
  - `contrast.test.ts`, `the *-text colours read on bg and surface`: for each theme and each of `infoText`, `successText`, `warnText`, `dangerText`, `contrastRatio(x, bg) >= 4.5` and `contrastRatio(x, surface) >= 4.5`.
  - `generated-css.test.ts`:
    - `info and success text tokens`: `--pc-info-text: #93c5fd` in the `:root` block and `--pc-info-text: #1e40af` in the light block, with the same pattern for success.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/tokens`. Expected: FAIL on the new cases.
- [ ] **Step 3: Implement** the two tokens in `tokens.ts` and `build.mjs`.
- [ ] **Step 4:** Run `cd ui && npm test -w packages/tokens`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tokens): info/success text colours, gate art colours`.

### Task 2: `portcullis-base.css` from partials, with the art as `data:` URIs

**Files:**
- Create `ui/packages/tokens/base/`, one partial per group. The class lists are notes.md's table, and the rules are `p10css.py`'s:

  | File | Holds |
  |---|---|
  | `00-page.css` | `pc-page`, `pc-main` (+ `--wide`), `pc-foot`, links, `pc-sub`, `pc-mono`, `pc-code` |
  | `10-sitebar.css` | `pc-top`, `pc-brand`, `pc-nav`, `pc-who` |
  | `20-banner.css` | `pc-imp`, `.sp` |
  | `30-card.css` | `pc-card`, `pc-title`, `pc-h2`, `pc-brandline`, `pc-who-line`, plus `.pc-mark-bars { fill: var(--pc-mark-bars) }` beside Plan 2's `.pc-mark-arch` |
  | `40-actions.css` | `pc-btn` (+ `--primary`, `--danger`, `--ghost`, `--sm`, `--block`), `pc-actions`, and `pc-inline-form` (`display: contents; margin: 0`), which replaces the mockups' `style="display:contents"` on button forms: gate pages allow no `style=` attribute |
  | `50-alerts.css` | `pc-alert` (+ `--info`, `--success`, `--warn`, `--danger`) |
  | `60-forms.css` | `pc-field`, `pc-label`, `pc-input` (+ `--mono`), `pc-pw`, `pc-hint`, `pc-ferr`, `pc-req`, `pc-check`, `pc-choices`, `pc-choice` |
  | `70-lists.css` | `pc-options` / `pc-option`, `pc-list`, `pc-links`, `pc-kv`, `pc-steps` (+ `--row`) |
  | `80-portal.css` | `pc-head`, `pc-tiles` / `pc-tile`, `pc-panels`, `pc-empty` |
  | `90-art.css` | `pc-arch`, `pc-gate` (+ `.up`), `pc-art-on` |
  | `95-a11y.css` | the `forced-colors` and `prefers-reduced-motion` rules |

- Create the art: `ui/packages/tokens/art/arch-dark.svg`, `arch-light.svg`, `gate-dark.svg`, `gate-light.svg`. Each holds exactly the matching `ARCH` / `GATE` string of `p10css.py` (no title, no comments). The colours and opacities are Task 1's `tokens.art`, and a test checks they agree.
- Modify: `ui/packages/tokens/build.mjs`. `generateBaseCSS()` reads the partials in name order, replaces `url(art:arch-dark)` (and the other three) with `url("data:image/svg+xml;base64,…")` of the file, and prepends the header comment. Its two `@font-face` rules move to Task 3.
- Test: `ui/packages/tokens/generated-css.test.ts`.

**Interfaces:**
- Produces: `dist/shared/portcullis-base.css` with exactly these class groups. Markup patterns (what every owner writes, from notes.md "Markup patterns"):
  - **gate:** `body.pc-page` > [`#pc-imp-banner.pc-imp`] > `header.pc-top` > `main.pc-main` > `section.pc-card` > `h1.pc-title`, the words, then `.pc-actions`.
  - **Keycloak:** `body#keycloak-bg.pc-page[data-page-id]` > `.pc-arch` + `.pc-gate` > [banner] > `main.pc-main#kc-container` > `.pc-brandline#kc-header` > `section.pc-card#kc-content` > `h1.pc-title#kc-page-title`.
- **The art's geometry** is today's theme sheet's unit (`keycloak/themes/portcullis/login/resources/css/portcullis.css` on core main):
  - `:root{--pc-u:min(calc(100vh / 35),calc(100vw / 33))}`;
  - `.pc-arch` and `.pc-gate` are `position: fixed; bottom: 0`, sized and placed in `--pc-u` exactly as `#keycloak-bg::after` / `::before` are today;
  - the gate rests down (`background-position-y: calc(-4 * var(--pc-u))`), and `.pc-gate.up` sits at `-38`;
  - the dark images by default, the light ones under `@media (prefers-color-scheme: light) { :root:not([data-theme]) … }` and `[data-theme=light]`;
  - no animation (10b adds it in Keycloak's own sheet).

- [ ] **Step 1: Write the failing tests** (`generated-css.test.ts`, against the `--out` build):
  - `every shared class exists`: each class in the table above appears as a selector.
  - `phone rules are one media query`: every `@media` in base is `(max-width: 640px)`, `(prefers-color-scheme: light)`, `(forced-colors: active)` or `(prefers-reduced-motion: reduce)`.
  - `no font-face, import or layer`: base contains no `@font-face`, `@import` or `@layer`, and no `!important`.
  - `only data: SVG URLs`: every `url(` in base starts with `url("data:image/svg+xml;base64,`, and there are exactly four of them, which decode to the four `art/*.svg` files.
  - `art colours are the tokens`: each decoded SVG's `fill` and `opacity` equal `tokens.art`.
  - `touch targets on phone`: inside the 640 px block, `.pc-btn`, `.pc-nav a`, `.pc-input`, `.pc-option` and `.pc-choice` have `min-height: var(--pc-touch)` (directly, or through a shared selector list).
  - `focus ring`: `:focus-visible` rules use `outline: 2px solid var(--pc-focus)`.
  - `reduced motion`: inside `(prefers-reduced-motion: reduce)` there is `transition: none` for `.pc-btn`, `.pc-nav a` and `.pc-option`.
  - `forced colours`: inside `(forced-colors: active)`, `.pc-btn`, `.pc-input`, `.pc-alert`, `.pc-imp` and `.pc-nav a[aria-current=page]` get `border: 1px solid CanvasText` (or `outline` for the tab).
  - `size budget`: base is at most 20 480 bytes, and at most 4 608 bytes gzipped (`zlib.gzipSync`, level 9). Every gate answer inlines it.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/tokens/generated-css.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the partials and the art, then the concatenation in `build.mjs`. Keep the existing two touch-target tests passing (`.pc-btn`, `.pc-field input`). `.pc-sitebar` goes (no owner uses it).
- [ ] **Step 4:** Run `cd ui && npm test -w packages/tokens`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tokens): portcullis-base.css for the server pages, from partials, art as data: URIs`.

### Task 3: The fonts bundle (`fonts/portcullis-fonts.css`, the subsets, the licences)

**Files:**
- Modify: `ui/packages/tokens/build.mjs`. It writes `dist/shared/fonts/portcullis-fonts.css`, holding the two `@font-face` rules base had: Plan 2's `unicode-range` with `U+2190-21FF`, and URLs relative to that file (`url(inter-latin-wght-normal.woff2)`). It also copies `fonts/LICENSE-Inter.txt` and `fonts/LICENSE-JetBrainsMono.txt` into `dist/shared/fonts/`.
- Modify: `ui/scripts/check-dist.mjs` (require `shared/fonts/portcullis-fonts.css` and both licences), `ui/packages/tokens/fonts.test.ts` (Plan 2's).
- Test: `ui/packages/tokens/fonts.test.ts`.

**Interfaces:**
- Produces: `dist/shared/fonts/{portcullis-fonts.css, inter-latin-wght-normal.woff2, jetbrains-mono-latin-wght-normal.woff2, LICENSE-Inter.txt, LICENSE-JetBrainsMono.txt}`. Keycloak, enroll and the docs copy the whole `fonts/` folder. The gate copies none of it (ruling 3).

- [ ] **Step 0: Check the Plan 2 inputs.** Run `cd ui && npx vitest run packages/tokens/fonts.test.ts`. Expected: PASS (`maps every arrow the UI uses` included). If the file is missing, Plan 2 hasn't merged: stop and report.
- [ ] **Step 1: Write the failing tests** (`fonts.test.ts`, against the `--out` build):
  - `the bundle declares both families`: `fonts/portcullis-fonts.css` has two `@font-face` rules, `Inter Variable` (`font-weight: 100 900`) and `JetBrains Mono Variable` (`100 800`).
  - `URLs relative to the bundle`: their `src` URLs are exactly `url(inter-latin-wght-normal.woff2)` and `url(jetbrains-mono-latin-wght-normal.woff2)`.
  - `unicode-range covers the arrows`: both ranges contain `U+2190-21FF`.
  - `licences travel with the fonts`: both licence files are in the bundle, byte-equal to `fonts/LICENSE-*.txt`.
  - `subset.sh names its source`: the header of `fonts/subset.sh` names both upstream zips and `U+2190-21FF`.
- [ ] **Step 2:** Run the file. Expected: FAIL.
- [ ] **Step 3: Implement.** Before moving the `@font-face` rules out of base, run `git grep -n "portcullis-base" ui/apps ui/packages/ui`. If any Next code imports base for its fonts, import `fonts/portcullis-fonts.css` there instead.
- [ ] **Step 4:** Run `cd ui && npm test -w packages/tokens && make ui-check`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tokens): fonts bundle (Arrows-block subsets, @font-face, licences) for the owners`.

### Task 4: The pin list `shared.sha256`

**Files:**
- Create: `ui/packages/tokens/shared.sha256`, `ui/packages/tokens/shared-sums.test.ts`.
- Modify: `ui/packages/tokens/build.mjs`. `SHA256SUMS` covers every file under `dist/shared/` except itself, sorted by path, in `sha256sum` format (`<hex>  <path>\n`). It also gains a `--pin` flag that writes the same text to `shared.sha256`. `ui/packages/tokens/package.json` gets `"pin": "node build.mjs --pin"`.

**Interfaces:**
- Produces:
  - `ui/packages/tokens/shared.sha256`, the pin the owners copy verbatim. Its paths are `portcullis-tokens.css`, `portcullis-base.css`, `check-shared-css.sh`, `copy-shared-css.sh` and `fonts/…` (the two scripts are Task 5's).
  - `npm run pin -w packages/tokens`, the only way to rewrite it.

- [ ] **Step 1: Write the failing tests** (`shared-sums.test.ts`):
  - `the built sums are the pinned sums`: build into a temp dir (`--out`); `SHA256SUMS` equals `shared.sha256` byte for byte. On a mismatch, the message lists each differing path with both hashes.
  - `the sums cover every shared file`: the set of paths in `SHA256SUMS` equals the set of files under the temp dir minus `SHA256SUMS`.
  - `a token change moves the pin`: build with a temp copy of `tokens.ts` whose dark `accent` is changed (via `TOKENS_FILE`, a test-only env var `build.mjs` reads); `portcullis-tokens.css`'s sum differs from the pinned one, and the message names that file.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/tokens/shared-sums.test.ts`. Expected: FAIL (no pin file).
- [ ] **Step 3: Implement**, then run `npm run pin -w packages/tokens` once to write the first pin.
- [ ] **Step 4:** Run `cd ui && npm test -w packages/tokens`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tokens): commit the shared files' sha256 pin; the build must match it`.

### Task 5: The owners' scripts: `check-shared-css.sh` and `copy-shared-css.sh`

**Files:**
- Create: `ui/packages/tokens/scripts/check-shared-css.sh`, `ui/packages/tokens/scripts/copy-shared-css.sh`, `ui/packages/tokens/shared-scripts.test.ts`.
- Modify: `ui/packages/tokens/build.mjs` (copies both scripts into `dist/shared/`; they are in the sums), `shared.sha256` (re-pinned).

**Interfaces:**
- Produces: the scripts are shaped like portcullis-docs' `scripts/check-branding.sh` (bash, `set -euo pipefail`, `sha256sum` or `shasum -a 256`, no network). Each owner copies them to `scripts/` and keeps two files beside them:
  - `scripts/shared-css.sha256`, a verbatim copy of `shared.sha256`;
  - `scripts/shared-css.copies`, one row per copy, `<shared path> <repo path>`, with `#` comments and blank lines allowed. Every owner lists `check-shared-css.sh scripts/check-shared-css.sh` and `copy-shared-css.sh scripts/copy-shared-css.sh`.
- `check-shared-css.sh` (run from the repo root, no arguments) fails with one line per problem and exit 1:
  - `check-shared-css: <repo path> is missing`;
  - `check-shared-css: <repo path> sha256 <got>, want <pinned> (<shared path>)`;
  - `check-shared-css: <shared path> is not in scripts/shared-css.sha256`;
  - a row that isn't two fields.

  It prints `check-shared-css: ok (<n> copies)` on success.
- `copy-shared-css.sh <dist-shared-dir>`:
  1. verifies the dir's `SHA256SUMS` against its files, and refuses on any mismatch;
  2. copies each `shared-css.copies` row's file to its repo path;
  3. writes `scripts/shared-css.sha256` = that `SHA256SUMS`;
  4. runs `check-shared-css.sh`.

  It never deletes a file.
- Neither script prints file contents.

- [ ] **Step 1: Write the failing tests** (`shared-scripts.test.ts`). Each test builds a temp "owner repo" with a copies table and copies, then runs the built scripts with `execFileSync('bash', …)`:
  - `all copies match → ok`;
  - `one byte changed → names the copy and both hashes`;
  - `CRLF line endings → fails`;
  - `a BOM → fails`;
  - `a copy missing → fails`;
  - `a row naming an unpinned file → fails`;
  - `the check checks itself`: an edited `scripts/check-shared-css.sh` copy fails;
  - `copy refuses a tampered dist`: one dist byte changed → exit 1, no file written;
  - `copy writes the pin and passes the check`.
- [ ] **Step 2:** Run `cd ui && npx vitest run packages/tokens/shared-scripts.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** both scripts and `build.mjs`'s copy step. Then run `npm run pin -w packages/tokens`.
- [ ] **Step 4:** Run `cd ui && npm test -w packages/tokens`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(tokens): the owners' check-shared-css.sh and copy-shared-css.sh, pinned with the files`.

### Task 6: A browser check of every shared class (`shared-css.spec.ts`)

**Files:**
- Create: `ui/packages/tokens/preview/shared.html`, a static page of every class, ported from `shared.html`'s frames: the site bar (admin, person, impersonated), the banner, buttons, alerts, fields with errors, card, options, lists, steps, tiles, the art. It loads `../../../dist/shared/portcullis-tokens.css` and `portcullis-base.css` with `<link>`s, and has no script. Add a "long" variant section with a 40-character username and the domain `very-long-subdomain.example-organisation.org`.
- Create: `ui/e2e/shared-css.spec.ts`.
- Modify: the Playwright config only if the spec needs a `file://` base (`page.goto(pathToFileURL(…))`).

**Interfaces:**
- Consumes: Plan 1's `expectNoA11yViolations` and `expectNoHorizontalScroll`.

- [ ] **Step 1: Write the failing tests** (`shared-css.spec.ts`), run per project ({chromium, webkit, firefox} × {390×844, 1440×900}) and per `colorScheme` (dark, light):
  - `the preview has no a11y violations and no sideways scroll`, the long variant included;
  - `touch targets`: at 390, every `.pc-btn`, `.pc-nav a`, `.pc-input`, `.pc-option` and `.pc-choice` has a bounding box at least 44 px tall;
  - `the brand truncates`: at 390, `.pc-brand` of the long variant has `scrollWidth > clientWidth` and `text-overflow: ellipsis`, and `#pn-sign-out` is inside the viewport;
  - `focus ring`: after a Tab to the first `.pc-btn`, its computed `outline-style` is `solid` and `outline-width` is `2px`;
  - `light art`: under `colorScheme: 'light'`, `.pc-arch`'s computed `background-image` is the `arch-light` data URI;
  - `forced colours` (chromium only, `forcedColors: 'active'`): `.pc-alert` and `.pc-btn--primary` have a non-zero `border-top-width`;
  - one full-page screenshot per project and scheme, as a test artifact (no baseline comparison).
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test shared-css.spec.ts`. Expected: FAIL until the preview page exists.
- [ ] **Step 3:** Write the preview page.
- [ ] **Step 4:** Run `make ui && make ui-check && cd ui/e2e && npx playwright test shared-css.spec.ts`. Expected: PASS in all 6 projects × 2 schemes.
- [ ] **Step 5: Commit** `test(tokens): every shared class in three engines, two viewports and both schemes`.

---

## Done when

- Tasks 1–6 are in one reviewed Hub PR, and CI is green.
- `shared.sha256` at the PR head is the pin that 10a–10c copied (each records the commit).
- On cutover day, the PR merges in the Hub step, after docs and portcullis-keycloak, and before the Hub cutover PR.

## Not in this plan

- Any owner's copy or markup (10a–10c).
- The docs site's theme (dropped, user ruling 2026-12-23: it keeps Zensical's standard theme).
- A sentence-case pass on "Access Denied" (parked in the mockup notes).
- Tightening Keycloak's `style-src` (parked: keycloak.v2's inline scripts on the WebAuthn pages).
