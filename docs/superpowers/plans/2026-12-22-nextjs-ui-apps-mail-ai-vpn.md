# Next.js UI — Plan 3f: Mail, AI and VPN tabs — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build the last three instance tabs and close Plan 3's parity section at 511 / 511:
- **Mail:** the mail provider's status, wire and confirm-held, unwire, retry the void, and the read-only admin view. Also the Switch dialog, built as a component for Plan 7's Settings → Mail.
- **AI:** companions, their switch and mode, model providers, revoke, dismiss, and recent activity.
- **VPN:** use the provider for Portcullis access, the map, static assignments, and the DNS acknowledgement. Also the server-wide VPN settings card, built as a component for Plan 7's Settings → Network.

**Starts after Hub PR #98 (Plan 2) is merged, and after 3a–3d are merged.** It is independent of 3e, but its last task's 511 / 511 check runs only once 3e is merged too: whichever of 3e and 3f merges last asserts it. It is the sixth of six sub-plans, each its own Hub PR:

| Sub-plan | File |
|---|---|
| 3a | `2026-12-22-nextjs-ui-apps-list-marketplace.md` |
| 3b | `2026-12-22-nextjs-ui-apps-instance-shell.md` |
| 3c | `2026-12-22-nextjs-ui-apps-settings-expert.md` |
| 3d | `2026-12-22-nextjs-ui-apps-setup-delete-ops.md` |
| 3e | `2026-12-22-nextjs-ui-apps-data-tabs.md` |
| **3f** | `2026-12-22-nextjs-ui-apps-mail-ai-vpn.md` (this) |

**Architecture:**
- The tabs live in `ui/apps/hub/components/{mail,ai,vpn}/` and are registered in 3b's tab registry. Pure helpers live in `lib/{mail,ai,vpn}/`.
- `<MailSwitchDialog>` and `<VpnSettingsCard>` are exported for Plan 7 to mount. They are tested here, and that is what ticks their lines.
- The admin view's ticket hand-over is a pure module (`lib/mail/admin-view.ts`), with its timers and `window` injected, so it can be tested without a browser.

**Tech Stack:** Plan 1's stack. No new dependency.

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups:** `mail.html`, and `instance-tabs.html` (the AI, VPN and AI-unsupported frames).
- **The old UI:**
  - `web/mailprovider.js`;
  - `web/index.html`: AI 2800–3010, VPN 5530–5650;
  - their webui tests (`webui_mail_test.go`).
- **Contract:** §19.13 (the admin view) and §3.5 (mail providers).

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
  - `<Mono>` for instance and template ids, image refs, paths, env names, versions, archive names, uids and IPs.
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
- **3f's own constraints:**
  - **Provider text.** The mail provider's label, its warning, the refusals, and the AI companions' names and notes are rendered as text, never as HTML.
  - **The admin view ticket** is never put in a URL, a log, `sessionStorage` or React state that outlives the hand-over. The tab opens in the click (`window.open('about:blank', name)` with `opener = null`) before any `await`. The ticket goes only over a `MessageChannel` offered to the view's origin. The shape checks are kept:
    - url `^https://[a-z0-9.-]+/portcullis/open$`;
    - ticket `^v1\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$`;
    - a hello every 200 ms, for at most 55 s.

## Review Focus

1. **The browser blocks the admin view's tab.** Nothing is POSTed (no ticket is minted or audited), and an inline alert under the button says "Your browser blocked the admin view's new tab. Allow pop-ups for this page, then click again. (No ticket was asked for.)", not the old toast. Pinned in Task 2.
2. **The ticket POST fails, or its answer is malformed, after the tab opened.** The tab is closed, the error shows inline, the button is enabled again, and nothing of the answer is kept. The tab is closed before the hand-over ends → "the admin view's tab was closed". Pinned in Task 2.
3. **A VPN static assignment refused** (an IP outside the ranges, taken, or an unknown person). The refusal shows in the Assign row, and the typed IP, person and device are kept. Removing an IP encodes it (`encodeURIComponent`, for IPv6). Pinned in Task 5.
4. **AI activity rows with no person or client.** They show "(no valid token)" and "unknown" as words; a decision is never colour alone. Activity that can't be read shows its error inline while the rest of the tab works. Pinned in Task 4.
5. **A mail confirm-held or wire with a wrong id or a cancelled sign-in.** "Type the instance id <id> to confirm." shows inline and nothing is sent. A cancelled sign-in → "The sign-in was cancelled: nothing changed.", and the typed id is kept. Pinned in Task 3.
6. **Impersonation.** Retry, Make this the mail server / Confirm, Unwire…, Switch, the AI Save buttons, Revoke…, Dismiss…, VPN Save…, Assign…, Remove, I configured them, and the VPN settings Save are disabled with the reason. *Open … admin (read-only)* is disabled too, since it mints an audited ticket. Pinned in Task 6.

---

### Task 1: OpenAPI schemas for 3f's operations

**Files:**
- Modify: `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.

| Operation | Request → response (the Go type is the handler's) |
|---|---|
| `getInstancesByIdMailProvider` | → `MailProviderView` (`wired`, `held`, `void`, `refused_because`, `warning`, `label`, `admin_view`, `fresh_auth`, `block_hash`, `switch_phrase`, …) |
| `putInstancesByIdMailProvider` | `{wired, confirm?, block_hash?, drain?, code?, code_verifier?, nonce?}` → `{}` / 202 |
| `postMailProviderSwitch` | `{to, confirm, confirm_empty, code, code_verifier, nonce}` → 202 `AsyncOp` |
| `postMailProviderRetryVoid` | `{}` → 202 `AsyncOp` |
| `postMailAdminView` | `{}` → `{url, ticket}` |
| `getMailStatus` | → `MailStatus` |
| `getInstancesByIdAi` | → `InstanceAIView` |
| `putInstancesByIdAi` | `{companion?, enabled?, mode?, providers?}` → `InstanceAIView` |
| `postInstancesByIdAiRevoke` | `{companion, user?}` → `{}` |
| `postInstancesByIdAiDismiss` | `{companion, user}` → `{}` |
| `getAiActivity` | query `instance`, `n` (1–max) → `AIActivity` |
| `getAiProviders` | → `{providers: ModelProvider[]}` |
| `putInstancesByIdVpnProvider` | `{wired, refresh}` → `VPNProviderView` |
| `putInstancesByIdVpnStaticByIp` | `{user, name}` → `{}` |
| `deleteInstancesByIdVpnStaticByIp` | → `{}` |
| `postInstancesByIdVpnDnsAck` | → `{}` |
| `putVpnSettings` | `VPNSettings` → `VPNSettings` |

`getVpn` is already 3b's.

- [ ] **Step 1: Write the failing test** `TestOpenAPIMailAIVPNSchemas`. It runs `checkSchema` for each row.
- [ ] **Step 2:** Run `go test ./internal/httpapi/ -run OpenAPIMailAIVPN`. Expected: FAIL.
- [ ] **Step 3:** Write the schemas. Run `cd ui && npm run gen:api` and add the aliases.
- [ ] **Step 4:** Run the same test and `npm run typecheck`. Expected: PASS. The todo count drops by 17.
- [ ] **Step 5: Commit** `feat(api): OpenAPI schemas for the Mail, AI and VPN tabs`.

### Task 2: The admin view hand-over and its card

**Files:**
- Create: `ui/apps/hub/lib/mail/admin-view.ts` (test `ui/apps/hub/test/mail-admin-view.test.ts`).
- Create: `ui/apps/hub/components/mail/admin-view-card.tsx` and its test.

**Interfaces:**
- **`admin-view.ts`:**
  - `adminViewWarning(label?: string): string`: "<label>'s own admin screen is read-only here. Make changes in Portcullis (Settings → Mail); changes made elsewhere would bypass Portcullis's mail safeguards." The fallback label is "The mail server".
  - `validTicket(r: unknown): r is {url: string; ticket: string}`: the two regexes.
  - `openAdminView(deps: {open: typeof window.open; post: () => Promise<unknown>; now?: () => number; setInterval?; clearInterval?}): Promise<'blocked' | 'opened'>`.
    - `open` runs first and synchronously. A null result → `'blocked'`, with no `post`.
    - Then `post`, `validTicket`, `w.location.href = url`, and `handOver(w, origin, ticket)`.
    - Any error → `w.close()` if it isn't closed, then rethrow.
  - `handOver(w, origin, ticket, deps)`:
    - a hello every 200 ms carrying a fresh `MessageChannel` port, with `targetOrigin = origin`;
    - on `portcullis-mail-admin-ready`, the ticket goes once on that port, and every other port is closed;
    - it rejects with "the admin view's tab was closed" or "the admin view didn't open in time: open it again" (after 55 s).
- **`<AdminViewCard label>`** (`data-mail-admin-view`, with an amber edge):
  - the title "The mail server's own admin screen";
  - the warning in `data-mail-admin-view-warning`;
  - *Open <label>'s admin (read-only)* (`data-mail-admin-view-open`);
  - "Full administrators only.";
  - while opening, the button is busy and says "Opening the admin view…", with the drawn sentence "A new tab opens. Its one-time ticket is handed to it directly (valid 60 s), never put in a URL. The opening is audited.";
  - blocked or failed → an inline `role="alert"` (Review Focus 1, 2).

- [ ] **Step 1: Write the failing tests:**
  - `blocked: no post, inline alert` (Review Focus 1);
  - `opened: the window is opened before post is awaited`;
  - `malformed answer closes the tab` and `post error closes the tab` (Review Focus 2);
  - `hand-over: hello every 200 ms to the origin only; the ticket goes once on the ready port; other ports closed`;
  - `closed tab rejects`; `55 s timeout rejects`;
  - `the warning uses the label`;
  - vitest-axe passes on the card.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/test/mail-admin-view.test.ts apps/hub/components/mail/admin-view-card.test.tsx`. Expected: FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): mail admin view card and ticket hand-over`.

### Task 3: The Mail tab and the Switch dialog

**Files:**
- Create: `ui/apps/hub/components/mail/mail-tab.tsx`, `mail-switch-dialog.tsx`, each with a test.

**Interfaces:**
- **`<MailTab id>`** (`data-mail-tab`) reads `GET /api/instances/{id}/mail-provider`. A failed read → `data-mail-tab-error`, inline. It shows:
  - the provider warning (`data-mail-warning`), e.g. "Mailboxes live in this instance's volumes: back it up before an update.";
  - **Status:** Mail server (`data-mail-mode`, e.g. "wired · 3 domains" or "not this server's mail server") and Provider (`data-mail-provider-info`);
  - **the void** (`data-mail-void`): `data-mail-void-text` plus *Retry* (`data-mailp-act="retry-void"`). Retry POSTs retry-void and opens the sheet. On the instance page it also shows as the notice drawn under the tab bar;
  - **held** (`data-mail-held`): the reason (`data-mail-held-reason`) and `data-mail-hold-warning`;
  - **refusals** in a list (`data-mail-refused`), e.g. "Another mail server is wired: switch from Settings → Mail instead.";
  - **the wire form** (`data-mail-wire-form`), when the provider isn't wired or is held, and nothing refuses it:
    - "Type the instance id <id> to confirm", then `#mailp-confirm` (`data-mail-confirm`);
    - *Make this the mail server* or *Confirm the updated template* (`data-mailp-act="wire"`);
    - "A fresh sign-in with your security key follows.";
    - the click checks the exact id, then runs `freshAuth(v.fresh_auth, {ctx: {mail_provider: 'wire:<id>'}})` synchronously, then PUTs `{wired: true, confirm, block_hash, …proof}`. Then the toast "Wiring <id> as the mail server…" and a refetch;
  - `<AdminViewCard>` when it's wired and `admin_view` is set. On the phone, it comes first (the mockup's order);
  - **"Stop using it as the mail server"**, when it's wired:
    - *Drain first* (`data-mail-drain`, checked), with "Senders keep delivering until every domain is off.";
    - *Unwire…* (`data-mailp-act="unwire"`, red) → `confirm({title: 'Unwire <id> as the mail server?', body: [how, 'Every mail password is voided.'], confirmLabel: 'Unwire', danger: true})`. The "how" line is "Every mail domain drains first; the provider stops once they are all off." with drain, or "Mail stops now: senders may bounce." without. Then PUT `{wired: false, drain}` and the toast "Unwiring <id>…";
  - the status line `data-mailp-status`.
- **`<MailSwitchDialog from candidates onClose>`** (`data-mail-switch`), exported for Plan 7:
  - no other candidate → "There is no other mail server to switch to. …", with Close (`data-mail-switch-cancel`);
  - otherwise:
    - New mail server `#mailsw-to` (`data-mail-switch-to`). On change it reads the target's mail-provider view, for its `fresh_auth`, `warning` and `switch_phrase`;
    - "Type its instance id" `#mailsw-confirm` (`data-mail-switch-confirm`);
    - "Type <phrase>" (`data-mail-switch-phrase`), then `#mailsw-empty` (`data-mail-switch-empty`);
    - the status `data-mail-switch-status`;
    - Cancel (`data-mail-switch-cancel`, focused) and *Switch* (`data-mail-switch-go`, red). Switch runs `freshAuth(fa, {ctx: {mail_provider: 'switch:<to>'}})` synchronously, then POSTs, then the toast "Switching the mail server to <to>…".

- [ ] **Step 1: Write the failing tests:**
  - `wired: status, admin view card, drain and Unwire…`;
  - `void: Retry posts and opens the sheet`;
  - `held: reason, warning, Confirm the updated template`;
  - `refused: list, no wire form`;
  - `wire: exact id, then freshAuth in the click, then PUT with block_hash and proof`;
  - `wrong id or cancelled sign-in: inline, id kept, nothing sent` (Review Focus 5);
  - `unwire dialog words with and without drain`;
  - `tab read error`;
  - `switch: no candidates; phrase loads per target; freshAuth then POST`;
  - `phone: admin view card first`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/mail`. Expected: FAIL.
- [ ] **Step 3:** Implement. Register `mail`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): instance Mail tab and the Switch dialog`.

### Task 4: The AI tab

**Files:**
- Create: `ui/apps/hub/components/ai/ai-tab.tsx`, `companion-card.tsx`, `ai-providers-card.tsx`, `ai-activity.tsx`, each with a test.
- Create: `ui/apps/hub/lib/ai/model.ts` (test `ui/apps/hub/test/ai-model.test.ts`).

**Interfaces:**
- **`model.ts`:**
  - `companionFacts(c)`: MCP URL, Server, Identity, People, Credentials ("3 active, 1 being revoked"), Asks to confirm, Never allowed;
  - `activityRow(e)`: `{time, person: e.user || '(no valid token)', client: e.client || 'unknown', what, decision}`;
  - `restartWarning(inst)`: the drawn "The app is running: switching AI support on or off, or changing its mode, restarts it (its router labels change)." while it's enabled.
- **`<AITab inst>`** (`data-ai-tab="<id>"`) reads `GET /api/instances/{id}/ai`. When it is supported, it also reads `GET /api/ai/activity?instance=<id>&n=20`. When it is unsupported and has `provider_kinds`, it reads `GET /api/ai/providers` instead.
  - **Unsupported** (`data-ai-unsupported`): "Not available for this app: <why>", and the unvetted alternative "An alternative not vetted by Portcullis : … Portcullis doesn't run it or check what it does." with its link.
  - **AI off server-wide:** `data-ai-greyed` on the switches, and "AI support is off on this Portcullis: the switches are greyed out." with a *Settings → AI* link (`data-ai-goto-settings`, to `/settings/?section=ai`).
  - **The model providers card** (`data-ai-providers-sel`): a checkbox per provider (`data-ai-prov-sel`), with its kind and the "Requests leave your network for …" or "(your network)" line; then "Everyone who can open this AI page can use every provider selected for it."; then *Save…* (`data-ai-prov-sel-save`). While it's running, Save asks `confirm({title: 'Save the model providers?', body: 'The app is running: saving its model providers restarts it.', confirmLabel: 'Save'})` before PUTting `{providers}`.
  - **A companion card** (`data-ai-companion="<name>"`):
    - the name, the state word and the source badge ("official"), with its sentence;
    - the facts;
    - unmatched people (`data-ai-unmatched`): the drawn sentence, then per person `<Mono>` and *Dismiss…* (`data-ai-dismiss`, `data-user`) → `confirm({title: 'Dismiss <user>?', body: 'Only do this once their account was deactivated or deleted in the app: otherwise they keep their access to it.', confirmLabel: 'Dismiss', danger: true})` → POST dismiss;
    - own rules (`data-ai-own-rules`);
    - "AI support": the switch (`data-ai-sw`), the mode (`data-ai-mode`: "Read and write, with confirmations" or "Read only"), and *Save* (`data-ai-save`). While it's running, Save asks "The app is running: saving AI support for <name> restarts it.";
    - Revoke: a person picker (`data-ai-revoke-user`, built on Plan 2's picker with `data-pick-population`, `data-pick="person"`), then *Revoke AI credentials now…* (`data-ai-revoke`) → `confirm` with "Revoke <user>'s AI credentials for <name> now?" or "Revoke everyone's AI credentials for <name> now (revoke_all)?" (red), then the drawn sentence;
    - the result `data-ai-result`.
  - **Recent AI activity** (`data-ai-activity`): Time, Person, Client, What, Decision (the decision as a word badge). Then "The newest 20 requests from the gate's access log (never the arguments or results). All of them: the Audit tab, “via AI”.", with `data-ai-older` linking to `/audit/?via=ai&instance=<id>`. An incomplete log → `data-ai-incomplete`. An activity read error → inline (Review Focus 4).

- [ ] **Step 1: Write the failing tests:**
  - `companion facts and state`;
  - `switch and mode save asks while running, then PUT {companion, enabled, mode}`;
  - `providers save asks while running, then PUT {providers}`;
  - `revoke one person vs everyone: dialog words and body`;
  - `dismiss dialog words and POST`;
  - `unsupported with alternative and provider kinds`;
  - `AI off server-wide greys the switches and links to Settings → AI`;
  - `activity: (no valid token), unknown, decision words; error inline` (Review Focus 4);
  - `older and incomplete`;
  - `companion names render as text`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/ai apps/hub/test/ai-model.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Register `ai`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): instance AI tab`.

### Task 5: The VPN tab and the VPN settings card

**Files:**
- Create: `ui/apps/hub/components/vpn/vpn-tab.tsx`, `vpn-settings-card.tsx`, each with a test.
- Create: `ui/apps/hub/lib/vpn/model.ts` (test `ui/apps/hub/test/vpn-model.test.ts`).

**Interfaces:**
- **`model.ts`:**
  - `vpnOnlyThrough(reach, id): string[]`: the apps that accept only this provider (the old `vpnOnlyThrough`);
  - `leftOutRows(p)`: Device, plus "Left out because", e.g. "its owner guest1 isn't in the VPN users group" or "no person matches its NetBird user".
- **`<VpnTab inst>`** reads `getVpn` and takes this provider's entry (`data-vpn-provider="<id>"`):
  - the provider name;
  - *Use for Portcullis access* (`data-vpn-wire`), the refresh choice (`data-vpn-refresh`), and *Save…* (`data-vpn-act="wire"`, a `data-vpn-act` button):
    - switching on → `confirm({title: 'Use <id> for Portcullis access?', body: 'Its devices become a way into VPN-only apps (still behind sign-in and bound to their owners).'})`;
    - switching off → `confirm({title: 'Stop using <id> for Portcullis access?', body: dead.length ? 'These apps accept only <id> and become unreachable: <list>.' : undefined, danger: true})`;
    - then PUT `{wired, refresh}`;
  - the facts: Ranges, Devices ("14 (9 online)"), and Map ("fresh · refreshed 22 Dec 08:01");
  - the left-out table;
  - **Static assignments** (`data-vpn-static`): rows of Address `<Mono>` (`data-vpn-ip`), Person and Device, each with *Remove* (`data-vpn-act="unassign"`), which sends `DELETE …/vpn-static/<encodeURIComponent(ip)>`. *Assign…* opens a row of three inputs: `data-vpn-s-ip`, `data-vpn-s-user` (the person picker) and `data-vpn-s-name`. Its button (`data-vpn-act="assign"`) asks `confirm({title: 'Assign <ip>?', body: 'Traffic from <ip> counts as <user>'s device <name>.'})`, then PUTs. A refusal shows in the row and the values are kept (Review Focus 3);
  - **DNS** (`data-vpn-dns`): "Configure these records in the app by hand, then acknowledge.", the Name / Type / Value table, and *I configured them* (`data-vpn-act="dns-ack"`), which POSTs;
  - the result `data-vpn-result`.
- **`<VpnSettingsCard>`** (`data-vpn-settings`), exported for Plan 7's Settings → Network:
  - VPN users group `#vpn-users-group` (`data-vpn-users-group`);
  - Built-in devices per person `#vpn-dpp` (`data-vpn-dpp`);
  - Expiry `#vpn-expiry` (`data-vpn-expiry`: 30d, 90d, 1y, never);
  - *Save* (`data-vpn-settings-save`), which PUTs `/api/vpn/settings`. The result goes in `data-vpn-settings-result`, and a refusal is inline at its field.

- [ ] **Step 1: Write the failing tests:**
  - `vpn tab: facts, left out reasons, static rows, DNS`;
  - `wire on asks with the access sentence; wire off lists the apps that become unreachable`;
  - `assign asks, then PUT; refusal kept in the row` (Review Focus 3);
  - `remove encodes the IP`;
  - `dns ack posts`;
  - `vpn settings card saves and shows refusals at the field`;
  - `phone: the confirm and the tables stack`;
  - vitest-axe passes.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/hub/components/vpn apps/hub/test/vpn-model.test.ts`. Expected: FAIL.
- [ ] **Step 3:** Implement. Register `vpn`.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): instance VPN tab and the VPN settings card`.

### Task 6: Playwright suite for 3f, and Plan 3's closing parity check

**Files:**
- Create: `ui/e2e/mail-ai-vpn.spec.ts`, `ui/e2e/mail-ai-vpn-fixtures.ts`.
- Create the fixtures from the mockups: stalwart wired with a void, stalwart held, mailcow refused, nextcloud-family AI, gitea unsupported, and netbird.

**Interfaces:**
- `routeMailAIVPN(page, scenario: 'mail-wired' | 'mail-held' | 'mail-refused' | 'ai' | 'ai-unsupported' | 'ai-off' | 'vpn' | 'impersonating')`.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `admin view opens a new tab and hands the ticket over`: a stub start page at the fixture URL answers `portcullis-mail-admin-ready`; assert that the ticket arrived over the port and that no request URL contains it;
  - `blocked pop-up shows the inline alert and posts nothing` (the page's `window.open` stubbed to return null);
  - `unwire asks in a dialog with Cancel focused`;
  - `held confirm: typed id then the fresh-auth pop-up from the click`;
  - `AI dialogs replace confirm()`;
  - `VPN assign refusal inline`;
  - `old hashes #apps/stalwart/mail, #apps/nextcloud-family/ai, #apps/netbird/vpn land on their tabs`;
  - `impersonating` (Review Focus 6);
  - axe and no horizontal scroll at 390 px and 1440 px.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test mail-ai-vpn.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and helpers.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`.
  - Expected: PASS.
  - Once 3e is merged too, the Plan 3 summary reads 511 / 511, and `grep -c '^- \[ \] Apps, Marketplace' docs/superpowers/ui-parity.md` prints `0`.
  - If 3e isn't merged yet, the count is 511 minus 3e's lines, and 3e's Task 7 runs this check instead.
- [ ] **Step 6: Commit** `test(ui): Mail, AI and VPN Playwright suite`.

---

## Parity map (3f)

The key is `Apps, Marketplace, instance pages (Plan 3) | <item>`. Paths are under `ui/apps/hub/` unless they say otherwise.

| Old item(s) | Task | New test |
|---|---|---|
| hooks `data-mail-admin-view`, `data-mail-admin-view-warning`, `data-mail-admin-view-open` | 2 | `components/mail/admin-view-card.test.tsx::the warning uses the label` |
| hooks `data-mail-tab`, `data-mail-warning`, `data-mail-mode`, `data-mail-provider-info`, `data-mail-drain`, `data-mailp-act`, value `data-mailp-act="unwire"`, `data-mailp-status` | 3 | `components/mail/mail-tab.test.tsx::wired: status, admin view card, drain and Unwire…` |
| confirm `'Unwire ' + id + ' as the mail server? ' …` | 3 | `mail-tab.test.tsx::unwire dialog words with and without drain` |
| hooks `data-mail-void`, `data-mail-void-text`, value `data-mailp-act="retry-void"` | 3 | `mail-tab.test.tsx::void: Retry posts and opens the sheet` |
| hooks `data-mail-held`, `data-mail-held-reason`, `data-mail-hold-warning` | 3 | `mail-tab.test.tsx::held: reason, warning, Confirm the updated template` |
| hook `data-mail-refused` | 3 | `mail-tab.test.tsx::refused: list, no wire form` |
| hooks `data-mail-wire-form`, `data-mail-confirm`, id `#mailp-confirm`, value `data-mailp-act="wire"`, fresh-auth `fresh('wire:')` | 3 | `mail-tab.test.tsx::wire: exact id, then freshAuth in the click, then PUT with block_hash and proof` |
| hook `data-mail-tab-error` | 3 | `mail-tab.test.tsx::tab read error` |
| hooks `data-mail-switch`, `data-mail-switch-cancel`, `data-mail-switch-to`, id `#mailsw-to`, `data-mail-switch-confirm`, id `#mailsw-confirm`, `data-mail-switch-empty`, id `#mailsw-empty`, `data-mail-switch-phrase`, `data-mail-switch-status`, `data-mail-switch-go`, fresh-auth `fresh('switch:')` | 3 | `mail-switch-dialog.test.tsx::switch: no candidates; phrase loads per target; freshAuth then POST` |
| hooks `data-ai-tab`, `data-ai-companion`, `data-ai-own-rules` | 4 | `components/ai/companion-card.test.tsx::companion facts and state` |
| hooks `data-ai-sw`, `data-ai-mode`, `data-ai-save`, `data-ai-result`, confirm `'The app is running: saving AI support for ' …` | 4 | `companion-card.test.tsx::switch and mode save asks while running, then PUT {companion, enabled, mode}` |
| hooks `data-ai-providers-sel`, `data-ai-prov-sel`, `data-ai-prov-sel-save`, confirm `'The app is running: saving its model providers restarts it. Save?'` | 4 | `ai-providers-card.test.tsx::providers save asks while running, then PUT {providers}` |
| hooks `data-ai-revoke-user`, `data-ai-revoke`, confirm `user ? 'Revoke ' …` | 4 | `companion-card.test.tsx::revoke one person vs everyone: dialog words and body` |
| hooks `data-ai-unmatched`, `data-ai-dismiss`, confirm `'Dismiss ' + user + '? …'` | 4 | `companion-card.test.tsx::dismiss dialog words and POST` |
| hook `data-ai-unsupported` | 4 | `ai-tab.test.tsx::unsupported with alternative and provider kinds` |
| hooks `data-ai-greyed`, `data-ai-goto-settings` | 4 | `ai-tab.test.tsx::AI off server-wide greys the switches and links to Settings → AI` |
| hook `data-ai-activity` | 4 | `ai-activity.test.tsx::activity: (no valid token), unknown, decision words; error inline` |
| hooks `data-ai-older`, `data-ai-incomplete` | 4 | `ai-activity.test.tsx::older and incomplete` |
| hooks `data-vpn-provider`, `data-vpn-static`, `data-vpn-ip`, `data-vpn-dns`, `data-vpn-result` | 5 | `components/vpn/vpn-tab.test.tsx::vpn tab: facts, left out reasons, static rows, DNS` |
| hooks `data-vpn-wire`, `data-vpn-refresh`, `data-vpn-act`, value `data-vpn-act="wire"`, confirms `(dead.length ? 'These apps accept only ' …` and `'Use ' + id + ' for Portcullis access? …'` | 5 | `vpn-tab.test.tsx::wire on asks with the access sentence; wire off lists the apps that become unreachable` |
| hooks `data-vpn-s-ip`, `data-vpn-s-name`, `data-vpn-s-user`, value `data-vpn-act="assign"`, confirm `'Traffic from ' + ip …` | 5 | `vpn-tab.test.tsx::assign asks, then PUT; refusal kept in the row` |
| value `data-vpn-act="unassign"` | 5 | `vpn-tab.test.tsx::remove encodes the IP` |
| value `data-vpn-act="dns-ack"` | 5 | `vpn-tab.test.tsx::dns ack posts` |
| hooks `data-vpn-settings`, `data-vpn-users-group`, id `#vpn-users-group`, `data-vpn-dpp`, id `#vpn-dpp`, `data-vpn-expiry`, id `#vpn-expiry`, `data-vpn-settings-result`, `data-vpn-settings-save` | 5 | `vpn-settings-card.test.tsx::vpn settings card saves and shows refusals at the field` |

Shared keys ticked elsewhere:
- `data-pick-population`, `data-pick` and `data-pick="person"` are 3c's;
- `data-user` is 3c's;
- `fresh-auth PortcullisFreshAuth.start` is 3e's.

## Done when

- Tasks 1–6 are merged in one reviewed PR on main, and CI is green.
- `parity.mjs --check` passes.
- Once 3e is merged as well, Plan 3 is at 511 / 511 and no `- [ ] Apps, Marketplace` line is left.
