# Live status page — design

Status: draft for the user's review (2026-12-18). Design only; nothing is built.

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

## Open questions (each with a recommendation)

1. **Admin only, or delegates too?** *Recommend* admin only (above).
2. **Tab name and place?** *Recommend* "Live", after Usage.
3. **Web request rates from Traefik (phase 2).** This means reading `traefik_service_requests_total` from `traefik:8082/metrics` on each usage tick, keeping two readings, and mapping services to instances through the routers the Hub renders.
   - On Docker the Hub can already reach it over the `portcullis` network.
   - On Kubernetes it needs a NetworkPolicy, and the contract must name the access.
   - The counters hold service names and counts, nothing per request or per person.
   - Before building, check on the test install that Traefik's default per-service labels are present.
   
   *Recommend* yes, as phase 2 after v1 has been used.
4. **IPs for failed sign-ins?** *Recommend* showing the failing IPs grouped with counts ("3 failures from 203.0.113.7"), which helps spot a brute force. Never show IPs for successful sign-ins here.
5. **An MCP tool?** *Recommend* none in v1: live activity of named people shouldn't flow into an AI's context by default.
6. **"Active" window?** *Recommend* 5 minutes. It follows from the 1-minute refresh; one setting would be over-engineering.
