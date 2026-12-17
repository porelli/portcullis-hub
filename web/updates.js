// App updates (contract §11.12, §11.7 "update"): the instance page's
// Updates card (what it runs, the update available and what it changes,
// its mode, Update now, Resume after a failure) and the Updates tab
// (the maintenance window and the security delay, the fleet list with a
// per-app Update, Check for updates, Update all minors and the batch's
// progress and Stop; the tab's minor / major badges). An
// update runs as the instance's operation: the usual progress panel, Stop
// puts the previous version back. Every value is escaped; no inline
// handlers.
(function () {
  'use strict';
  const esc = s => window.escapeHtml(String(s == null ? '' : s));
  const enc = encodeURIComponent;

  const STATUS = {
    current: ['ok', 'up to date'],
    available: ['warn', 'update available'],
    database: ['warn', 'database upgrade first'],
    mail: ['info', 'through its Mail tab'],
    failed: ['bad', 'update failed: paused'],
  };
  const KIND = { patch: 'info', minor: 'warn', major: 'bad' };
  const modeLabel = m => ((MODES.find(x => x[0] === m) || [])[1] || m) + ' — change it on the app\'s page';
  const MODE_SHORT = { auto_minor: 'automatic: patch + minor', auto_all: 'automatic: every update', manual: 'manual' };
  const MODES = [['auto_minor', 'Automatic: patch and minor updates (the default)'], ['auto_all', 'Automatic: majors too'], ['manual', 'Manual: only when I click Update']];

  function pill(map, k, label) {
    const p = map[k] || ['info', k];
    return '<span class="pill ' + esc(Array.isArray(p) ? p[0] : p) + '">' + esc(label || (Array.isArray(p) ? p[1] : k)) + '</span>';
  }

  // tagOf is an image ref without its digest (the full ref is the title).
  function tagOf(ref) { return String(ref || '').split('@')[0]; }
  function shortCommit(c) { return String(c || '').slice(0, 12); }

  function changesHtml(u) {
    const cs = u.changes || [];
    if (!cs.length) return u.status === 'available' ? '<p><small>Only the template\'s files changed (no image).</small></p>' : '';
    let h = '<table class="inst-table" data-upd-changes><thead><tr><th>Service</th><th>Change</th><th>From</th><th>To</th></tr></thead><tbody>';
    for (const c of cs) {
      h += '<tr><td><code>' + esc(c.service) + '</code></td><td>' + pill(KIND, c.change, c.change) +
        ((c.advisories || []).length ? ' <span class="pill bad" title="' + esc(c.advisories.join(', ')) + '">security</span>' : '') + '</td>' +
        '<td><code title="' + esc(c.from) + '">' + esc(tagOf(c.from) || '—') + '</code></td><td><code title="' + esc(c.to) + '">' + esc(tagOf(c.to) || '—') + '</code></td></tr>';
    }
    return h + '</tbody></table>';
  }

  function cardHtml(u) {
    let h = '<p>' + pill(STATUS, u.status) + (u.kind && u.status !== 'current' ? ' ' + pill(KIND, u.kind, u.kind + ' update') : '') +
      (u.automatic ? ' <small>the maintenance window applies it</small>' : '') + '</p>';
    if (u.reason) h += '<p><small data-upd-reason>' + esc(u.reason) + '</small></p>';
    const cur = u.current || {};
    h += '<dl class="inst-facts"><dt>Runs</dt><dd>' + (cur.commit ? 'template revision <code>' + esc(shortCommit(cur.commit)) + '</code>' : 'not recorded yet') +
      (cur.recorded_at ? ' <small>(recorded ' + esc(new Date(cur.recorded_at).toLocaleString()) + ')</small>' : '') + '</dd>';
    if (u.target && u.target.commit) h += '<dt>Available</dt><dd>revision <code>' + esc(shortCommit(u.target.commit)) + '</code>' + (u.since ? ' <small>(since ' + esc(new Date(u.since).toLocaleString()) + ')</small>' : '') + '</dd>';
    h += '</dl>';
    h += changesHtml(u);
    if (u.template_major) h += '<p><small>The template\'s own major moves ' + esc(u.template_major.from) + ' → ' + esc(u.template_major.to) + '.</small></p>';
    if ((u.databases || []).length) h += '<p><small>Database majors (the database upgrade handles them): ' + u.databases.map(d => '<code>' + esc(d.service) + '</code> ' + esc(d.from) + ' → ' + esc(d.to)).join(', ') + '.</small></p>';
    if (u.security) {
      h += '<p class="' + (u.security.overdue ? 'public-warn' : '') + '" data-upd-security>Fixes ' + esc((u.security.advisories || []).join(', ')) +
        (u.security.overdue ? ': held longer than the security delay' : '') + '.</p>';
    }
    if (u.shared_files_mixed) h += '<p><small>Another instance of this app runs another revision and they share the template\'s support files: update them together.</small></p>';
    if (u.failed) {
      h += '<div class="op-msg inst-error" data-upd-failed>Last update failed and was rolled back (' + esc(new Date(u.failed.at).toLocaleString()) + '): ' + esc(u.failed.error) +
        (u.failed.archive ? ' — backup <code>' + esc(u.failed.archive) + '</code>' : '') + '</div>' +
        '<div class="inst-row"><button type="button" class="btn btn-secondary btn-sm" data-upd-resume>Resume automatic updates</button></div>';
    }
    h += '<div class="inst-form"><label class="block" for="upd-mode">Update mode</label><select id="upd-mode" data-upd-mode>' +
      MODES.map(m => '<option value="' + esc(m[0]) + '"' + (u.mode === m[0] ? ' selected' : '') + '>' + esc(m[1]) + '</option>').join('') + '</select></div>';
    if (u.status === 'available' || u.status === 'failed') {
      h += '<p class="public-warn"><small>Updating stops the app and backs it up first (always); if the new version doesn\'t come up healthy, the backup is put back and the previous version starts again.</small></p>' +
        '<div class="inst-row"><button type="button" class="btn btn-primary btn-sm" data-upd-go>Update now</button></div>';
    }
    return h + '<div data-upd-result></div>';
  }

  function section() {
    return '<div class="inst-section" data-upd-section><h4>Updates</h4><div data-upd-box><p class="settings-empty">Loading…</p></div></div>';
  }

  async function load(sec, inst, reload) {
    const box = sec.querySelector('[data-upd-box]');
    let p;
    try { p = await window.apiGet('/api/instances/' + enc(inst.id) + '/update'); } catch (e) { box.innerHTML = window.errorBox(e); return; }
    box.innerHTML = cardHtml(p);
    box.dataset.plan = p.plan_hash || '';
    box.dataset.kind = p.kind || '';
    box.dataset.refusals = (p.refusals || []).join('; ');
  }

  function wire(pane, inst, reload) {
    const sec = pane.querySelector('[data-upd-section]');
    if (!sec) return;
    load(sec, inst, reload);
    sec.addEventListener('change', async e => {
      const sel = e.target.closest && e.target.closest('[data-upd-mode]');
      if (!sel || !sec.contains(sel)) return;
      if (sel.value === 'auto_all' && !window.confirm('Let the maintenance window apply major updates to ' + inst.id + ' without asking? Each is still backed up first and rolled back on failure.')) { load(sec, inst, reload); return; }
      try {
        await window.apiPut('/api/instances/' + enc(inst.id) + '/update-mode', { mode: sel.value });
        window.showToast('Update mode of ' + inst.id + ' saved', 'success');
      } catch (err) { window.showToast(err.message || 'Failed', 'error'); }
      load(sec, inst, reload);
    });
    sec.addEventListener('click', async e => {
      const box = sec.querySelector('[data-upd-box]');
      const resume = e.target.closest && e.target.closest('[data-upd-resume]');
      if (resume && sec.contains(resume)) {
        try {
          await window.apiPost('/api/instances/' + enc(inst.id) + '/update/resume', {});
          window.showToast('Automatic updates of ' + inst.id + ' resumed', 'success');
        } catch (err) { window.showToast(err.message || 'Failed', 'error'); }
        load(sec, inst, reload);
        return;
      }
      const go = e.target.closest && e.target.closest('[data-upd-go]');
      if (!go || !sec.contains(go) || go.dataset.busy) return;
      if (box.dataset.refusals) { window.showToast(box.dataset.refusals, 'error'); return; }
      if (box.dataset.kind === 'major' && !window.confirm('This is a major update of ' + inst.id + ': it may change how the app behaves. Update now?')) return;
      go.dataset.busy = '1';
      const out = sec.querySelector('[data-upd-result]');
      try {
        const op = await window.runInstanceOp('/api/instances/' + enc(inst.id) + '/update', 'POST', { plan_hash: box.dataset.plan }, inst.id);
        window.showToast(inst.id + ' updated (backup ' + ((op.result && op.result.archive) || '') + ')', 'success');
        reload();
      } catch (err) {
        if (out && !err.shown) out.innerHTML = window.errorBox(err);
        if (err.shown) reload();
      }
      delete go.dataset.busy;
    });
  }

  // ── The Updates tab ───────────────────────────────────────

  // batchSteps maps a batch's steps to their instances (step key
  // "instance:<id>"); a step of no listed instance is kept aside.
  function batchSteps(b) {
    const by = new Map();
    for (const s of (b && b.steps) || []) {
      const k = String(s.key || '');
      if (k.startsWith('instance:')) by.set(k.slice(9), s);
    }
    return by;
  }

  // batchCell is an instance's part in the batch, shown in its row: queued,
  // updating, or what happened to it.
  function batchCell(b, s, u) {
    if (u && u.updating) return nowCell(u.instance, u.updating);
    if (!s) return '';
    if (s.state === 'running') {
      // The batch checks the app before its own update op starts.
      return '<br><small class="upd-now" data-upd-batch-state="running" title="Checking that ' + esc(u ? u.instance : '') + ' can be updated">' +
        '<span class="upd-spin" aria-hidden="true"></span>checking…</small>';
    }
    if (!s.state && b.running) return ' <span class="pill info" data-upd-batch-state="queued">queued</span>';
    if (!s.detail) return '';
    // A failed or skipped app's step ends "done" too: its detail says so.
    const bad = s.state === 'failed' || /^(failed|skipped|not started)/.test(String(s.detail));
    return '<br><small class="upd-batch-detail' + (bad ? ' bad' : '') + '" data-upd-batch-state="' + esc(s.state || 'done') + '">' + esc(s.detail) + '</small>';
  }

  // since is a short elapsed time ("45s", "3m 05s", "1h 02m").
  function since(at) {
    const t = Date.parse(at);
    if (isNaN(t)) return '';
    const s = Math.max(0, Math.floor((Date.now() - t) / 1000));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm ' + String(s % 60).padStart(2, '0') + 's';
    return Math.floor(m / 60) + 'h ' + String(m % 60).padStart(2, '0') + 'm';
  }

  // nowCell is a running update: a spinner, its step (n of total) and
  // how long it runs; the tooltip lists every step with its state.
  const MARK = { done: '✓', running: '◐', failed: '✗', stopped: '■', undone: '↶', waiting: '·' };
  function nowCell(id, n) {
    const tip = ['Updating ' + id + ' — started ' + new Date(n.started_at).toLocaleTimeString() + ' (' + since(n.started_at) + ' ago)']
      .concat((n.steps || []).map(st => (MARK[st.state] || '·') + ' ' + st.label + (st.detail ? ': ' + st.detail : '')))
      .join('\n');
    const step = n.step ? n.step + ' (' + n.index + ' of ' + n.total + ')' : 'updating';
    return '<br><small class="upd-now" data-upd-batch-state="running" data-upd-now="' + esc(id) + '" title="' + esc(tip) + '">' +
      '<span class="upd-spin" aria-hidden="true"></span>' + esc(step) + ' · ' + esc(since(n.step_at || n.started_at)) + '</small>';
  }

  function fleetHtml(l, set) {
    let h = '<div class="inst-section"><h4>Maintenance window</h4><p><small>Automatic updates run in this window of the server\'s time, one app at a time, each backed up first and rolled back on failure.</small></p>' +
      '<div class="inst-form inst-row"><label for="upd-win-start">From</label> <input type="text" id="upd-win-start" data-upd-win-start value="' + esc(set.window_start) + '" size="5" maxlength="5" spellcheck="false">' +
      ' <label for="upd-win-end">to</label> <input type="text" id="upd-win-end" data-upd-win-end value="' + esc(set.window_end) + '" size="5" maxlength="5" spellcheck="false">' +
      ' <label for="upd-sec-days">security delay (days)</label> <input type="number" id="upd-sec-days" data-upd-sec-days min="1" max="90" value="' + esc(set.security_days) + '" style="width:5rem">' +
      ' <button type="button" class="btn btn-primary btn-sm" data-upd-settings-save>Save</button></div></div>';
    const items = l.instances || [];
    const offer = items.some(u => u.status === 'available' && (u.kind === 'patch' || u.kind === 'minor') && !u.failed);
    // The majors the majors-too batch would apply (named in its confirmation).
    const majors = items.filter(u => u.status === 'available' && u.kind === 'major' && !u.failed).map(u => u.instance);
    const b = l.batch;
    const running = !!(b && b.running);
    const bySteps = batchSteps(b);
    h += '<div class="inst-section" data-upd-fleet><h4>Updates</h4><div class="inst-row">' +
      '<button type="button" class="btn btn-secondary btn-sm" data-upd-check>Check for updates</button> ' +
      '<button type="button" class="btn btn-primary btn-sm" data-upd-all' + (offer ? '' : ' disabled') + '>Update all minors</button>' +
      (majors.length && !running ? ' <button type="button" class="btn btn-secondary btn-sm" data-upd-all-major data-majors="' + esc(majors.join(',')) + '">Update all (majors too)</button>' : '') +
      (running ? ' <button type="button" class="btn btn-secondary btn-sm" data-upd-batch-stop data-op="' + esc(b.op_id) + '">Stop after the current app</button>' : '') + '</div>';
    if (b && (b.steps || []).length) {
      const steps = b.steps || [];
      const done = steps.filter(s => s.state && s.state !== 'running').length;
      const dbBatch = b.op === 'db_upgrade_batch';
      h += '<p data-upd-batch><small>' + (running ? (dbBatch ? 'Upgrading databases: ' : 'Updating: ') + done + ' of ' + steps.length + ' apps done.' : (dbBatch ? 'Last batch (database upgrades): ' : 'Last batch: ') + steps.length + ' apps, the outcome of each in its row (or below, for apps now up to date).') + '</small></p>';
    }
    if (l.last_sync && l.last_sync.finished_at) h += '<p><small>Templates last checked ' + esc(new Date(l.last_sync.finished_at).toLocaleString()) + '.</small></p>';
    // Up-to-date apps are hidden unless asked for (or being updated).
    const isCurrent = u => !u.updating && (u.status === 'current' || (u.status === 'mail' && !u.mail_held));
    const nCurrent = items.filter(isCurrent).length;
    const shown = showCurrent ? items : items.filter(u => !isCurrent(u));
    if (!items.length) {
      h += '<p class="settings-empty">No instances.</p>';
    } else {
      if (!shown.length) h += '<p class="settings-empty">Every app is up to date.</p>';
      if (nCurrent) {
        h += '<p><small class="upd-current-note">' + nCurrent + (nCurrent === 1 ? ' app is' : ' apps are') + ' up to date' + (showCurrent ? '' : ' (hidden)') + '.</small> ' +
          '<button type="button" class="opp-link" data-upd-toggle-current>' + (showCurrent ? 'Hide them' : 'Show them') + '</button></p>';
      }
    }
    if (shown.length) {
      h += '<table class="inst-table"><thead><tr><th>Instance</th><th>Status</th><th>Kind</th><th>Changes</th><th>Mode</th><th></th></tr></thead><tbody>';
      for (const u of shown) {
        const ch = (u.changes || []).map(c => esc(c.service) + ' ' + esc(tagOf(c.from).split(':').pop() || '—') + ' → ' + esc(tagOf(c.to).split(':').pop() || '—')).join('<br>');
        // The mail provider shows like any other app; its Update opens the
        // confirmation on its Mail tab (a fresh sign-in and the typed id:
        // the updated app gets every mailbox and mail password).
        const st = u.status === 'mail' ? pill(STATUS, u.mail_held ? 'available' : 'current') : pill(STATUS, u.status);
        let act = '';
        if (u.updating || running) act = '';
        else if (u.status === 'mail' && u.mail_held) act = '<a class="btn btn-secondary btn-sm" data-upd-mail href="#apps/' + esc(enc(u.instance)) + '/mail" title="The mail server holds everyone\'s mail: confirm its update with a fresh sign-in">Update…</a>';
        else if (u.status === 'available' && !u.failed) act = '<button type="button" class="btn btn-secondary btn-sm" data-upd-one="' + esc(u.instance) + '" data-kind="' + esc(u.kind || '') + '">Update</button>';
        h += '<tr data-upd-row="' + esc(u.instance) + '"><td><a class="group-link" href="#apps/' + esc(enc(u.instance)) + '">' + esc(u.instance) + '</a></td>' +
          '<td>' + st + (u.security && u.security.overdue ? ' <span class="pill bad">security</span>' : '') + batchCell(b || {}, bySteps.get(u.instance), u) + '</td>' +
          '<td>' + (u.kind && u.status !== 'current' ? pill(KIND, u.kind, u.kind) : '') + '</td><td><small>' + ch + '</small></td>' +
          '<td><small title="' + esc(modeLabel(u.mode)) + '">' + esc(MODE_SHORT[u.mode] || u.mode) + '</small>' +
          (u.automatic ? '<br><small class="upd-current-note" title="Applied automatically in the next maintenance window (' + esc(set.window_start) + '–' + esc(set.window_end) + ' server time), backed up first">next window ' + esc(set.window_start) + '–' + esc(set.window_end) + '</small>' : '') + '</td><td>' + act + '</td></tr>';
        bySteps.delete(u.instance);
      }
      h += '</tbody></table>';
    }
    // Steps of instances no longer listed (deleted meanwhile).
    const dbListed = new Set((l.databases || []).map(d => 'database:' + d.instance));
    const rest = [...bySteps.values()].concat(((b && b.steps) || []).filter(s => !String(s.key || '').startsWith('instance:') && !dbListed.has(String(s.key || ''))));
    if (rest.length) h += '<ul class="upd-batch-rest">' + rest.map(s => '<li>' + esc(s.label || String(s.key || '').replace(/^instance:/, 'Updating ')) + (s.detail ? ' — <small>' + esc(s.detail) + '</small>' : '') + '</li>').join('') + '</ul>';
    return h + '</div>' + databasesHtml(l.databases || [], b);
  }

  // databasesHtml: the database majors waiting on their own upgrade
  // (§13.19). The upgrade runs from the instance's Database card (a
  // backup, a preview and a fresh sign-in), never from here.
  const DB_STATE = {
    pending: ['warn', 'upgrade available', 'The app runs pinned on its old database server until you upgrade it'],
    kept: ['warn', 'app update waiting', 'The app keeps its previous template version until its database is upgraded'],
    held: ['bad', "won't start", "The app won't start until its database is upgraded or a backup is restored"],
    failed: ['bad', 'rollback failed', 'A database upgrade\'s rollback failed: restore the backup it names'],
  };
  // databasesHtml is the Database upgrades section: every database major
  // waiting on its own upgrade, Upgrade all databases (pending and kept
  // ones; one confirmation, a fresh sign-in), and the database batch's
  // outcome in each row.
  function databasesHtml(dbs, b) {
    if (!dbs.length) return '';
    const running = !!(b && b.running);
    const steps = new Map();
    if (b && b.op === 'db_upgrade_batch') for (const s of b.steps || []) steps.set(String(s.key || ''), s);
    const offer = !running && dbs.some(d => d.state === 'pending' || d.state === 'kept');
    let h = '<div class="inst-section" data-upd-databases><h4>Database upgrades</h4><p><small>Each upgrade stops its app, takes and verifies a backup, and rolls back on any failure. Run one from the app\'s Database card, or all of them, one app after another (the first failure stops the rest).</small></p>' +
      (offer ? '<div class="inst-row"><button type="button" class="btn btn-secondary btn-sm" data-upd-db-all>Upgrade all databases…</button></div><div data-upd-db-box></div>' : '') +
      '<table class="inst-table"><thead><tr><th>Instance</th><th>Database</th><th>Version</th><th>State</th><th></th></tr></thead><tbody>';
    for (const d of dbs) {
      const st = DB_STATE[d.state] || ['warn', d.state, ''];
      const s = steps.get('database:' + d.instance);
      const out = s ? (s.state === 'running' ? ' <small data-upd-db-step>upgrading…</small>' : (s.detail ? ' <small data-upd-db-step>' + esc(s.detail) + '</small>' : '')) : '';
      h += '<tr data-upd-db="' + esc(d.instance + '/' + d.service) + '"><td><a class="group-link" href="#apps/' + esc(enc(d.instance)) + '">' + esc(d.instance) + '</a></td>' +
        '<td><code>' + esc(d.service) + '</code> <small>' + esc(d.engine) + '</small></td>' +
        '<td>' + esc(d.from || '?') + ' → ' + esc(d.to || '?') + '</td>' +
        '<td><span class="pill ' + st[0] + '" title="' + esc(d.reason || st[2]) + '">' + esc(st[1]) + '</span>' + out + '</td>' +
        '<td><a class="btn btn-secondary btn-sm" href="#apps/' + esc(enc(d.instance)) + '" data-upd-db-open>Open</a></td></tr>';
    }
    return h + '</tbody></table></div>';
  }

  // dbBatchHtml is Upgrade all databases' confirmation: each app's plan
  // (or why it won't run), the typed line.
  function dbBatchHtml(p) {
    const items = p.items || [];
    let h = '<div class="inst-form" data-upd-db-dialog><p>These upgrades run one app after another. Each app stops while its database is backed up, verified and upgraded, and is rolled back on failure; the first failure stops the rest.</p><ul>';
    for (const it of items) {
      const what = (it.services || []).map(s => '<code>' + esc(s.service) + '</code> ' + esc(s.engine) + ' ' + esc(s.from) + ' → ' + esc(s.to)).join(', ');
      h += '<li data-upd-db-item="' + esc(it.instance) + '"><strong>' + esc(it.instance) + '</strong>' + (what ? ': ' + what : '') +
        ((it.refusals || []).length ? ' — <span class="pill warn">won\'t run</span> <small>' + esc(it.refusals.join('; ')) + '</small>' : '') + '</li>';
    }
    h += '</ul>';
    if (!p.plan_hash) return h + '<p>None of them can run now.</p><div class="inst-row"><button type="button" class="btn btn-secondary btn-sm" data-upd-db-cancel>Close</button></div></div>';
    return h + '<p><label for="upd-db-typed">Type <code data-upd-db-phrase>' + esc(p.typed) + '</code> to confirm</label></p>' +
      '<div class="inst-row"><input type="text" id="upd-db-typed" data-upd-db-typed autocomplete="off" spellcheck="false" size="40"> ' +
      '<button type="button" class="btn btn-secondary btn-sm" data-upd-db-cancel>Cancel</button> ' +
      '<button type="button" class="btn btn-danger btn-sm" data-upd-db-go disabled>Upgrade</button></div></div>';
  }

  async function openDBBatch(root) {
    const box = root.querySelector('[data-upd-db-box]');
    if (!box) return;
    box.innerHTML = '<p class="settings-empty">Checking…</p>';
    let p;
    try { p = await window.apiGet('/api/updates/db-upgrades'); } catch (e) { box.innerHTML = window.errorBox(e); return; }
    box.innerHTML = dbBatchHtml(p);
    box.querySelector('[data-upd-db-cancel]').addEventListener('click', () => { box.innerHTML = ''; });
    const typed = box.querySelector('[data-upd-db-typed]');
    const go = box.querySelector('[data-upd-db-go]');
    if (!typed || !go) return;
    typed.addEventListener('input', () => { go.disabled = typed.value.trim() !== p.typed; });
    go.addEventListener('click', () => {
      if (go.disabled || go.dataset.busy) return;
      const fa = p.fresh_auth;
      if (!fa || !window.PortcullisFreshAuth) { window.showToast('Fresh sign-in isn\'t available: try again in a moment.', 'error'); return; }
      const body = { plan_hash: p.plan_hash, typed: typed.value.trim() };
      go.dataset.busy = '1';
      // The fresh sign-in starts from the click (no await before it).
      window.PortcullisFreshAuth.start(fa, {
        ctx: { db_upgrade_batch: true },
        status: (t, warn) => { if (warn) window.showToast(t, 'error'); },
        busy: () => {},
        end: () => { delete go.dataset.busy; },
        proof: async pr => {
          try {
            await window.apiPost('/api/updates/db-upgrades', Object.assign({}, body, { code: pr.code, code_verifier: pr.code_verifier, nonce: pr.nonce }));
            window.showToast('Upgrading databases…', 'success');
            renderFleet(root);
          } catch (e) { box.innerHTML = dbBatchHtml(p) + window.errorBox(e); }
          delete go.dataset.busy;
        },
      });
    });
  }

  let pollTimer = null;
  let showCurrent = false;

  // updateOne is a row's Update: the instance page's flow (a fresh
  // preview, its refusals, a confirmation, then the op with its progress).
  async function updateOne(root, t) {
    const id = t.dataset.updOne;
    t.dataset.busy = '1';
    t.disabled = true;
    try {
      const p = await window.apiGet('/api/instances/' + enc(id) + '/update');
      if ((p.refusals || []).length) { window.showToast(p.refusals.join('; '), 'error'); return; }
      const what = (p.changes || []).map(c => c.service + ' ' + (tagOf(c.from).split(':').pop() || '—') + ' → ' + (tagOf(c.to).split(':').pop() || '—')).join(', ');
      const msg = (p.kind === 'major' ? 'This is a major update of ' + id + ': it may change how the app behaves.\n\n' : 'Update ' + id + ' (' + (p.kind || 'update') + ')?\n\n') +
        (what ? what + '\n\n' : '') + id + ' stops while it is backed up and updated, and is rolled back on failure.';
      if (!window.confirm(msg)) return;
      // Once the op runs, the row shows it (and the page polls while it does).
      setTimeout(() => { if (document.body.contains(root)) renderFleet(root); }, 1500);
      const op = await window.runInstanceOp('/api/instances/' + enc(id) + '/update', 'POST', { plan_hash: p.plan_hash || '' }, id);
      window.showToast(id + ' updated (backup ' + ((op.result && op.result.archive) || '') + ')', 'success');
    } catch (err) {
      if (!err.shown) window.showToast((err && err.message) || 'Failed', 'error');
    } finally {
      delete t.dataset.busy;
      t.disabled = false;
      if (document.body.contains(root)) renderFleet(root);
    }
  }

  async function renderFleet(root) {
    if (!root) return;
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    let l, set;
    try {
      [l, set] = await Promise.all([window.apiGet('/api/updates'), window.apiGet('/api/settings/updates')]);
    } catch (e) { root.innerHTML = window.errorBox(e); return; }
    root.innerHTML = fleetHtml(l, set);
    setBadges(document.getElementById('updates-tab'), l);
    // Polls while something runs and the page is shown (a hidden tab has
    // no layout box).
    if ((l.batch && l.batch.running) || (l.instances || []).some(u => u.updating)) pollTimer = setTimeout(() => { if (document.body.contains(root) && root.offsetParent !== null) renderFleet(root); }, 3000);
    if (root.dataset.wired) return;
    root.dataset.wired = '1';
    root.addEventListener('click', async e => {
      const t = e.target.closest && e.target.closest('button');
      if (!t || !root.contains(t) || t.dataset.busy) return;
      if (t.matches('[data-upd-toggle-current]')) { showCurrent = !showCurrent; renderFleet(root); return; }
      if (t.matches('[data-upd-one]')) { updateOne(root, t); return; }
      if (t.matches('[data-upd-db-all]')) { openDBBatch(root); return; }
      if (t.closest('[data-upd-db-box]')) return;
      t.dataset.busy = '1';
      try {
        if (t.matches('[data-upd-settings-save]')) {
          await window.apiPut('/api/settings/updates', {
            window_start: root.querySelector('[data-upd-win-start]').value.trim(),
            window_end: root.querySelector('[data-upd-win-end]').value.trim(),
            security_days: parseInt(root.querySelector('[data-upd-sec-days]').value, 10) || 0,
          });
          window.showToast('Update settings saved', 'success');
        } else if (t.matches('[data-upd-check]')) {
          await window.apiPost('/api/sources/sync', {});
          window.showToast('Templates checked', 'success');
        } else if (t.matches('[data-upd-all-major]')) {
          const majors = String(t.dataset.majors || '').split(',').filter(Boolean);
          if (!window.confirm('Apply every update now, majors included, one app at a time?\n\nMajor updates may change how these apps behave:\n  ' + majors.join('\n  ') +
            '\n\nEach app stops while it is backed up and updated, and is rolled back on failure.')) { delete t.dataset.busy; return; }
          await window.apiPost('/api/updates/apply', { kind: 'major' });
          window.showToast('Updating…', 'success');
        } else if (t.matches('[data-upd-all]')) {
          if (!window.confirm('Apply every patch and minor update now, one app at a time? Each app stops while it is backed up and updated.')) { delete t.dataset.busy; return; }
          await window.apiPost('/api/updates/apply', { kind: 'minor' });
          window.showToast('Updating…', 'success');
        } else if (t.matches('[data-upd-batch-stop]')) {
          await window.apiPost('/api/updates/stop', { op_id: t.dataset.op });
          window.showToast('The batch stops after the current app', 'success');
        }
      } catch (err) { window.showToast(err.message || 'Failed', 'error'); }
      delete t.dataset.busy;
      renderFleet(root);
    });
  }

  // badgeCounts: pending updates by kind — major, and minor (patch and
  // minor, a held mail provider's too). Paused (failed) ones count: they
  // still wait. db is the database major upgrades waiting (shown in the
  // major badge); a "kept" one is already counted as its app's update.
  function badgeCounts(l) {
    const c = { minor: 0, major: 0, db: 0 };
    for (const u of (l && l.instances) || []) {
      const pending = u.status === 'available' || u.status === 'database' || u.status === 'failed' || (u.status === 'mail' && u.mail_held);
      if (pending) c[u.kind === 'major' ? 'major' : 'minor']++;
    }
    for (const d of (l && l.databases) || []) if (d.state !== 'kept') c.db++;
    return c;
  }

  function plural(n, one) { return n + ' ' + one + (n === 1 ? '' : 's'); }

  function setBadges(tab, l) {
    if (!tab) return;
    const c = l ? badgeCounts(l) : { minor: 0, major: 0, db: 0 };
    for (const k of ['minor', 'major']) {
      const b = tab.querySelector('[data-upd-badge="' + k + '"]');
      if (!b) continue;
      const n = k === 'major' ? c.major + c.db : c.minor;
      const parts = k === 'major'
        ? [c.major ? plural(c.major, 'major update') : '', c.db ? plural(c.db, 'database upgrade') : ''].filter(Boolean)
        : [c.minor ? plural(c.minor, 'patch or minor update') : ''].filter(Boolean);
      b.textContent = n ? String(n) : '';
      b.hidden = !n;
      b.title = n ? parts.join(', ') + ' pending' : '';
    }
  }

  function badge(tab) {
    return window.apiGet('/api/updates').then(l => setBadges(tab, l)).catch(() => setBadges(tab, null));
  }

  window.PortcullisUpdates = { section, wire, cardHtml, fleetHtml, render: renderFleet, badge, badgeCounts, setBadges, databasesHtml, dbBatchHtml };
})();
