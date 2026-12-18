# Live status page — design

Status: approved (2026-12-18: the user accepted every recommendation, see Rulings); phase 1 built on `feat/live-status`. "Corrections from the code" below records where the code differed from this draft and what was built instead.

Sources: Hub main eecb5ba5, core main 75b4127, docs main ca972ef.
- `internal/keycloak/keycloak.go` (`token`: the Hub signs in as the master-realm admin) and `events.go` (`eventsPage`, `LoginEventsPage`, `HistoryEventTypes`, `eventRep`).
- `internal/signinhistory` (`opened.go`: `OpenedLog`, `openedLine`; `keycloak.go`: `ForwardAuthClient`, `detailAct`).
- `internal/hub`: `gatelogs.go` (`openedLog`, `readWGStatus`, `accessTail`), `impersonation.go` (`Impersonations`, `ImpersonationsView.Running`), `ops.go` (`OpSummaries`, `h.ops`, `LastOp`), `async.go` (op keys), `usage_view.go` (`UsageOverview`), `updates.go`.
- `internal/httpapi`: `signin_help.go` (who may see a person's history) and `domains.go` (`adminOnly`).
- Core: `docker-compose.yml` (forward-auth's `OAUTH2_PROXY_COOKIE_REFRESH: 1m` and Valkey session store; Traefik's `:8082` metrics entrypoint; the hub's networks) and `keycloak/realm-export.json` (idle timeout 8 h, events kept a year).
- Contract §4 "Opened log", §8.1 and §8.2, §11.7, §11.11, §20.10.

## Intent

The user asked for "a live status page that shows the users currently logged in, instances with traffic, install/upgrade in progress, etc". The Hub already holds most of these facts, scattered over:
- a person's sign-in history;
- the op records;
- the Updates tab;
- the Usage tab;
- the impersonation page.

A **Live** tab puts what is happening *now* (the last few minutes to an hour) on one page. Each figure is labelled with what it really measures, and none comes from a source the Hub can't already read.

## Goals and non-goals

Goals: show, for admins:
- who is signed in;
- who is active;
- which apps people are opening, and which apps move data;
- every operation running;
- the last hour's sign-ins and failures;
- every live impersonation, clearly marked.

Non-goals (out of scope):
- per-request logs, URLs or paths. The opened log holds hosts only; Traefik access logs aren't read;
- per-person traffic;
- geolocation;
- history beyond one hour (Audit and the sign-in history cover that);
- push channels (SSE or websocket);
- actions beyond links and **Show progress**: signing a person out stays on their people page.

## What the data really is

| Want | Source the Hub already reaches | What it means, honestly |
|---|---|---|
| Signed in | Keycloak `GET /admin/realms/portcullis/clients/{uuid}/user-sessions` for `portcullis-forward-auth`, the gateway client both forward-auth services use. The Hub's admin token (`keycloak.Client.token`, master realm) already allows it; there is no lister today. | A live SSO session: up to 8 h idle and 12 h max. `lastAccess` moves when oauth2-proxy refreshes, at most once a minute of use (`COOKIE_REFRESH 1m`), so "active" = `lastAccess` within 5 min. |
| Native-OIDC apps | `GET /admin/realms/portcullis/client-session-stats` (`{clientId, active, offline}`), mapped to instances through the clients the Hub registered. | Counts only. Offline sessions (AI and mobile tokens) are counted apart. |
| Apps being opened | group-gate's opened log (`OpenedLog`: `<group_gate_data>/opened/<day>.jsonl`, or the replicas on HA, §20.10). | The **first** request of a session to a host. That is "started using in the window", not continuous use. |
| Data moving per app | The usage sampler, every 15 s: `UsageOverview("last")`, per instance `net_rx_bps` / `net_tx_bps`. | Container network counters, which include traffic between the app's own containers (app ↔ database). It is "network activity", not "web traffic". Counters that aren't the container's own are `null` with a reason (`usage.OwnNetwork`). The core group isn't measured on Kubernetes yet. |
| Web requests per app | Traefik's Prometheus counters on `traefik:8082`. The Hub is on the `portcullis` network with Traefik, but **doesn't read it today**. | **New access**, so phase 2 (Q3). |
| Running operations | `h.ops`: every key, the instance ids and `_updates` (update and database batches), `_doctor` (scans), `_folder.<id>` (folder applies and undos), `_mail`, `_usage` (storage measurement), `_ha`, `_server.<id>` (enrolment), `_domain.<name>` (DNS fixes). | Exact: the same records the progress panel shows. |
| Sign-ins and failures | Keycloak events `LOGIN` / `LOGIN_ERROR` (already enabled, kept a year), read today per person only (`LoginEventsPage(userID…)`). `eventsPage` already omits `user` when it is empty, so a realm-wide read is a new call to existing code. | Exact for Keycloak sign-ins. A gateway session that keeps going makes no new event. |
| Impersonation | `Impersonations().Running` (admin, person, reason, started, until); the opened log's `act`; `pc_act` on LOGIN events. | Exact. |

Never used: the oauth2-proxy session store (Valkey). The Hub has no access to it, its values are encrypted tickets, and reading it would mean holding the gateway's secret.

## What the admin sees

**Placement:** Apps · Updates · Backups · Doctor · Usage · **Live** · Access · Settings · Audit. Deep link `#live`.

1. **Strip.** People signed in · active now · operations running · failed sign-ins in the last hour. When their sources exist, it also shows VPN devices online (`readWGStatus`, handshake under 3 min) and AI clients active in 15 min (`accessTail`), both as counts.
2. **Signed in as someone else** (amber, shown only when any is running). Each line: "<admin> as <person> since 14:02, until 14:32 — reason". It links to the impersonation record on people.<domain>.
3. **People.** One row per person with a gateway session. It shows:
   - the username, linking to `#access/signins?user=<name>`, where IP and browser live;
   - the number of sessions;
   - "active now" or "idle 25 min";
   - signed in at.
   
   A session started by an impersonation carries the amber badge "<admin> as <person>". It is matched by the session id of the `IMPERSONATE` event: `eventRep` gains `sessionId`. If it can't be matched, the person's row says "being impersonated by <admin>". Sorting is active first, then by last activity. When there are more than 500 sessions, the list says "showing 500 of N".
4. **Apps.** One row per enabled instance with any activity. It shows:
   - who opened it in the last 15 min (usernames; an impersonated open shows "<admin> as <person>");
   - network in and out now;
   - native-OIDC sessions.
   
   An app with no activity is hidden behind **Show quiet apps**.
5. **Operations.** Every running record:
   - what it is: op words, the target, and step n of total with the step's label;
   - who started it (`actor`; "the maintenance window", "the doctor" or "schedule" when there is none);
   - how long it has run.
   
   Instance ops get **Show progress** (`openOpPanel`). Others link to where they live (`#updates`, `#doctor`, `#settings/mail`, `#settings/servers`, `#usage/storage`, Settings → Network for `_domain.*`). Ops that ended in failure in the last hour are listed below, collapsed.
6. **Sign-ins, last hour.** The newest 50 `LOGIN` and `LOGIN_ERROR` events:
   - time, person, kind, and methods (the existing `signinhistory` mapping);
   - an impersonation's LOGIN shows "<admin> as <person>";
   - a failure shows Keycloak's error words.
   
   Failures for an **unknown account** are one line: "N failed sign-ins for unknown accounts". The typed username is never shown (Q4 covers IPs).

**States.**
- Each section loads on its own. A source that can't be read shows "can't be read right now: <why>". It is **never** shown as empty or "nobody".
- A partial HA read says "some replicas couldn't be read".
- Real empties say what they mean: "Nobody is signed in", "Nothing is running", "No sign-ins in the last hour".

## Refresh model

- The tab polls `GET /api/live` every **10 s**, and only while it is visible: the `offsetParent` check in `updates.js` plus `document.visibilityState`. It stops when hidden.
- On the server, the Keycloak reads (sessions, stats, events) and the opened-log tail are cached for 15 s in one single-flight. Many admins' tabs therefore cost one Keycloak round every 15 s.
- Ops, usage, impersonations and the VPN status are read from memory or from files each time.
- Re-renders compare a per-section signature, as the progress panel does, so focus and an open `<details>` survive.

## API

| Route | Body | Answer |
|---|---|---|
| `GET /api/live` | — | **NEW.** `{generated_at, people: {rows: [{user, sessions, started, last_access, active, impersonated_by}], total, truncated, error}, impersonations: [{id, admin, person, reason, started, until}], apps: {rows: [{instance, opened: [{user, at, by}], net_rx_bps, net_tx_bps, oidc_active, oidc_offline}], error, incomplete}, ops: [{key, op, op_id, step, index, total, started_at, actor, stoppable, link}], failed_ops: […], signins: {events: [{at, user, type, methods, error, by}], unknown_failures, error}, extras: {vpn_online, ai_active}}`. Admins, Hub listener only, `no-store`. |

New code:
- `keycloak.Client.ClientUserSessions(ctx, clientID, max)` (paged 100, capped 500), `ClientSessionStats(ctx)`, and `RealmLoginEvents(ctx, from, to, max)` (`eventsPage` with no user);
- `eventRep.sessionId`;
- `OpenedLog.Since(t)`, every user's lines since `t` (today's and yesterday's files across UTC midnight, the existing 8 MiB-per-day bound and `(session, host, day)` dedupe);
- `Hub.RunningOps()`, like `OpSummaries` but over every key, with the current step;
- `Hub.Live(ctx)`, which puts the sections together.

There is no MCP tool in v1 (Q5). The new section is contract §11.13 "Live status". Core needs no change in phase 1.

## Security and privacy

- **Admin only** (recommended, Q1). The route uses `adminOnly` and is registered only on the Hub listener, which is admin-only (`lldap_admin`). Delegated `sign_in_help` holders keep the per-person history on people.<domain>, which already checks that they may target each person (`CheckHelp`). This page is realm-wide by nature. Filtering it per delegate would still leak counts and timing about people they may not see.
- **Minimal data.** It shows usernames, times, app names, method ids and Keycloak's error words. It doesn't show:
  - IPs or browsers for successful sign-ins (they stay on the person's history);
  - session ids, tokens or reasons typed by anyone other than the impersonating admin;
  - a typed username for an unknown account (it may be a password typed in the wrong field, or attacker text);
  - URLs or paths.
- **Impersonation is always marked.** Activity done by an admin as someone else is shown as "<admin> as <person>" everywhere it appears: the session, the opens and the LOGIN events. It is never attributed to the person alone.
- **Fail closed.**
  - Keycloak down or the opened log unreadable gives that section an `error`, never an empty list.
  - A read past its bounds sets `truncated` or `incomplete`.
  - An event or line that can't be parsed is skipped and counted, never shown raw.
  - Everything is rendered through `escapeHtml`.
- **Load.** The 15 s single-flight cache bounds the Keycloak and file reads, however many admins poll.

## Tests

- **`internal/keycloak`** (httptest fake):
  - user-sessions paging and the 500 cap;
  - client-session-stats parsing;
  - a realm-wide events query sends no `user`;
  - `sessionId` is parsed.
- **`internal/signinhistory`:** `Since` across UTC midnight, the dedupe, the 8 MiB bound, torn lines, and `act` carried through.
- **`internal/hub`** (`live_test.go`):
  - each failing source sets only its own `error`;
  - `unknown_failures` counts and never leaks `details.username`;
  - impersonation marks on the session (matched by `sessionId`) and the fallback mark on the person;
  - `RunningOps` lists the reserved keys, with their links;
  - two calls within 15 s make one Keycloak request;
  - HA's `*Incomplete` → `incomplete`.
- **`internal/httpapi`:**
  - 403 for a non-admin;
  - not registered on the people listener (404 there);
  - `no-store`;
  - the shape matches the contract.
- **UI smoke** (`check.js` with an `_api_live.json` fixture), in Chromium **and** WebKit:
  - the sections render;
  - hostile usernames and app names stay text;
  - the impersonation badge shows;
  - a section error shows next to the others' data;
  - polling stops when the tab is hidden and resumes when it is shown.

## Rulings (user, 2026-12-18: every recommendation accepted)

1. **Admin only.** `GET /api/live` uses `adminOnly`; a delegate (a `sign_in_help` holder included) gets 403.
2. **Named "Live", placed after Usage** (`#live`). The Backups tab (another branch, `feat/backups-tab`) isn't in this change; the tab order is settled when both merge.
3. **Traefik request rates are phase 2**: not in this change (the notes below are kept for it).
4. **IP addresses only for failed sign-ins**, grouped with counts ("2 failures from 203.0.113.7"), never for a successful one.
5. **No MCP tool in v1** (`liveNoToolRoutes` in the parity test; contract §15.10).
6. **"Active" = activity within 5 minutes**, no setting.

Phase 2 notes (Traefik request rates): this means reading `traefik_service_requests_total` from `traefik:8082/metrics` on each usage tick, keeping two readings, and mapping services to instances through the routers the Hub renders.
   - On Docker the Hub can already reach it over the `portcullis` network.
   - On Kubernetes it needs a NetworkPolicy, and the contract must name the access.
   - The counters hold service names and counts, nothing per request or per person.
   - Before building, check on the test install that Traefik's default per-service labels are present.
   
## Corrections from the code (checked while building phase 1)

- **`eventRep.sessionId`.** Keycloak's EventRepresentation has `sessionId`, and the extension's IMPERSONATE event sets it to the impersonated session (`ImpersonationResource`: `.event(IMPERSONATE).session(us).user(target)`), so the match by session id works. `keycloak.Event` gains `SessionID` (every read carries it).
- **A realm-wide read isn't "eventsPage with no user".** `eventsPage` refuses an empty or non-UUID user id; the user-less read is `eventsQuery` (used by `RealmLoginErrors`). Built: `RealmLoginEvents(ctx, from, to, max)` (LOGIN + LOGIN_ERROR, pages of 100, `more` past `max`) and `RealmImpersonateEvents(ctx, from, to)` on `eventsQuery`; the failure count reuses `RealmLoginErrors` (≤ 1,000, `incomplete` past it), so counts and IP groups cover the whole hour, not only the 50 listed.
- **Keycloak session listing.** There is no lister; gocloak has `GetClientUserSessions` (first/max). Built: `ClientUserSessions(ctx, clientID, max)` → `([]UserSession, more, error)`, pages of 100, capped at 500 with one probe past the cap; the IP is never kept. The gateway client is `keycloak.ForwardAuthClient` (also `signinhistory.ForwardAuthClient`).
- **client-session-stats.** gocloak has no call for it (raw GET). Keycloak answers `active` / `offline` as **strings**; both strings and numbers are read, anything else is an error (never 0). The stats also give the gateway's total ("showing 500 of N").
- **Usernames.** LOGIN events name a user id, not a username, and `details.username` is what was typed. The view resolves ids from the sessions' names, then `UsernameByID` (GET /users/{id}, cached in the Hub for 10 minutes, at most 100 lookups a read); never from `details.username`. An id Keycloak answers 404 for is `removed: true`; a lookup that fails, runs out of time or isn't made is `unresolved: true` ("name unavailable"). The contract (§11.13) is authoritative for the view's final shape (review fixes 2026-12-18: op `at`, `ai_incomplete`, apps `partial`, `marks_partial`).
- **The 15 s cache.** The only singleflight in the Hub (`ha.go`) dedupes concurrent reads but caches nothing. Built: a stored read with its time (errors included), reused for 15 s, plus a singleflight for the refresh (re-checking the cache inside it), outliving one caller's cancel, bounded at 20 s.
- **Op keys.** `_ha` is the HA page's singleflight key, not an op record (`validOpKey` has no `_ha`): it isn't listed. Shared folders link to `#settings/storage` (where Settings shows them).
- **The impersonation link.** People.<domain> has no impersonation record page; the running ones and their Stop are in Hub Settings → Sign-in: the banner links `#settings/signin`.
- **Apps' errors are per source**: `opened_error`, `net_error` and `oidc_error` instead of one `error`, so a failing opened log doesn't hide the network figures (and the reverse).
- **People rows.** A person's impersonated sessions form their own row (`by` = the administrator) rather than a badge on a mixed row; `impersonated_by` is the fallback mark. `marks_error`: the IMPERSONATE events couldn't be read, so only the fallback marks.
- **Sign-ins list.** Single sign-on LOGINs into apps (`pc_kind sso`) aren't sign-ins and are paged past (up to 500 events read); IMPERSONATE starts of the hour are listed too ("signed in as them", by the administrator).
- **Quiet apps.** "Any activity" = opened by someone, a native session, or ≥ 1 KiB/s in + out (container networks always carry some chatter).
