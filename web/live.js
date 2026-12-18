// Portcullis Hub — the Live tab (contract §11.13): what is happening now.
// Hub listener only, administrators only.
//
//   window.PortcullisLive.render(el)   the tab (polls while shown)
//   window.PortcullisLive.stop()       stops polling (leaving the tab)
//
// GET /api/live   every section with its own error (polled every 10 s,
//                 only while the tab is shown and the page visible)
//
// Rules: every value goes through esc() or a number formatter; a source
// that can't be read says so ("can't be read right now: <why>"), never
// "nobody"; activity done by an administrator signed in as someone else
// always reads "<admin> as <person>"; data-* attributes and delegated
// listeners only. A section is redrawn only when its HTML changed, so an
// open <details> and the focus survive the polls.
(function () {
  'use strict';

  const esc = s => window.escapeHtml(s == null ? '' : String(s));
  const enc = encodeURIComponent;
  const testPoll = Number(window.PORTCULLIS_TEST_POLL_MS);
  // Every 10 s; the UI smoke check's hook can only shorten it (1–10 s).
  const POLL_MS = Number.isFinite(testPoll) && testPoll >= 1000 && testPoll < 10000 ? testPoll : 10000;
  const SECTIONS = ['strip', 'imp', 'people', 'apps', 'ops', 'signins'];
  const SHORT = {
    password: 'password', totp: 'authenticator code', passkey_synced: 'synced passkey', browser_cert: 'browser certificate',
    passkey_device: 'device-bound passkey', security_key: 'security key', yubikey_cert: 'YubiKey certificate',
  };
  const isNum = v => typeof v === 'number' && isFinite(v);

  let cur = null; // {el, timer, sig: {section: html}, open: {key: true}, view, err, seq}
  let visHooked = false;

  // ── words ──
  function hhmm(iso) {
    if (!iso) return '';
    const d = new Date(iso);
    if (isNaN(d.getTime())) return '';
    return d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  }
  function agoText(iso, now) {
    const t = new Date(iso).getTime();
    if (!iso || isNaN(t)) return '';
    const s = Math.max(0, Math.round(((now || Date.now()) - t) / 1000));
    if (s < 60) return 'just now';
    if (s < 3600) return Math.floor(s / 60) + ' min';
    if (s < 172800) return Math.floor(s / 3600) + ' h';
    return Math.floor(s / 86400) + ' days';
  }
  function plural(n, one, many) { return n + ' ' + (n === 1 ? one : many); }
  function fmtRate(n) {
    if (!isNum(n)) return '<span class="usage-nm">not measured</span>';
    const u = ['B/s', 'KiB/s', 'MiB/s', 'GiB/s'];
    let v = n, i = 0;
    while (v >= 1024 && i < u.length - 1) { v /= 1024; i++; }
    return esc((i === 0 ? v.toFixed(0) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + u[i]);
  }
  // who: "<by> as <user>" when an administrator acted as the person.
  function whoHtml(user, by) {
    const u = '<code>' + esc(user) + '</code>';
    return by ? '<span class="live-as" title="' + esc(by + ' signed in as ' + user) + '">' + esc(by) + ' as ' + u + '</span>' : u;
  }
  function cantRead(why) {
    return '<p class="live-cant" data-live-cant>Can\u2019t be read right now: ' + esc(why) + '</p>';
  }
  function empty(text) { return '<p class="settings-empty" data-live-empty>' + esc(text) + '</p>'; }
  function personLink(user) {
    return '<a href="#access/signins?user=' + enc(user) + '" title="' + esc(user + '\u2019s sign-in history (IP and browser)') + '"><code>' + esc(user) + '</code></a>';
  }
  function opWordsOf(op) {
    if (typeof window.opWords === 'function') return window.opWords(op);
    return { ing: 'Running ' + (op || 'an operation') + ' on', short: 'Working' };
  }
  const OP_TARGET = { _updates: 'the update batch', _doctor: 'the doctor\u2019s scan', _mail: 'the mail provider', _usage: 'storage' };
  function opTarget(o) {
    if (o.instance) return o.name || o.instance;
    if (OP_TARGET[o.key]) return OP_TARGET[o.key];
    if (o.key.indexOf('_folder.') === 0) return 'shared folder ' + o.key.slice(8);
    if (o.key.indexOf('_server.') === 0) return 'server ' + o.key.slice(8);
    if (o.key.indexOf('_domain.') === 0) return 'domain ' + o.key.slice(8);
    return o.key;
  }
  function opActor(o) {
    if (o.actor) return o.actor;
    if (o.key === '_updates') return 'the maintenance window';
    if (o.key === '_doctor') return 'the doctor';
    return 'schedule';
  }

  // ── sections (each a pure function of the view) ──
  function stripHtml(v) {
    const p = v.people || {}, s = v.signins || {}, x = v.extras || {};
    const items = [];
    if (p.error) items.push(['People signed in', 'can\u2019t be read']);
    else {
      const own = new Set((p.rows || []).filter(r => !r.by).map(r => r.user));
      const active = new Set((p.rows || []).filter(r => !r.by && r.active).map(r => r.user));
      items.push(['People signed in', (p.truncated ? '\u2265 ' : '') + own.size]);
      items.push(['Active now', (p.truncated ? '\u2265 ' : '') + active.size]);
    }
    items.push(['Operations running', (v.ops || []).length]);
    items.push(['Failed sign-ins (1 h)', s.failures_error ? 'can\u2019t be read' : (s.failures_incomplete ? '\u2265 ' : '') + (s.failures | 0)]);
    if (isNum(x.vpn_online)) items.push(['VPN devices online', x.vpn_online]);
    else if (x.vpn_error) items.push(['VPN devices online', 'can\u2019t be read']);
    if (isNum(x.ai_active)) items.push(['AI clients active (15 min)', (x.ai_incomplete ? '\u2265 ' : '') + x.ai_active]);
    else if (x.ai_error) items.push(['AI clients active (15 min)', 'can\u2019t be read']);
    return '<div class="live-strip" data-live-strip>' + items.map(([k, n]) =>
      '<div class="live-stat"><span class="live-num">' + esc(n) + '</span><span class="live-lbl">' + esc(k) + '</span></div>').join('') + '</div>';
  }

  function impHtml(v) {
    const run = v.impersonations || [];
    if (!run.length) return '';
    return '<section class="live-imp" data-live-imp role="status"><div class="live-h">Signed in as someone else</div><ul>' + run.map(r =>
      '<li data-live-imp-row="' + esc(r.id) + '">' + whoHtml(r.person, r.admin) + ' since ' + esc(hhmm(r.started)) + ', until ' + esc(hhmm(r.until)) +
      (r.reason ? ' \u2014 \u201c' + esc(r.reason) + '\u201d' : '') +
      ' <a href="#settings/signin" title="Settings \u2192 Sign-in: the running ones and Stop">Stop it in Settings</a></li>').join('') + '</ul></section>';
  }

  function peopleHtml(v, now) {
    const p = v.people || {};
    let h = '<div class="live-h">People</div>';
    if (p.error) return h + cantRead(p.error);
    const rows = p.rows || [];
    if (!rows.length) return h + empty('Nobody is signed in.');
    if (p.marks_error) h += '<p class="usage-warn">Who started each session can\u2019t be read (' + esc(p.marks_error) + '): every person someone is signed in as is marked.</p>';
    else if (p.marks_partial) h += '<p class="usage-warn" data-live-marks-partial>More people were signed in as someone else this hour than could be read: a session not matched is marked on its person instead.</p>';
    if (p.truncated) h += '<p class="usage-sub" data-live-truncated>Showing ' + esc(p.sessions) + ' of ' + (p.total > 0 ? esc(p.total) : 'more') + ' sessions.</p>';
    h += '<table class="usage-table live-table" data-live-people><thead><tr><th>Person</th><th>Sessions</th><th>Activity</th><th>Signed in</th></tr></thead><tbody>';
    for (const r of rows) {
      let who = r.by ? '<span class="pill warn live-badge">' + esc(r.by) + ' as ' + esc(r.user) + '</span> ' + personLink(r.user) : personLink(r.user);
      if (r.impersonated_by) who += ' <span class="pill warn live-badge" title="no session could be matched to it">being impersonated by ' + esc(r.impersonated_by) + '</span>';
      const act = r.active ? '<span class="usage-status usage-status-ok">active now</span>' : 'idle ' + esc(agoText(r.last_access, now));
      h += '<tr data-live-person="' + esc(r.user) + '"' + (r.by ? ' data-live-by="' + esc(r.by) + '"' : '') + '><td>' + who + '</td><td>' + esc(r.sessions) +
        '</td><td>' + act + '</td><td>' + esc(hhmm(r.started)) + '</td></tr>';
    }
    return h + '</tbody></table>';
  }

  function appRow(a) {
    const opened = (a.opened || []).map(o => whoHtml(o.user, o.by) + ' <span class="usage-sub">' + esc(hhmm(o.at)) + '</span>').join(', ') || '<span class="usage-sub">nobody</span>';
    const native = a.oidc_active == null ? '<span class="usage-sub">\u2014</span>' :
      esc(a.oidc_active) + (a.oidc_offline ? ' <span class="usage-sub">+ ' + esc(a.oidc_offline) + ' offline</span>' : '');
    const ge = a.net_partial ? '\u2265 ' : '';
    return '<tr data-live-app="' + esc(a.instance) + '"><td><a href="#apps/' + enc(a.instance) + '">' + esc(a.name || a.instance) + '</a></td><td>' + opened +
      '</td><td>' + ge + fmtRate(a.net_rx_bps) + ' in · ' + ge + fmtRate(a.net_tx_bps) + ' out</td><td>' + native + '</td></tr>';
  }
  function appsHtml(v, open) {
    const a = v.apps || {};
    let h = '<div class="live-h">Apps</div>';
    if (a.opened_error) h += cantRead('who opened which app: ' + a.opened_error);
    if (a.net_error) h += cantRead('the network figures: ' + a.net_error);
    if (a.oidc_error) h += cantRead('the native sign-in sessions: ' + a.oidc_error);
    if (a.incomplete) h += '<p class="usage-warn" data-live-incomplete>A replica couldn\u2019t be read: who opened which app may be missing some.</p>';
    if (a.partial) h += '<p class="usage-warn" data-live-partial>The opened log is longer than one read: the earliest opens of the last 15 minutes may be missing.</p>';
    const rows = a.rows || [];
    if (!rows.length) return h + empty('No app is enabled.');
    const busy = rows.filter(r => !r.quiet), quiet = rows.filter(r => r.quiet);
    const head = '<thead><tr><th>App</th><th>Opened in the last 15 min</th><th>Network now</th><th>Native sign-in sessions</th></tr></thead>';
    if (busy.length) h += '<table class="usage-table live-table" data-live-apps>' + head + '<tbody>' + busy.map(appRow).join('') + '</tbody></table>';
    else h += empty(a.opened_error ? 'No app shows any activity that could be read.' : 'No app shows any activity.');
    h += '<p class="usage-sub">Network is every container\u2019s traffic, the app\u2019s own database included: activity, not web traffic. Opened is the first request of a session to the app.</p>';
    if (quiet.length) {
      h += '<details data-live-details="quiet"' + (open.quiet ? ' open' : '') + '><summary>Show quiet apps (' + esc(quiet.length) + ')</summary>' +
        '<table class="usage-table live-table" data-live-quiet>' + head + '<tbody>' + quiet.map(appRow).join('') + '</tbody></table></details>';
    }
    return h;
  }

  function opLine(o, now, failed) {
    const w = opWordsOf(o.op);
    let what = esc(w.ing) + ' ' + esc(opTarget(o));
    if (o.total) what += ' <span class="usage-sub">step ' + esc(o.index) + ' of ' + esc(o.total) + (o.step ? ': ' + esc(o.step) : '') + '</span>';
    let act = '';
    if (!failed && o.instance) act = '<button type="button" class="btn btn-secondary btn-sm" data-live-op="' + esc(o.key) + '">Show progress</button>';
    else if (o.link) act = '<a href="' + esc(o.link) + '">Open</a>';
    else if (o.instance) act = '<a href="#apps/' + enc(o.instance) + '">Open</a>';
    return '<tr data-live-op-row="' + esc(o.key) + '"><td>' + what + (failed && o.error ? '<div class="usage-sub">' + esc(o.error) + '</div>' : '') + (o.stopping ? ' <span class="usage-sub">stopping\u2026</span>' : '') +
      '</td><td>' + esc(opActor(o)) + '</td><td>' + (failed ? esc(hhmm(o.at)) : esc(agoText(o.at, now))) + '</td><td>' + act + '</td></tr>';
  }
  function opsHtml(v, now, open) {
    let h = '<div class="live-h">Operations</div>';
    const run = v.ops || [], bad = v.failed_ops || [];
    const head = '<thead><tr><th>What</th><th>Started by</th><th>For</th><th></th></tr></thead>';
    if (!run.length) h += empty('Nothing is running.');
    else h += '<table class="usage-table live-table" data-live-ops>' + head + '<tbody>' + run.map(o => opLine(o, now, false)).join('') + '</tbody></table>';
    if (bad.length) {
      h += '<details data-live-details="failed"' + (open.failed ? ' open' : '') + '><summary>Failed in the last hour (' + esc(bad.length) + ')</summary><table class="usage-table live-table" data-live-failed>' +
        '<thead><tr><th>What</th><th>Started by</th><th>At</th><th></th></tr></thead><tbody>' + bad.map(o => opLine(o, now, true)).join('') + '</tbody></table></details>';
    }
    return h;
  }

  function signinWhat(e) {
    const ms = (e.methods || []).map(m => SHORT[m] || m).join(' + ');
    const with_ = ms ? ' \u00b7 ' + ms : '';
    switch (e.kind) {
      case 'sign_in': return 'Signed in' + with_;
      case 'step_up': return 'Signed in with a stronger method' + with_;
      case 'confirmed': return 'Confirmed it was them' + with_;
      case 'failed': return 'Sign-in failed' + with_ + (e.error ? ': ' + e.error : '');
      case 'impersonation': return 'Signed in as them';
      default: return String(e.kind || 'sign-in');
    }
  }
  function signinsHtml(v, open) {
    const s = v.signins || {};
    let h = '<div class="live-h">Sign-ins, last hour</div>';
    if (s.failures_error) h += cantRead('the failed sign-ins: ' + s.failures_error);
    else {
      if (s.unknown_failures) h += '<p data-live-unknown>' + esc(plural(s.unknown_failures, 'failed sign-in', 'failed sign-ins')) + ' for unknown accounts.</p>';
      const ips = s.failed_ips || [];
      if (ips.length) {
        h += '<details data-live-details="ips"' + (open.ips ? ' open' : '') + '><summary>Failed sign-ins by address (' + esc(ips.length) + ')</summary><ul class="live-ips" data-live-ips>' +
          ips.map(i => '<li>' + esc(plural(i.count, 'failure', 'failures')) + ' from <code>' + esc(i.ip) + '</code></li>').join('') + '</ul></details>';
      }
    }
    if (s.error) return h + cantRead(s.error);
    const evs = s.events || [];
    if (!evs.length) return h + empty('No sign-ins in the last hour.');
    h += '<table class="usage-table live-table" data-live-signins><thead><tr><th>Time</th><th>Person</th><th>What</th></tr></thead><tbody>';
    for (const e of evs) {
      const who = e.removed ? '<span class="usage-sub" data-live-removed>an account Keycloak no longer has</span>' :
        (e.unresolved || !e.user) ? '<span class="usage-sub" data-live-unresolved>name unavailable</span>' :
        (e.kind === 'impersonation' ? whoHtml(e.user, e.by) : (e.by ? whoHtml(e.user, e.by) : personLink(e.user)));
      h += '<tr data-live-signin="' + esc(e.kind) + '"><td>' + esc(hhmm(e.at)) + '</td><td>' + who + '</td><td' + (e.kind === 'failed' ? ' class="usage-status-bad"' : '') + '>' + esc(signinWhat(e)) + '</td></tr>';
    }
    h += '</tbody></table>';
    if (s.truncated) h += '<p class="usage-sub">The newest ' + esc(evs.length) + ' are shown.</p>';
    return h;
  }

  // sections: each section's HTML for view v (now: the clock, ms).
  function sections(v, now, open) {
    open = open || {};
    return { strip: stripHtml(v), imp: impHtml(v), people: peopleHtml(v, now), apps: appsHtml(v, open), ops: opsHtml(v, now, open), signins: signinsHtml(v, open) };
  }

  // ── drawing and polling ──
  function skeleton(el) {
    el.innerHTML = '<p class="usage-sub" data-live-head>What is happening now. Refreshed every 10 seconds while this tab is shown.</p>' +
      '<div data-live-error></div>' + SECTIONS.map(k => '<div class="live-sec" data-live-sec="' + k + '"></div>').join('');
  }
  function draw(c) {
    const errBox = c.el.querySelector('[data-live-error]');
    const errHtml = c.err ? '<p class="usage-warn">The page couldn\u2019t be refreshed: ' + esc(c.err) + (c.view ? ' (showing the last answer)' : '') + '</p>' : '';
    if (errBox && errBox.innerHTML !== errHtml) errBox.innerHTML = errHtml;
    if (!c.view) return;
    const html = sections(c.view, Date.now(), c.open);
    const focusKey = (() => {
      const a = document.activeElement;
      if (!a || !c.el.contains(a)) return null;
      for (const attr of ['data-live-op', 'data-live-details']) if (a.getAttribute && a.getAttribute(attr) != null) return [attr, a.getAttribute(attr)];
      const d = a.closest && a.closest('details[data-live-details]');
      if (a.tagName === 'SUMMARY' && d) return ['summary', d.getAttribute('data-live-details')];
      return null;
    })();
    for (const k of SECTIONS) {
      if (c.sig[k] === html[k]) continue;
      const box = c.el.querySelector('[data-live-sec="' + k + '"]');
      if (!box) continue;
      box.innerHTML = html[k];
      c.sig[k] = html[k];
    }
    if (focusKey) {
      // Found by comparing attribute values, never through a selector
      // built from them (a quote in a key can't break the poll).
      const attr = focusKey[0] === 'summary' ? 'data-live-details' : focusKey[0];
      let t = null;
      for (const n of c.el.querySelectorAll('[' + attr + ']')) {
        if (n.getAttribute(attr) !== focusKey[1]) continue;
        t = focusKey[0] === 'summary' ? (n.tagName === 'DETAILS' ? n.querySelector(':scope > summary') : null) : n;
        if (t) break;
      }
      if (t && document.activeElement !== t) t.focus();
    }
  }
  function shown(c) { return c && c.el.isConnected && c.el.offsetParent !== null; }
  function schedule(c) {
    clearTimeout(c.timer);
    c.timer = null;
    if (cur !== c || document.visibilityState !== 'visible') return;
    c.timer = setTimeout(() => refresh(c), POLL_MS);
  }
  async function refresh(c) {
    if (cur !== c) return;
    if (!shown(c)) { stop(); return; }
    if (document.visibilityState !== 'visible') { schedule(c); return; }
    const seq = ++c.seq;
    try {
      const r = await fetch('/api/live', { credentials: 'same-origin', headers: { Accept: 'application/json' } });
      if (!r.ok) {
        let msg = r.status + ' ' + (r.statusText || '');
        try { const b = await r.json(); if (b && b.error) msg = b.error; } catch (_) { /* text */ }
        throw new Error(msg);
      }
      const v = await r.json();
      if (cur !== c || seq !== c.seq) return;
      c.view = v;
      c.err = '';
    } catch (e) {
      if (cur !== c || seq !== c.seq) return;
      c.err = e.message || String(e);
    }
    draw(c);
    schedule(c);
  }
  function hookVisibility() {
    if (visHooked) return;
    visHooked = true;
    document.addEventListener('visibilitychange', () => {
      if (!cur) return;
      if (document.visibilityState === 'visible') refresh(cur);
      else { clearTimeout(cur.timer); cur.timer = null; }
    });
  }
  function stop() {
    if (cur) clearTimeout(cur.timer);
    cur = null;
  }
  function render(el) {
    stop();
    const c = { el, timer: null, sig: {}, open: {}, view: null, err: '', seq: 0 };
    cur = c;
    skeleton(el);
    if (!el.dataset.liveHooked) {
      el.dataset.liveHooked = '1';
      el.addEventListener('click', ev => {
        const b = ev.target.closest && ev.target.closest('[data-live-op]');
        if (b && typeof window.openOpPanel === 'function') window.openOpPanel(b.getAttribute('data-live-op'));
      });
      // toggle doesn't bubble: captured, it keeps each <details> open
      // across redraws.
      el.addEventListener('toggle', ev => {
        const d = ev.target;
        if (cur && d && d.getAttribute && d.getAttribute('data-live-details')) {
          cur.open[d.getAttribute('data-live-details')] = d.open;
          const sec = d.closest('[data-live-sec]');
          if (sec) delete cur.sig[sec.getAttribute('data-live-sec')];
        }
      }, true);
    }
    hookVisibility();
    refresh(c);
  }

  window.PortcullisLive = { render, stop, _test: { sections, stripHtml, peopleHtml, appsHtml, opsHtml, signinsHtml, impHtml, POLL_MS: () => POLL_MS } };
})();
