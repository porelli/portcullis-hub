# Next.js UI — Plan 9e: your Sign-in page and your mail passwords — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build people.<domain>'s `/signin/`, the caller's own Sign-in page. It has:
- the page header, with its status line and the jump links (Methods, Apps, Mail passwords, VPN devices, SSH, History);
- the seven method rows (`#signin-root`) with the self actions:
  - the password: set, change and remove;
  - passkeys: *+ Add* on the account page, and rename;
  - authenticator apps: add, replace and remove through Keycloak's actions in the fresh-sign-in window, rename, the most allowed, and "ask your admin";
  - browser certificates: create with a number of days, the shown-once download dialog with its password, and revoke;
  - the YubiKey certificate: renew from a request;
- "Apps and what they need";
- the mail card: the settings for a mail app, the addresses, the passwords, the limit of 5, *New* with a fresh sign-in, the shown-once password with the Apple profile, and *Revoke*;
- the VPN card, Plan 6's SSH card (`#myssh-root`), and the sign-in history.

While an administrator is signed in as the caller, the page offers no change and starts no fresh sign-in (`data-msi-readonly`).

On the Go side, 9b's mail password `state` enum gains the date of a provider change (`voided_on`), so the page never matches the reason's text. `GET /api/me/mail` also gives its limit, and every route this page reads or writes gets its OpenAPI schema. Tick this sub-plan's 67 lines.

**Starts after 9.0 and 9b are merged.** 9b builds the sign-in method rows, the certificate list, the CSR sheet with its PEM panel, "Apps and what they need", the sign-in history list, the VPN card and the people jump links, in `ui/apps/people/components/signin/`. This page mounts them in `mode="self"`. 9b also builds `ui/apps/people/lib/mail-passwords.ts`, which Task 1 extends. 9a, 9c, 9d, 9f and 9g aren't needed.

| Sub-plan | File |
|---|---|
| 9.0 | `2026-12-22-nextjs-ui-people-shell.md` |
| 9b | `2026-12-22-nextjs-ui-people-person.md` |
| **9e** | `2026-12-22-nextjs-ui-people-signin.md` (this) |

It consumes:
- **Plan 1:** `api`, `unwrap`, `ApiError`, `useSession`, `useCanWrite`, `READ_ONLY_REASON`, `Button write`, `Sheet`, `Dialog`, `Input`, `Mono`, `toast`, `EmptyState`, `FreshAuthError`, `expectNoA11yViolations`, `expectNoHorizontalScroll`. The people layout already loads `/freshauth-callback.js` first in `<head>`.
- **Plan 2:** `confirm` (`onApprove` run inside the click, `cancelLabel`, `confirmLabel`, `danger`, `body: ReactNode`), `parity-ticks.json`, the e2e `routeX(page, scenario)` pattern.
- **Plan 4:** `useHubTime` (`dateTime`, and the day format "3 Dec 2026").
- **Plan 6:** `<MySSHCard>` (`ui/apps/people/components/ssh/`), already mounted by `ui/apps/people/app/signin/page.tsx`. This plan keeps that mount, inside `#myssh-root`.
- **Plan 7.0:** `ApiError.kind` / `code` from `X-Portcullis-Error-Kind`.
- **9.0:** `usePeopleFresh(fa)`, `FreshAuthError('impersonating')`, `ShownOnceSecret`, `useRoles`, `PeopleShell`, `routePeople` / `people-fixtures.ts`, the copy rule.
- **9b** (the names below are as 9b's plan defines them):
  - `<MethodRows view mode="self" | "person" actions={(m: MethodRow) => ReactNode} below={(m) => ReactNode} readOnlyBy?: string>` (`components/signin/method-rows.tsx`). It renders `data-msi-method`, `data-msi-panel`, the tag words, "off on this server", the passkey list (`data-msi-key`, `data-cred`, `data-method`), the authenticator list (`data-msi-auth`) and the certificate list (`data-msi-cert`, `data-serial`, `data-kind`). `actions` / `below` let the self page add its own buttons per row.
  - `<CertList view kind mode onRevoke?>`, where Revoke uses 9b's dialog ("Revoke your browser certificate <serial>?" in self mode).
  - `<CSRSheet mode="renew" user onIssue>` with `<PEMPanel res who>` (`data-msi-cmds`, `data-msi-csr`, `#msi-csr`, `data-msi-pem`, `pem-download`).
  - `<AppsNeed apps>`.
  - `<SignInHistory url>`: the history list with Refresh, Show older and the unknown-sources note (`data-msi-hist`, `hist-reload`, `hist-more`).
  - `<VPNCard source={{list: '/vpn/api/devices'}}>` (`data-msi-vpn`) with no `remove`, so it is read-only here. This page adds the native link "Add or manage your VPN devices →" to `/vpn/` under it.
  - `<JumpLinks items current?>` (`components/jump-links.tsx`).
  - `lib/mail-passwords.ts`: `passwordStateWords(p: MailPasswordView): {word: string; tone: 'ok' | 'warn' | 'danger' | 'off'}`, `isActive`, `mailMeta`; the `state` enum (`active | unconfirmed | reset_by_restore | provider_changed`) on `MailPasswordView`.
  - (`lib/signin/labels.ts::labelProblem` is this plan's, Task 2: 9b leaves it to 9e.)

**Architecture:**
- **Go:**
  - `MailPasswordView` (with 9b's `state`) gains `voided_on`. `status` and `voided_reason` stay as they are, because the frozen old UI reads `status === 'voided'`.
  - `MyMailView` gains `max_passwords`.
  - The schemas of `GET /api/me/signin`, its history and every `/api/me/signin/*` and `/api/me/mail*` route replace their `x-portcullis-schema: todo`.
- **UI:**
  - pure models in `ui/apps/people/lib/signin/self.ts` and `ui/apps/people/lib/mail.ts`;
  - components in `ui/apps/people/components/signin/self/` (the self actions and their sheets) and `ui/apps/people/components/mail/` (the mail card);
  - one shown-once dialog for both secrets of this page, `components/signin/self/once-dialog.tsx`;
  - the page is `ui/apps/people/app/signin/page.tsx` → `<MySignInPage>`.
  - Reads: `GET /api/me/signin` (key `['me-signin']`, once with `?refresh=1` after a window), `GET /api/me/mail` (`['me-mail']`), `GET /vpn/api/devices` (9b's card), `GET /api/me/ssh` (Plan 6's card), and the history (9b's list). The impersonation state comes from `useSession().impersonation`, not from a second read.

**Tech Stack:** Plan 1's stack, unchanged. No new npm or Go dependency. Downloads are `Blob` URLs, revoked right after each click and on close. Icons are lucide (`KeyRound`, `Lock`, `Mail`, `Wifi`, `Terminal`, `History`, `Copy`, `Download`, `Pencil`, `Ban`, `Trash2`, `RefreshCw`, `Eye`).

**Spec:** `docs/superpowers/specs/2026-12-21-nextjs-ui-design.md`. Also read:
- **Mockups** (approved as drawn on 2026-12-22): `.superpowers/brainstorm/plan9-people/content/notes.md` (choices 4, 5, 11; ambiguity 11; API ask 3) and `signin.html` (workspace root). The generator `../gen/signin.py` names the parts: `mail_card`, `vpn_card`, `ssh_card`, `page_`, `pw_sheet`, `rename_sheet`, `bc_sheet`, `dl_dlg`, `esc_dlg`, `yk_sheet`, `mail_sheet`, `mail_shown`. `../gen/msi.py` holds the rows in self mode (`methods('self', …)`, the `askadmin`, `max` and `full` variants), `apps_need` and `history`. Their words are the copy.
- **The old UI:** `web/mysignin.js` in self mode:
  - 100–224: `labelProblem`, `mayAddCode`, `accountURL`, `certFreshProblem`, `offers`;
  - 271–360: `methodRow` and `methodsHtml`;
  - 479–553: `openDownload`;
  - 555–722: the mail functions;
  - 891–1200: `load`, `fresh`, `kcAction`, the forms and their `…Go`;
  - 1337–1376: `onClick`.

  Also `web/mysignin.html`, and the tests `internal/httpapi/webui_mysignin_test.go`, `webui_totp_test.go` 26–212 and `webui_mail_test.go` 36–90.
- **Go:**
  - `internal/httpapi/mysignin.go` (the routes at 40–48) and `mail_people.go` (21–23);
  - `internal/hub/mysignin.go` (`MySignIn`, `MethodRow`, `MaxAuthenticators`);
  - `internal/hub/mail_creds.go` (`MailPasswordView`, `MyMailView`, `MailPasswords`, and the limit at 317);
  - `internal/hub/mail_admin.go` 988–1020 (`unconfirmed`);
  - the tests `internal/hub/mail_creds_test.go`, `internal/httpapi/mail_people_test.go`, `mysignin_test.go`.
- **Contract:** §5.1 "Sign-in page" and "Mail passwords", §8 (fresh sign-in, `kc_action`), §19.9 (mail passwords).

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
  - **Shared keys.** A parity key that has lines in more than one sub-plan (the table under 9.0's Parity map) is pinned by each sub-plan's own test. It is ticked by whichever of them merges last, which lists every site's test.
- **Playwright.** Each e2e test runs in {chromium, webkit, firefox} × {phone 390×844, desktop 1440×900} × {dark, light}. Each one asserts `expectNoA11yViolations`, `expectNoHorizontalScroll`, and no console or CSP errors.

These apply to 9e:
- **Read-only, as drawn.** While `session.impersonation` is set, the methods card first shows `data-msi-readonly` ("Changes are off while **<admin>** is signed in as you."). The self actions aren't drawn: Change, Remove, *+ Add*, Rename, Replace, Remove, Create, Renew, *+ New mail password* and Revoke. The mail card says "Read-only while you are signed in as someone else." This is the mockup's and the old page's rule (`offers` with `readOnly`). Reads, Refresh and *Show older* still work.
- **The window opens from the click.** Each lock-icon action calls `usePeopleFresh(view.fresh_auth)` synchronously inside its click, after only synchronous checks of the form (length, match, days, label, `certFreshProblem`): Save password, Create and download, + Add authenticator app, Replace…, the Remove dialog's approve, and Create (mail). A check that fails shows inline and opens nothing.
- **One refetch after a window.** After any fresh-sign-in window ends (proof or action), the next read of `GET /api/me/signin` adds `?refresh=1`, once (the Hub re-reads the inventory at most once per 10 s).
- **Self offers stay client-side hints.** The mockups and notes ask no `can` flags for one's own page. The page derives its offers from the view as the old `offers()` did (`selfOffers`, Task 2), and the Hub enforces each route.

## Review Focus

1. **Escape on a shown-once dialog.** Esc on "Your new browser certificate" or "Your new mail password" never closes it silently. It opens "The password won't be shown again: close?" with *Keep it open* focused. *Keep it open* leaves the dialog, the password and the download link as they were. *Close* drops the password text, zeroes the bytes, revokes the Blob URL and removes the node. A click outside does nothing. Pinned in Task 5.
2. **A secret that survives.** After *I've saved both* / *Done*, a reload of the view, `pagehide` or a route change, nothing holds the password, the `.p12` or the `.mobileconfig`. That covers the DOM, `localStorage` / `sessionStorage`, the TanStack cache (`queryClient.getQueryCache().getAll()` holds no mutation data containing it) and any live `blob:` URL (the `URL.revokeObjectURL` spy saw every created URL). Pinned in Tasks 5 and 6.
3. **The window opens from the click, and not while impersonating.** For Save password, Create and download, + Add authenticator app, Replace…, Remove (approve) and Create (mail), a `window.open` spy records a call before `fireEvent.click` returns. With `session.impersonation` set, none of those buttons is drawn, and calling the handlers directly rejects with `FreshAuthError('impersonating')` and no `window.open`. Pinned in Tasks 4, 5 and 6.
4. **A mail password state the page doesn't know.** `state: "something_new"`, a missing `state`, or `status: "active"` with `state: "reset_by_restore"` shows no Revoke. It shows the word "unknown" (tone off) and never counts towards the limit as active. The *+ New* lock at `max_passwords` counts only `state === 'active'`. A 404 hides the card, and any other failure shows "Mail passwords aren't available: <message>". Pinned in Tasks 1 and 6.
5. **Hostile and odd labels.** A passkey named `<img src=x onerror=alert(1)>`, an authenticator `a\u202eb`, a mail label `“iPhone”</b>`, and a certificate filename `../../etc/passwd.p12` all render as text. The rename sheets refuse the bidi and control characters with the Hub's rule. The download uses `safeFilename` (the old rule: `[A-Za-z0-9._-]`, else `certificate.p12`). An `account_url` of `javascript:alert(1)` gives no *+ Add* link. Pinned in Tasks 2, 3 and 5.

---

### Task 1: The provider-change date, the limit, and the self routes' schemas (Go)

**Files:**
- Modify (first, as this sub-plan's docs PR): contract §19.9 (`MailPasswordView.voided_on`; `MyMailView.max_passwords`) and §5.1 "Sign-in page" (the schemas), in the docs repo and the Hub copy.
- Modify: `internal/hub/mail_creds.go` (`MailPasswordView`, `MyMailView`, `MailPasswords`, `MyMail`), `internal/hub/mail_admin.go` (the `unconfirmed` rewrite sets `State` too), `api/openapi.yaml`, `internal/httpapi/openapi_test.go`, `ui/packages/api/src/{schema.d.ts,client.ts}`.
- Modify: `ui/apps/people/lib/mail-passwords.ts` (9b's) and its test `ui/apps/people/test/mail-passwords.test.ts`.
- Test: `internal/hub/mail_creds_test.go`, `internal/httpapi/mail_people_test.go`.

**Interfaces:**
- Produces:

```go
// 9b ships MailPasswordView.State (active | unconfirmed | reset_by_restore | provider_changed).
// MailPasswordView gains:
//   VoidedOn string `json:"voided_on,omitempty"` // YYYY-MM-DD (UTC), set only with State == provider_changed
// Status ("active" | "voided" | "unconfirmed") and VoidedReason stay byte for byte (the old UI reads them).
// MyMailView gains: MaxPasswords int `json:"max_passwords"` // mailprovider.MaxActivePasswords
```

- **OpenAPI.** Extend 9b's `MailPasswordView` schema with `voided_on`, and add `MyMailView`, `CreatedMailPasswordAnswer` (`id`, `password`, `mobileconfig_b64`), `MySignIn` (reusing 9b's `MethodRow`, `CertRow`, `AppNeed` and `LimitsView`), `BrowserCertAnswer` (`p12`, `password`, `filename`, `certificate`) and `RenewedCertAnswer`. They cover these operations, each with its request body and error responses: `getMeMail`, `postMeMailPasswords`, `deleteMeMailPasswordsById`, `getMeSignin` (`refresh` query), `getMeSigninHistory` (`limit`, `before`), `postMeSigninBrowserCertificates`, `deleteMeSigninCertificatesBySerial`, `postMeSigninYubikeyCertificateRenew`, `putMeSigninPassword`, `deleteMeSigninPassword`, `putMeSigninPasskeysByCredentialIdLabel` and `putMeSigninAuthenticatorsByCredentialIdLabel`. The secret fields carry `format: password`, `writeOnly` on requests and a "shown once" description.
- **The client.** `client.ts` exports `MyMailView`, `MySignIn` and `BrowserCertAnswer`. 9b's `passwordStateWords` keeps its table, except that the self page's `provider_changed` row uses `voided_on` when it is set (9b's falls back to `voided_reason` as text):

  | state | word | tone |
  |---|---|---|
  | `active` | — (no tag; Revoke is offered) | ok |
  | `unconfirmed` | "unconfirmed" | warn |
  | `reset_by_restore` | "reset by a restore" | danger |
  | `provider_changed` | "the mail server changed on <voided_on>: create a new mail password" | danger |
  | anything else, or missing | "unknown" | off |

- [ ] **Step 1: Write the failing tests.**
  - `TestMailPasswordVoidedOn` (`mail_creds_test.go`): a provider change on 2026-12-03 → `state: provider_changed` (9b's), `voided_on: "2026-12-03"`, `voided_reason` unchanged; every other state has no `voided_on`.
  - `TestMyMailMaxPasswords` (`mail_people_test.go`): `GET /api/me/mail` → `max_passwords: 5`; the sixth create still answers 409 "at most 5 mail passwords: revoke one first".
  - `TestOpenAPIMySignInAndMail`: `checkSchema` for every operation listed above. None is `todo`.
  - `mail-passwords.test.ts`, `words from state; unknown fails closed` (Review Focus 4: the table above; `{status: 'active', state: 'reset_by_restore'}` → "reset by a restore"; `{state: 'x'}` → "unknown", and `isActive` is false).
- [ ] **Step 2:** Run `go test ./internal/hub/ -run MailPasswordVoidedOn ./internal/httpapi/ -run 'MyMailMaxPasswords|OpenAPIMySignInAndMail'` and `cd ui && npx vitest run apps/people/test/mail-passwords.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Set `VoidedOn` in 9b's `switch` that sets `State`. `webui_mail_test.go` stays green unchanged. Run `cd ui && npm run gen:api`.
- [ ] **Step 4:** Run `go vet ./... && go test -race ./... && gofmt -l .` and `cd ui && npm run typecheck && npx vitest run apps/people/test/mail-passwords.test.ts`. Expected: PASS. `TestOpenAPISchemaTodoCount` logs 12 fewer `todo` operations.
- [ ] **Step 5: Commit** `feat(api): mail password voided_on and limit; schemas for the Sign-in page's routes`.

### Task 2: The self model (pure)

**Files:**
- Create: `ui/apps/people/lib/signin/self.ts`, `ui/apps/people/lib/mail.ts`; tests `ui/apps/people/test/signin-self.test.ts`, `ui/apps/people/test/mail.test.ts`.

**Interfaces:**
- **`self.ts`:**

```ts
type SelfOffers = { password: boolean; addPasskey: boolean; rename: boolean; authenticators: boolean;
  createBrowser: boolean; revokeOwnBrowser: boolean; renew: boolean; managed: boolean };
/** The old offers() in self mode: every field false while readOnlyBy is set; a server-managed account (admin, portcullis-hub, portcullis-*) gets only addPasskey, rename and managed. */
function selfOffers(view: MySignIn, readOnlyBy: string): SelfOffers;
function accountURL(view: MySignIn): string;           // https only (http on an http page), else ''
function mayAddCode(view: MySignIn): boolean;          // add_stronger, or a set method of at least 1.5 (TENTHS)
function certFreshProblem(view: MySignIn): string;     // '' or cert_fresh_refusal (default "creating a certificate needs a passkey or YubiKey sign-in")
function passwordProblem(a: string, b: string): string; // "The password must be 12 to 128 characters." | "The two passwords differ." | ''
function daysProblem(raw: string, max: number): string; // ^\d+$ and 1..max, else "Pick 1 to <max> days."
function browserCertLimit(view: MySignIn): { active: number; max: number; full: boolean };
function safeFilename(s: string): string;              // the old rule
// lib/signin/labels.ts (this plan's; 9b leaves it here): the old labelProblem(raw, kind), '' when the label is fine.
function labelProblem(raw: string, kind: 'passkey' | 'authenticator' | 'mail'): string;
type AuthDone = 'add' | 'replace' | 'remove';
/** The words after an authenticator action: AUTH_DONE plus the second-app advice after the first add. */
function authActionWords(what: AuthDone, status: string, before: number, after: number): { text: string; ok: boolean };
```

- **`mail.ts`:** `mailSettingsText(v: MyMailView): string` ("IMAP <server>:<imaps> SSL/TLS · SMTP <server>:<submissions> SSL/TLS · username <username>"), `activeCount(v)` (`state === 'active'` only), `mailFull(v)` (`activeCount >= max_passwords`), and `EXPIRY = [['none','never'],['90d','after 90 days'],['1y','after 1 year']] as const`.

- [ ] **Step 1: Write the failing tests.**
  - `signin-self.test.ts`, `offers: read-only, server-managed, methods off` (`TestMySignInReadOnlyWhileImpersonated`'s model half: `readOnlyBy: 'alice'` → all false; user `portcullis-x` → no password, authenticators, createBrowser or renew).
  - `signin-self.test.ts`, `account URL https only; certificates checked before the window` (`TestMySignInFixRound1`: `http://…` on an https page → `''`, and `javascript:` → `''`; with `cert_fresh: ['passkey_synced']` and no set passkey → the refusal text).
  - `signin-self.test.ts`, `add code: add_stronger or a strong enough set method` (`TestWebUIMySignInTOTPActions`' cap case).
  - `signin-self.test.ts`, `password, days and filename rules` (11 characters, 129 characters and a mismatch each give their words; `"07"` with max 30 → ''; `"3.5"` → "Pick 1 to 30 days."; `../../x.p12` → `certificate.p12`).
  - `signin-self.test.ts`, `authenticator words` (`TestMySignInTOTPFlows`: add with 0 → 1 gives "Authenticator app added. Add a second one (another phone, or a password manager) so you can still sign in if you lose this one."; `cancelled` → "Nothing changed."; `error` → "That didn't work: nothing changed." with `ok: false`).
  - `mail.test.ts`, `settings text, active count and the limit` (4 active and 1 `reset_by_restore` with max 5 → not full; 5 active → full).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/test/signin-self.test.ts apps/people/test/mail.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `TENTHS` and the method ids come from 9b's `lib/signin/methods.ts`. If 9b names it otherwise, use 9b's.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(ui): the Sign-in page's self model and mail helpers`.

### Task 3: The page: header, jump links, methods card, apps, VPN, SSH, history, read-only

**Files:**
- Create: `ui/apps/people/components/signin/self/my-signin-page.tsx`, `self-actions.tsx` (the per-row action slot), each with a test. Create `ui/apps/people/test/signin-page.test.tsx`.
- Modify: `ui/apps/people/app/signin/page.tsx` (it renders `<MySignInPage />`; Plan 6's `<MySSHCard />` moves inside it), `ui/parity-ticks.json`.
- Create: `internal/httpapi/nextui_signin_test.go`.

**Interfaces:**
- **`<MySignInPage>`:**
  - The header: `<h1>Sign-in</h1>` and the status "Your methods, what your apps need, your mail passwords and devices, and your sign-ins". Then `<JumpLinks>` over Methods (`#msi-methods`), Apps (`#msi-apps`), Mail passwords (`#msi-mail-h`), VPN devices (`#msi-vpn-h`), SSH (`#myssh-root`) and History (`#msi-hist-h`).
  - `<div id="signin-root">` holds the card "Your sign-in methods" / "What you can sign in with. Changes that matter ask you to sign in again first (the lock)." It contains 9b's `<MethodRows view mode="self" actions={m => <SelfActions m …/>} readOnlyBy={session.impersonation?.admin}>`, then `<div class="msi-status" data-msi-status role="status">` (this page's success and info words; refusals go inline in their sheet).
  - The managed note "This account's certificates and password are managed from the server." when `offers.managed`.
  - Then the cards "Apps and what they need" (9b's `<AppsNeed>`), the mail card (Task 6), and the VPN and SSH pair: two columns from `md`, stacked below. The pair is 9b's `<VPNCard source="self">` and `<section id="myssh-root"><MySSHCard/></section>`. Last comes "Sign-in history" (9b's `<SignInHistory url="/api/me/signin/history">`).
  - A failed view read shows "Couldn't load the sign-in methods: <message>" with *Try again* (`role="alert"`). The other cards still load.
  - After a window ends, the next view read has `?refresh=1`, once (`useSelfView().markRefresh()`).
- **`<SelfActions m view offers onOpen>`** per row (the mockup's `methods('self')`):
  - password: *Change…* (lock) and *Remove…* when set, or *Set…* (lock) when not, if `offers.password`;
  - passkey kinds: *+ Add* → `accountURL(view)` in a new tab (`rel="noopener noreferrer"`, `title="opens your account page in a new tab"`), if `offers.addPasskey` and the URL is safe; each key's *Rename* (`data-msi-act="pk-rename"`, `data-cred`, `data-method`) when `offers.rename`;
  - totp: *+ Add authenticator app* (lock, `data-msi-act="totp-add"`) while below `max_authenticators` and `mayAddCode`; else `data-msi-askadmin` "Ask your admin for a setup link: adding a code first needs a passkey or YubiKey."; at the most, "<n> set up: the most allowed". Each app has *Rename*, *Replace…* (lock) and *Remove…* (lock);
  - browser_cert: *Create…* (lock, `data-msi-act="bc-create"`); at the limit it is disabled, with the locked line "You have the most allowed (<max>): revoke one first.";
  - yubikey_cert: *Renew…* (`data-msi-act="yk-renew"`) when there is a current certificate and `offers.renew`.

  Every action is a `<Button write>`. While read-only, none is drawn (the 9e constraint), and `MethodRows` shows the `data-msi-readonly` note.
- **`TestNextUISignInCallbackFirst`** (Go, NextUI with the built export): `GET /signin?code=c&state=s` on the people listener serves `signin/index.html`, or a same-origin redirect to `/signin/?code=c&state=s` with `Cache-Control: no-store`. The page's first `<script>` in `<head>` is `/freshauth-callback.js`, and `Referrer-Policy: no-referrer` is set. `GET /signin/` on the Hub listener → 404.

- [ ] **Step 1: Write the failing tests.**
  - `my-signin-page.test.tsx`, `rows in the view's order, off methods without actions, the self actions` (`TestMySignInPageRendersMockupRows`: the seven `data-msi-method` values in the view's order; `passkey_device` off reads "off on this server" with no button; Change, Remove, *+ Add*, Rename, *+ Add authenticator app*, Create and Renew; the apps' words "you can sign in", "none of your methods meets it", "not known yet").
  - `my-signin-page.test.tsx`, `read-only while signed in as you` (`TestMySignInReadOnlyWhileImpersonated`: `impersonation: {admin: 'alice', …}` → `[data-msi-readonly]` reads "Changes are off while alice is signed in as you."; no `data-msi-act` button and no *+ Add* link; Refresh and *Show older* still work; without impersonation all actions are back).
  - `my-signin-page.test.tsx`, `mount roots and the SSH card` (`#signin-root` holds the methods card, and `#myssh-root` holds Plan 6's card).
  - `my-signin-page.test.tsx`, `hostile labels and an unsafe account URL` (Review Focus 5).
  - `my-signin-page.test.tsx`, `a failed read: Try again; refresh=1 once after a window`.
  - `nextui_signin_test.go::TestNextUISignInCallbackFirst` (`TestMySignInLoadsCallbackFirst`'s successor).
  - Every component passes vitest-axe.
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/signin/self apps/people/test/signin-page.test.tsx` and `go test ./internal/httpapi/ -run NextUISignInCallbackFirst`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same commands (after `make ui` for the Go test). Expected: PASS.
- [ ] **Step 5: Tick** the page, root, read-only and callback lines. See the Parity map.
- [ ] **Step 6: Commit** `feat(ui): your Sign-in page with its method rows, apps, devices, SSH and history`.

### Task 4: Password, passkey rename, authenticator apps

**Files:**
- Create in `ui/apps/people/components/signin/self/`: `password-sheet.tsx`, `rename-sheet.tsx`, `authenticators.ts` (the window actions), each with a test.
- Modify: `self-actions.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **`<PasswordSheet open onClose view>`** ("Change your password" / "Your LLDAP password: Portcullis and the apps that check it"):
  - "New password" (`#msi-pw1`, `data-msi-pw1`, `autocomplete="new-password"`, hint "12 to 128 characters."), and "Again" (`#msi-pw2`, `data-msi-pw2`);
  - the fresh line "You sign in again in a small window to confirm it's you. Changing it signs you out everywhere.";
  - *Cancel* (`data-msi-act="panel-close"`) and *Save password* (lock, `data-msi-act="pw-go"`).

  Save runs `passwordProblem` (shown inline under "Again"), then `usePeopleFresh(view.fresh_auth)()` in the click. With the proof it sends `PUT /api/me/signin/password {password, code, code_verifier, nonce}`. Both inputs are cleared and the local copy dropped on success, failure, close and `pagehide`. Success shows the toast "Your password is saved. You are signed out of your other sessions." and closes. A refusal stays in the sheet.
- **Remove password:** `confirm({title: 'Remove your password?', body: 'You then sign in with your other methods only. This signs you out everywhere.', confirmLabel: 'Remove password', danger: true})` → `DELETE /api/me/signin/password`. Success: "Your password is removed." (status line).
- **`<RenameSheet open kind: 'passkey' | 'authenticator' cred label onClose>`** ("Rename your passkey" or "Rename your authenticator app" / "Only you see this name"):
  - "Name" (`#msi-pklabel` / `data-msi-pklabel`, or `#msi-authlabel` / `data-msi-authlabel`, `maxlength="64"`, prefilled, hint "1–64 characters on one line.");
  - *Cancel* and *Save* (`data-msi-act="pk-rename-go"` / `"totp-rename-go"`).

  `labelProblem` is checked first. Save sends `PUT /api/me/signin/passkeys/{id}/label {label}` or `…/authenticators/{id}/label`, then reloads, and the status line reads "Renamed to “<label>”."
- **`authenticators.ts`:** `useAuthenticatorAction()` → `(what: AuthDone, action: string) => void`. Call it from the click itself. It runs `usePeopleFresh(view.fresh_auth)({kcAction: action})`:
  - add → `CONFIGURE_TOTP`; replace → `CONFIGURE_TOTP:<id>`; remove → `delete_credential:<id>`.
  - Then it marks `?refresh=1`, reloads, and shows `authActionWords` (a toast when `ok`, else the status line as a warn note).
  - While the window is open, the totp row shows the wait line "Sign in again in the sign-in window: your password (or key), then set up the app by scanning its QR code…".
  - "Allow pop-ups for this page: the fresh sign-in opens in a small window." comes from `FreshAuthError('blocked')`, inline.
- **Remove an authenticator app:** `confirm({title: 'Remove the authenticator app “<label>”?', body: <the impact line "It is your last one: you could no longer open <remove_impact joined>." when remove_impact is non-empty, and the fresh line "A fresh sign-in follows.">, confirmLabel: 'Remove' (lock), danger: true, onApprove: () => action('remove', 'delete_credential:' + id)})`. `onApprove` runs inside the click, so the window opens from it.

- [ ] **Step 1: Write the failing tests.**
  - `password-sheet.test.tsx`, `rules inline, then the window from the click, then PUT with the proof` (Review Focus 3: a `window.open` spy is called before `fireEvent.click` returns; "The two passwords differ." opens nothing; the PUT body has `password` and the three proof fields; afterwards both inputs are empty).
  - `password-sheet.test.tsx`, `remove asks, Cancel focused` (the Remove-password confirm line).
  - `rename-sheet.test.tsx`, `passkey rename: rule, PUT, reload` (`TestMySignInRename`: a 65-character name → "A passkey name is 1–64 characters on one line."; `a\u202eb` is refused; Save sends `PUT …/passkeys/c0/label {label:"Blue key"}` and reloads the view).
  - `rename-sheet.test.tsx`, `authenticator rename` ("An authenticator name is 1–64 characters on one line.").
  - `authenticators.test.ts`, `add, replace and remove open Keycloak's action from the click` (`TestWebUIMySignInTOTPActions`, `TestMySignInTOTPFlows`: the three `kcAction` values; the window from the click; one read with `?refresh=1`; the words; Remove's dialog shows the impact for the last app; Cancel opens nothing).
  - `authenticators.test.ts`, `the cap and the limit hide + Add` (`max_authenticators: 3` with 3 → "3 set up: the most allowed"; `add_stronger: false` and only a password → `data-msi-askadmin`).
  - `authenticators.test.ts`, `impersonating: rejected, no window` (Review Focus 3).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/signin/self`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the password, rename and authenticator lines, and pin this plan's sites of the shared keys `PortcullisFreshAuth.start` (mysignin.js:953) and confirm `q` (mysignin.js:981). Tick each key only if this PR merges last among its owners (9.0's shared-key table).
- [ ] **Step 6: Commit** `feat(ui): password, passkey and authenticator actions on your Sign-in page`.

### Task 5: Browser certificates, the shown-once dialog, and the YubiKey renewal

**Files:**
- Create in `ui/apps/people/components/signin/self/`: `browser-cert-sheet.tsx`, `once-dialog.tsx`, each with a test.
- Modify: `self-actions.tsx`, `ui/parity-ticks.json`.

**Interfaces:**
- **`<BrowserCertSheet open onClose view>`** ("Create a browser certificate" / "A file you install in this browser or computer"):
  - "Valid for" (`#msi-days`, `data-msi-days`, a number from 1 to `limits.effective.browser_cert_days`, which is also the default), with the hint "1 to <max> days (the server's limit)." and "days";
  - the fresh line "You sign in again in a small window with a passkey or your YubiKey to confirm it's you. Then you download the file and see its password once.";
  - *Cancel* and *Create and download* (lock, `data-msi-act="bc-go"`).

  When `certFreshProblem(view)` isn't empty, the sheet shows it as a `bad` note on opening ("Creating a certificate needs a passkey or YubiKey sign-in: you don't have one set up yet. Add a passkey first."), and *Create and download* is disabled. In the click, `daysProblem` runs, then `usePeopleFresh(view.fresh_auth)()`. The proof posts `POST /api/me/signin/browser-certificates {days, code, code_verifier, nonce}` (`gcTime: 0`). The answer goes straight into `<OnceDialog>` and the local variable is dropped. Then the view reloads with `?refresh=1`.
- **`<OnceDialog kind: 'browser_cert' | 'mail' answer onClosed>`** is one dialog for both secrets:
  - **browser_cert:** the title "Your new browser certificate". *Download <filename>* (`data-msi-dl`) is a `blob:` link from the `.p12` bytes (`application/x-pkcs12`). "Its password" shows `<code data-msi-pw>` with *Copy* (`data-msi-dlg="copy"`). Then the note "**This password is shown only now.** Your browser or computer asks for it when you open the file to install the certificate. The file can't be downloaded again later: if you lose it, revoke this certificate and create a new one. It works until <day>.", the status `data-msi-dlg-status` (`role="status"`), and *I've saved both* (`data-msi-dlg="done"`).
  - **mail** (Task 6): the title "Your new mail password". "Password" shows `<code data-msi-mailsecret>` with *Copy*. Then the note "**This password is shown only now.** Type it into your mail app with these settings: <mailSettingsText>.", and *Download for iPhone, iPad or Mac* (`data-msi-dl`, `mail.mobileconfig`, `application/x-apple-aspen-config`) when `mobileconfig_b64` is set, with "a profile that sets up the account with this password". Last comes *Done*.
  - **Downloads.** A click on a download revokes its URL right after (`setTimeout 0`), arms a new one, and the status reads "Downloaded <filename>: install it, then keep the password with it." (mail: ": open it to install the account.").
  - **Copy** uses `navigator.clipboard`. Its words are "Password copied.", "Copy failed: select the password and copy it." and "Copy isn't available here: select the password and copy it.".
  - **Escape** opens `confirm({title: "The password won't be shown again: close?", body: "Pressing Escape doesn't close this silently. Close only if you saved the file and its password.", cancelLabel: 'Keep it open', confirmLabel: 'Close', danger: true})`. A click outside does nothing.
  - **Closing** (Done, the confirm's Close, unmount, `pagehide`) sets the secret state to `null`, zeroes the byte arrays, revokes every URL and removes the node.
- **Revoke own certificate:** 9b's `<CertList mode="self" onRevoke>`, offered when `offers.revokeOwnBrowser`, for browser certificates only. It sends `DELETE /api/me/signin/certificates/{serial}`, and the status reads "Revoked <serial>.".
- **Renew the YubiKey certificate:** 9b's `<CSRSheet mode="renew" user={view.user}>` ("Renew your YubiKey certificate" / "The same key, a new certificate", the export and request commands, *Renew certificate* `yk-renew-go`). It has no fresh sign-in, as before, and sends `POST /api/me/signin/yubikey-certificate/renew {csr}`. Then comes 9b's `<PEMPanel who="Your new YubiKey certificate">`.

- [ ] **Step 1: Write the failing tests.**
  - `browser-cert-sheet.test.tsx`, `days, the check before the window, then the dialog` (`TestMySignInFixRound1`: `cert_fresh` unmet → the note and Create disabled, with no `window.open`; 31 with max 30 → "Pick 1 to 30 days."; 7 → the window from the click (Review Focus 3), the POST body `{days: 7, code, code_verifier, nonce}`, and the dialog opens).
  - `browser-cert-sheet.test.tsx`, `at the limit Create is locked with its reason` (3 of 3 → "You have the most allowed (3): revoke one first.").
  - `once-dialog.test.tsx`, `one blob link, the password once, revoked after the click` (`TestMySignInDownloadDialog`: `createObjectURL` called once at open; a click → `revokeObjectURL` for that URL and a new one armed; the status words; `localStorage` / `sessionStorage` empty).
  - `once-dialog.test.tsx`, `Escape asks; Keep it open keeps; Close drops everything` (Review Focus 1, `TestMySignInFixRound1`'s Escape case: `Keep it open` has focus; after Close no node has the password, every created URL was revoked, and the `Uint8Array` is all zeros).
  - `once-dialog.test.tsx`, `pagehide and unmount drop it; nothing in the query cache` (Review Focus 2).
  - `once-dialog.test.tsx`, `filename and password are text` (Review Focus 5).
  - `self-actions.test.tsx`, `renew opens the CSR sheet without a window` (no `window.open`; the body `{csr}`).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/signin/self`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the certificate and dialog lines.
- [ ] **Step 6: Commit** `feat(ui): browser certificates with the shown-once dialog; YubiKey renewal`.

### Task 6: The mail card

**Files:**
- Create in `ui/apps/people/components/mail/`: `my-mail-card.tsx`, `mail-create-sheet.tsx`, each with a test.
- Modify: `my-signin-page.tsx` (it mounts the card), `ui/parity-ticks.json`.

**Interfaces:**
- **`<MyMailCard readOnly>`** (`<section data-msi-mail>`, heading `#msi-mail-h` "Mail passwords") reads `GET /api/me/mail`:
  - A 404 hides the card entirely.
  - Another error shows "Mail passwords aren't available: <message>" (the mockup's "…: the mail server didn't answer. Try again later." comes from the Hub's text).
  - The body `data-msi-mail-body` has the sub "Each device or mail app gets its own password. It works for mail only (never to sign in here), and you see it once.", then a `<dl>`: Username, Incoming (IMAP) "<server> · port <imaps> · SSL/TLS", Outgoing (SMTP) "<server> · port <submissions> · SSL/TLS (or <submission> · STARTTLS)", and Addresses (each in `<Mono>`).
  - "Your mail passwords" lists one row per password (`data-msi-mailpw="<id>"`): **<label>**, then "created <day> · expires <day>" or "· no expiry". Then either *Revoke…* (`data-msi-act="mail-revoke"`, `data-mail-id`, `data-mail-label`) when `state === 'active'` and not read-only, or the state tag from `passwordStateWords`. With none it reads "No mail passwords yet.".
  - Then *+ New mail password…* (lock, `data-msi-act="mail-create"`). When `mailFull(v)` it is disabled, with the locked line "At most <max_passwords> mail passwords: revoke one first.". While read-only it is the line "Read-only while you are signed in as someone else.".
  - Last is `<div data-msi-panel="mail">` with `data-msi-pstatus` (`role="status"`).
- **`<MailCreateSheet open onClose mail view>`** ("New mail password" / "For one device or mail app"):
  - "Device or app" (`#msi-maillabel`, `data-msi-maillabel`, `maxlength="64"`, hint "1–64 characters on one line.");
  - "Expires" (`#msi-mailexp`, `data-msi-mailexp`, `EXPIRY`, default "after 1 year");
  - the fresh line "You sign in again in a small window to confirm it's you. Then you see the password once.";
  - *Cancel* and *Create* (lock, `data-msi-act="mail-create-go"`).

  In the click, `labelProblem(label, 'mail')` runs, then `usePeopleFresh(view.fresh_auth)()`. The proof posts `POST /api/me/mail/passwords {label, expiry, code, code_verifier, nonce}` (`gcTime: 0`). The answer goes into `<OnceDialog kind="mail">`, then `['me-mail']` refetches. A 409 (the limit) stays in the sheet.
- **Revoke:** `confirm({title: 'Revoke the mail password “<label>”?', body: 'Mail apps using it stop at once.', confirmLabel: 'Revoke', danger: true})` → `DELETE /api/me/mail/passwords/{id}`. Then it refetches, and the status reads "Revoked “<label>”.".

- [ ] **Step 1: Write the failing tests.**
  - `my-mail-card.test.tsx`, `settings, addresses, passwords and their states; Create hidden at the limit` (`TestMySignInMailSection`: the four settings rows; Revoke only on active rows; "reset by a restore" on the voided one; a hostile label is text; 5 active with `max_passwords: 5` → the locked line and *+ New* disabled).
  - `my-mail-card.test.tsx`, `unknown states fail closed; 404 hides; errors say so` (Review Focus 4).
  - `my-mail-card.test.tsx`, `read-only while signed in as you` (no Revoke and no *+ New*; the read-only line).
  - `my-mail-card.test.tsx`, `revoke asks with Cancel focused, then DELETE`.
  - `mail-create-sheet.test.tsx`, `label rule, the window from the click, then the shown-once password` (Review Focus 3: "A mail password label is 1–64 characters on one line." opens nothing; the POST body; the dialog shows `data-msi-mailsecret` and the profile link; afterwards `['me-mail']` is refetched and holds no password).
- [ ] **Step 2:** Run `cd ui && npx vitest run apps/people/components/mail`. Expected: FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Tick** the mail lines and the Escape-confirm key (both of its lines are this plan's).
- [ ] **Step 6: Commit** `feat(ui): your mail passwords on the Sign-in page`.

### Task 7: Playwright suite for `/signin/`, and the parity check

**Files:**
- Create: `ui/e2e/people-signin.spec.ts`.
- Modify: `ui/e2e/people-fixtures.ts` (adds `routeSignIn` only).
- Create the fixtures under `internal/httpapi/testdata/uismoke/next/people/`, with the mockup's data (bob; the seven methods with Synced passkey "iPhone", YubiKey "Blue key", Aegis on Pixel, three browser certificates 4F2A9C01 / 1B77D0E3 / 09C1AA42, YubiKey certificate 7E00B1C5; the four apps; two mail passwords "iPhone Mail" active and "Thunderbird" `reset_by_restore`; the seven history entries): `_api_me_signin.json`, `_api_me_signin_history.json`, `_api_me_mail.json`, `_api_me_mail_full.json`, `_vpn_api_devices.json` (two devices: bob-phone, and bob-laptop "managed in NetBird").

**Interfaces:** `routeSignIn(page, scenario: 'base' | 'imp' | 'mail-full' | 'mail-down' | 'no-cert-method' | 'popup-blocked')` follows Plan 2's pattern. The fresh-auth window is Plan 1's fixture authorize page, which posts the callback message back. Nothing leaves the machine.

- [ ] **Step 1: Write the failing spec.** For each project and theme:
  - `page`: `/signin/` shows the six jump links, the seven rows, the apps, the mail card, the VPN and SSH pair (stacked at 390) and the history; axe passes; no horizontal scroll.
  - `change password`: the sheet (full screen at 390), "The two passwords differ.", then the window, then the toast.
  - `authenticator add`: the window opens with the action, the page re-reads with `refresh=1`, and the words show.
  - `browser certificate`: Create → the window → the dialog; the download link is `blob:`; Escape asks with *Keep it open* focused; *I've saved both* closes, and no element holds the password.
  - `mail`: *+ New mail password…* → the window → the shown-once password; Revoke asks; `mail-full` shows the locked line; `mail-down` shows the error line.
  - `impersonating` (`imp`): the banner, `data-msi-readonly`, no action button anywhere on the page, the mail read-only line; history *Show older* still works.
  - `popup-blocked`: "Allow pop-ups for this page: the fresh sign-in opens in a small window." inline.
- [ ] **Step 2:** Run `make ui && cd ui/e2e && npx playwright test people-signin.spec.ts`. Expected: FAIL until the fixtures exist.
- [ ] **Step 3:** Add the fixtures and `routeSignIn`.
- [ ] **Step 4:** Run `make ui && go test ./... && cd ui/e2e && npx playwright test`. Expected: all PASS in the 6 projects × 2 themes.
- [ ] **Step 5:** Run `node ui/scripts/parity.mjs --check`. Expected: PASS, with this plan's 67 lines ticked, apart from the shared keys' sites whose tick waits for the last of their owners.
- [ ] **Step 6: Commit** `test(ui): your Sign-in page Playwright suite in three engines, two viewports and both themes`.

---

## Parity map (9e: 67 lines)

Keys are `people.<domain> (Plan 9) | <item>`, except `TestMySignInMailSection`, which moved in from `Settings (Plan 7)`. Paths are under `ui/apps/people/components/signin/self/` unless they say otherwise. "e2e" means `ui/e2e/people-signin.spec.ts`.

| Old item(s) | Task | New test |
|---|---|---|
| test `TestMySignInMailSection` (moved in); hooks `data-msi-mail`, `data-msi-mail-body`, `data-msi-mailpw`, `data-mail-id`, `data-mail-label`; values `data-msi-act="mail-revoke"`, `data-msi-act="mail-create"`, `data-msi-panel="mail"` | 6 | `components/mail/my-mail-card.test.tsx::settings, addresses, passwords and their states; Create hidden at the limit` |
| confirm `'Revoke the mail password “' + label + '”? Mail apps using it stop at once.'` | 6 | `my-mail-card.test.tsx::revoke asks with Cancel focused, then DELETE` |
| hooks `data-msi-maillabel`, `data-msi-mailexp`, `data-msi-mailsecret`; ids `#msi-maillabel`, `#msi-mailexp`; value `data-msi-act="mail-create-go"`; fresh-auth `fresh('mail_password')` | 6 | `components/mail/mail-create-sheet.test.tsx::label rule, the window from the click, then the shown-once password` |
| test `TestMySignInPageRendersMockupRows` | 3 | `my-signin-page.test.tsx::rows in the view's order, off methods without actions, the self actions` |
| test `TestMySignInReadOnlyWhileImpersonated`; hook `data-msi-readonly` | 3 | `my-signin-page.test.tsx::read-only while signed in as you` |
| ids `#signin-root`, `#myssh-root` | 3 | `my-signin-page.test.tsx::mount roots and the SSH card` |
| test `TestMySignInLoadsCallbackFirst` | 3 | `internal/httpapi/nextui_signin_test.go::TestNextUISignInCallbackFirst` |
| test `TestMySignInFixRound1` | 2, 5 | `test/signin-self.test.ts::account URL https only; certificates checked before the window`, `browser-cert-sheet.test.tsx::days, the check before the window, then the dialog`, `once-dialog.test.tsx::Escape asks; Keep it open keeps; Close drops everything` |
| test `TestMySignInRename`; value `data-msi-act="pk-rename"`; hook `data-msi-pklabel`; id `#msi-pklabel`; value `data-msi-act="pk-rename-go"` | 4 | `rename-sheet.test.tsx::passkey rename: rule, PUT, reload` |
| hook `data-msi-authlabel`; id `#msi-authlabel`; values `data-msi-act="totp-rename"`, `data-msi-act="totp-rename-go"` | 4 | `rename-sheet.test.tsx::authenticator rename` |
| value `data-msi-act="panel-close"` | 4 | `password-sheet.test.tsx::rules inline, then the window from the click, then PUT with the proof` (Cancel of every sheet) |
| test `TestWebUIMySignInTOTPActions`; values `data-msi-act="totp-add"`, `data-msi-act="totp-replace"`, `data-msi-act="totp-remove"`; hook `data-msi-askadmin` | 4 | `authenticators.test.ts::add, replace and remove open Keycloak's action from the click`, `::the cap and the limit hide + Add` |
| test `TestMySignInTOTPFlows`; fresh-auth `kcAction('add')`, `kcAction('replace')`, `kcAction('remove')` (calls PortcullisFreshAuth.start); fresh-auth `PortcullisFreshAuth.start` (mysignin.js:953, shared key); confirm `q` (mysignin.js:981, shared key) | 4 | `authenticators.test.ts::add, replace and remove open Keycloak's action from the click` |
| values `data-msi-act="pw-change"`, `data-msi-act="pw-go"`; hooks `data-msi-pw1`, `data-msi-pw2`; ids `#msi-pw1`, `#msi-pw2`; fresh-auth `fresh('password')` | 4 | `password-sheet.test.tsx::rules inline, then the window from the click, then PUT with the proof` |
| value `data-msi-act="pw-remove"`; confirm `'Remove your password? You then sign in with your other methods only. This sign…'` | 4 | `password-sheet.test.tsx::remove asks, Cancel focused` |
| values `data-msi-act="bc-create"`, `data-msi-act="bc-go"`; hook `data-msi-days`; id `#msi-days`; fresh-auth `fresh('browser_cert')` | 5 | `browser-cert-sheet.test.tsx::days, the check before the window, then the dialog` |
| value `data-msi-act="yk-renew"` | 5 | `self-actions.test.tsx::renew opens the CSR sheet without a window` |
| test `TestMySignInDownloadDialog`; hooks `data-msi-dl`, `data-msi-pw`, `data-msi-dlg`, `data-msi-dlg-status` | 5 | `once-dialog.test.tsx::one blob link, the password once, revoked after the click` |
| confirm `'The password won\'t be shown again — close?'` (mysignin.js:544 and :649, one key) | 5, 6 | `once-dialog.test.tsx::Escape asks; Keep it open keeps; Close drops everything` |

Shared keys (9.0's table): `PortcullisFreshAuth.start` (this plan's site: 1793) and confirm `q` (this plan's site: 1794) are pinned here. Each is ticked by whichever of its owners merges last.

**Lines (ui-parity.md @ `ef572105`):** 893, 1422–1423, 1425, 1430–1432, 1445–1446, 1716–1717, 1728, 1730–1732, 1734–1739, 1743, 1756–1778, 1793–1812, 1824–1825.

## Done when

- Tasks 1–7 are merged in one reviewed Hub PR, after its docs PR, and CI is green.
- `node ui/scripts/parity.mjs --check` passes with this map's lines ticked (the shared keys as the rule says).
- `TestOpenAPISchemaTodoCount` logs 12 fewer `todo` operations.
- With `HUB_DEV=1 HUB_UI=next`, `/signin/` works end to end on the fixture Hub, in three engines, two viewports and both themes, with and without the impersonation banner.

## Not in this plan

- The method rows, certificate list, CSR sheet, PEM panel, apps list, history list, VPN card and jump links themselves: 9b. This page mounts them in self mode.
- A person's Sign-in card, mail section and Sign in as…: 9b.
- Adding or renewing VPN devices: 9g's `/vpn/`. The card here links to it.
- The SSH card's content: Plan 6.
- Server-side `can` flags for one's own page (not asked by the notes; the self offers stay hints derived from the view).
