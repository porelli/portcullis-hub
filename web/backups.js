// Portcullis Hub — the Backups tab (#backups, #backups?instance=<id>,
// #backups/core; contract §11.5–11.7, design
// docs/superpowers/specs/2026-12-18-backups-tab-design.md): what the Hub
// can see of the server's backups, in one place.
//
//   PortcullisBackups.render(el, {instance, core, opRunning, instances})
//       instance: the instance filter to start with (#backups?instance=);
//       core: scroll to the core card (#backups/core); opRunning(id): the
//       instance's running op record or undefined; instances(): the live
//       instances [{id, …}] for "Back up an instance…".
//   PortcullisBackups.reload()   the three sections again (after a
//       restore, a delete or a backup)
//   PortcullisBackups.inCore(createdAt, core) → 'offsite' | 'local' |
//       'not yet' | 'unknown'   the "In core backup" column
//
// Three sections, each loaded on its own (one failure never blanks
// another): the core backup (GET /api/backups/core: the times
// ./portcullis backup records, never the backups themselves), the
// scheduled instance backups (GET /api/backups/schedules, read-only:
// edited under Settings → Servers) and every instance archive (GET
// /api/backups) with filters. Restore and delete are index.html's flows,
// unchanged: the rows carry the same data-bk-* buttons and panel rows its
// delegated listeners handle (restorePanel → runRestore through
// runInstanceOp; deleteBackupPanel, the archive name typed, then DELETE).
// Every value is escaped; no inline handlers.
(function () {
  'use strict';
  const esc = s => (window.escapeHtml ? window.escapeHtml(s) : String(s == null ? '' : s)
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;'));
  const REASONS = ['manual', 'scheduled', 'update', 'db_upgrade', 'delete', 'restore', 'move', 'core'];
  const OP_SHORT = { backup: 'Backing up', restore: 'Restoring', delete: 'Deleting' };
  const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
  // A core backup run's start when its duration isn't recorded
  // (Kubernetes): the backup unit's TimeoutStartSec, its longest run.
  const RUN_MAX_S = 7200;
  // A core backup older than this reads as stale (PortcullisBackupStale).
  const STALE_S = 26 * 3600;

  let st = null; // {el, opts, core, coreErr, scheds, schedErr, list, listErr, f: {instance, reasons:Set, deleted}}

  function fmtSize(n) {
    if (!(n >= 0)) return '';
    const u = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
    let i = 0;
    while (n >= 1024 && i < u.length - 1) { n /= 1024; i++; }
    return (i ? n.toFixed(1) : String(n)) + ' ' + u[i];
  }
  function fmtTime(s) {
    const d = new Date(s);
    return isNaN(d) ? String(s || '') : d.toLocaleString();
  }
  // ago(t, now): "9 days ago", "in 3 hours" — the stale time in words.
  function ago(t, now) {
    const s = Math.round((now - new Date(t).getTime()) / 1000);
    const a = Math.abs(s);
    let w;
    if (a < 90) w = a <= 1 ? 'a moment' : a + ' seconds';
    else if (a < 5400) w = Math.round(a / 60) + ' minutes';
    else if (a < 129600) w = Math.round(a / 3600) + ' hours';
    else w = Math.round(a / 86400) + ' days';
    if (w === 'a moment') return 'just now';
    return s >= 0 ? w + ' ago' : 'in ' + w;
  }
  function fmtDur(s) {
    if (!(s >= 0)) return '';
    if (s < 90) return Math.round(s) + ' s';
    if (s < 5400) return Math.round(s / 60) + ' min';
    return (s / 3600).toFixed(1) + ' h';
  }

  // runStart: when a recorded run began (ms), or NaN.
  function runStart(run) {
    if (!run) return NaN;
    const end = new Date(run.last_success).getTime();
    const d = typeof run.duration_s === 'number' && isFinite(run.duration_s) && run.duration_s >= 0 ? run.duration_s : RUN_MAX_S;
    return end - d * 1000;
  }
  // inCore: is an archive made at createdAt in the core backup, at least
  // once? 'offsite' when older than the start of the last offsite run
  // (and, when that run's local copy was made just before it — backup
  // --offsite backs up locally first —, older than that one's start too),
  // 'local' when older than the start of the last local run, else
  // 'not yet'; 'unknown' when the Hub can't read the records.
  function inCore(createdAt, core) {
    if (!core || core.error || core.source === 'none') return 'unknown';
    const c = new Date(createdAt).getTime();
    if (isNaN(c)) return 'unknown';
    const off = core.offsite, loc = core.local;
    let offStart = runStart(off);
    if (off && loc) {
      const locEnd = new Date(loc.last_success).getTime();
      if (locEnd <= new Date(off.last_success).getTime()) offStart = Math.min(offStart, runStart(loc));
    }
    if (c < offStart) return 'offsite';
    if (c < runStart(loc)) return 'local';
    return 'not yet';
  }

  // ── the core card ──
  function runLine(label, run, now, none) {
    let h = '<dt>' + esc(label) + '</dt><dd>';
    if (!run) return h + esc(none) + '</dd>';
    const age = (now - new Date(run.last_success).getTime()) / 1000;
    h += esc(fmtTime(run.last_success)) + ' — <span class="pill ' + (age > STALE_S ? 'warn' : 'ok') + '" data-bk-age>last success ' + esc(ago(run.last_success, now)) + '</span>';
    const bits = [];
    if (typeof run.size === 'number') bits.push(fmtSize(run.size));
    if (typeof run.duration_s === 'number') bits.push('took ' + fmtDur(run.duration_s));
    if (bits.length) h += ' <small>(' + esc(bits.join(', ')) + ')</small>';
    return h + '</dd>';
  }
  function coreHtml(core, err, now) {
    let h = '<section class="inst-section" id="backups-core" data-bk-core><h3>Core backups</h3>';
    if (err) return h + window.errorBox(err) + '</section>';
    if (!core) return h + '<p class="settings-empty">Loading…</p></section>';
    if (core.error) return h + '<div class="op-msg inst-error" data-bk-core-error>Core backup records can\'t be read: ' + esc(core.error) + '</div>' + coreNote(core) + '</section>';
    if (core.source === 'none') return h + '<p data-bk-core-none>The Hub can\'t see core backups here: core\'s backup records aren\'t where the Hub reads them.</p>' + coreNote(core) + '</section>';
    const kube = core.source === 'kubernetes';
    h += '<dl class="inst-facts">' +
      runLine('Last local backup', core.local, now, kube ? 'not recorded on Kubernetes' : 'never recorded') +
      runLine('Last offsite backup (restic)', core.offsite, now, 'never recorded');
    h += '<dt>Offsite</dt><dd data-bk-dest>' + (core.destination === true ? 'configured' :
      core.destination === false ? '<span class="pill warn">not configured</span> the backups stay on this server' : 'not reported by this core') + '</dd>';
    if (!kube) {
      h += '<dt>Next core backup</dt><dd data-bk-next>';
      if (!core.config_reported) h += 'not reported by this core';
      else if (!core.next_run) h += 'no backup timer is scheduled (<code>./portcullis backup schedule --systemd</code>)';
      else if (new Date(core.next_run).getTime() < now) h += '<span class="pill warn">overdue</span> was due ' + esc(fmtTime(core.next_run)) + ' (' + esc(ago(core.next_run, now)) + '); core last reported ' + esc(ago(core.config_at, now));
      else h += esc(fmtTime(core.next_run)) + ' (' + esc(ago(core.next_run, now)) + ')';
      h += '</dd>';
    }
    return h + '</dl>' + coreNote(core) + '</section>';
  }
  function coreNote(core) {
    const unseen = ['the backups themselves'];
    if (!core || !core.config_reported) unseen.push('their schedule (the host\'s systemd timer)', 'whether offsite is configured');
    unseen.push('the restic repository or its retention', 'or a backup that failed');
    return '<p class="settings-empty" data-bk-core-note>The Hub reads only the times <code>./portcullis backup</code> records. It can\'t see ' + esc(unseen.join(', ')) +
      '. A failed run writes no record, so an old “last success” is the only sign of a failure.</p>';
  }

  // ── schedules ──
  function schedText(s) {
    const hr = String(s.hour).padStart(2, '0') + ':00';
    if (s.mode === 'daily') return 'daily at ' + hr;
    if (s.mode === 'weekly') return 'weekly on ' + (DAYS[s.weekday] || '?') + ' at ' + hr;
    return 'off';
  }
  function schedsHtml(list, err, now) {
    let h = '<section class="inst-section" data-bk-scheds><h3>Scheduled instance backups</h3>';
    if (err) return h + window.errorBox(err) + '</section>';
    if (!list) return h + '<p class="settings-empty">Loading…</p></section>';
    h += '<table class="inst-table"><thead><tr><th>Server</th><th>Schedule</th><th>Next</th><th>Instances</th><th></th></tr></thead><tbody>';
    for (const s of list) {
      const sc = s.schedule || {};
      h += '<tr data-bk-sched="' + esc(s.server) + '"><td>' + esc(s.name || s.server) + (s.state && s.state !== 'ready' ? ' <span class="pill warn">' + esc(s.state) + '</span>' : '') + '</td>' +
        '<td>' + esc(schedText(sc)) + '</td><td>' + (s.next_run ? esc(fmtTime(s.next_run)) + ' <small>(' + esc(ago(s.next_run, now)) + ')</small>' : '—') +
        (s.next_run && s.state && s.state !== 'ready' ? ' <small>skipped while the server isn\'t ready</small>' : '') + '</td>' +
        '<td>' + esc(s.instances) + '</td><td style="text-align:right"><a class="btn btn-secondary btn-sm" href="#settings/servers">Change…</a></td></tr>';
    }
    h += '</tbody></table><p class="settings-empty">Each server\'s enabled instances are backed up in turn at the hour (the Hub\'s time zone); the 3 newest scheduled archives are kept per instance.</p>';
    return h + '<div data-bk-sched-findings></div></section>';
  }

  // ── archives ──
  function filtered(list, f) {
    return list.filter(b => (!f.instance || b.instance === f.instance) && (!f.reasons.size || f.reasons.has(b.reason)) && (!f.deleted || !b.instance_exists));
  }
  function filtersHtml(list, f) {
    const ids = new Map();
    for (const b of list) ids.set(b.instance, ids.get(b.instance) || b.instance_exists);
    let h = '<div class="inst-row" data-bk-filters><label>Instance <select data-bk-f-instance><option value="">every instance</option>';
    const sorted = [...ids.keys()].sort();
    if (f.instance && !ids.has(f.instance)) sorted.unshift(f.instance);
    for (const id of sorted) {
      h += '<option value="' + esc(id) + '"' + (id === f.instance ? ' selected' : '') + '>' + esc(id) + (ids.has(id) && !ids.get(id) ? ' (deleted)' : '') + '</option>';
    }
    h += '</select></label><label><input type="checkbox" data-bk-f-deleted' + (f.deleted ? ' checked' : '') + '> deleted instances only</label></div>';
    h += '<div class="mkt-chips" data-bk-f-reasons>' + REASONS.map(r => '<button type="button" class="mkt-chip" data-bk-f-reason="' + esc(r) + '" aria-pressed="' + (f.reasons.has(r) ? 'true' : 'false') + '">' + esc(r) + '</button>').join('') + '</div>';
    return h;
  }
  function backupNowHtml(instances) {
    const live = (instances || []).map(i => i.id).sort();
    if (!live.length) return '';
    return '<div class="inst-row" data-bk-now-row><label>Back up an instance <select data-bk-now-pick>' + live.map(id => '<option value="' + esc(id) + '">' + esc(id) + '</option>').join('') +
      '</select></label><button type="button" class="btn btn-primary btn-sm" data-bk-tab-now>Back up now</button>' +
      '<span class="settings-empty">A running instance is stopped while its volumes are copied, then started again.</span></div><div data-bk-tab-result></div>';
  }
  const IN_CORE = {
    offsite: ['ok', 'offsite'], local: ['info', 'local'], 'not yet': ['warn', 'not yet'], unknown: ['info', 'unknown'],
  };
  function rowHtml(b, core, opRunning) {
    const ic = IN_CORE[inCore(b.created_at, core)];
    const rec = opRunning ? opRunning(b.instance) : null;
    const chip = rec && OP_SHORT[rec.op] ? ' <span class="pill info" data-bk-op>' + esc(OP_SHORT[rec.op]) + '…</span> <button type="button" class="btn btn-secondary btn-sm" data-op-show="' + esc(b.instance) + '">Show progress</button>' : '';
    return '<tr data-bk-row="' + esc(b.archive) + '"><td style="white-space:nowrap">' + esc(fmtTime(b.created_at)) + '</td>' +
      '<td><code>' + esc(b.instance) + '</code>' + (b.instance_exists ? '' : ' <span class="pill warn">deleted</span>') + chip + '</td>' +
      '<td>' + esc(b.reason) + '</td><td style="white-space:nowrap">' + esc(fmtSize(b.size)) + '</td>' +
      '<td><span class="pill ' + ic[0] + '" data-bk-incore="' + esc(ic[1]) + '" title="At least once: core and restic retention may have pruned it since.">' + esc(ic[1]) + '</span></td>' +
      '<td><code>' + esc(b.archive) + '</code></td><td style="white-space:nowrap;text-align:right">' +
      (b.instance_exists ? '<button type="button" class="btn btn-secondary btn-sm" data-bk-restore="' + esc(b.archive) + '" data-bk-instance="' + esc(b.instance) + '">Restore here</button> ' : '') +
      '<button type="button" class="btn btn-secondary btn-sm" data-bk-restore-as="' + esc(b.archive) + '" data-bk-template="' + esc(b.template) + '">Restore as new…</button> ' +
      '<button type="button" class="btn btn-danger btn-sm" data-bk-delete="' + esc(b.archive) + '" data-bk-instance="' + esc(b.instance) + '" data-bk-exists="' + (b.instance_exists ? '1' : '') + '">Delete…</button></td></tr>' +
      '<tr data-bk-panel="' + esc(b.archive) + '" hidden><td colspan="7"></td></tr>';
  }
  function tableHtml(s) {
    if (s.listErr) return window.errorBox(s.listErr);
    if (!s.list) return '<p class="settings-empty">Loading…</p>';
    if (!s.list.length) return '<p class="settings-empty" data-bk-empty>No instance backups yet. Back up an app here, on its Backups tab, or turn on scheduled backups.</p>';
    const rows = filtered(s.list, s.f);
    const inst = new Set(rows.map(b => b.instance)).size;
    const size = rows.reduce((a, b) => a + (b.size > 0 ? b.size : 0), 0);
    let h = '<p data-bk-total>' + esc(rows.length + (rows.length === 1 ? ' archive' : ' archives') + ' · ' + fmtSize(size) + ' · ' + inst + (inst === 1 ? ' instance' : ' instances')) + '</p>';
    if (!rows.length) return h + '<p class="settings-empty">No archive matches the filters.</p>';
    h += '<table class="inst-table" data-bk-table><thead><tr><th>Created</th><th>Instance</th><th>Reason</th><th>Size</th><th>In core backup</th><th>Archive</th><th></th></tr></thead><tbody>';
    for (const b of rows) h += rowHtml(b, s.core && !s.coreErr ? s.core : null, s.opts.opRunning);
    return h + '</tbody></table>';
  }
  function archivesHtml(s) {
    return '<section class="inst-section" data-bk-archives><h3>Instance archives</h3>' +
      '<p class="settings-empty">Every archive under the Hub\'s backups directory, deleted instances\' included.</p>' +
      backupNowHtml(s.opts.instances ? s.opts.instances() : []) +
      (s.list && s.list.length ? filtersHtml(s.list, s.f) : '') + '<div data-bk-list>' + tableHtml(s) + '</div></section>';
  }

  function paint() {
    if (!st) return;
    const now = Date.now();
    st.el.innerHTML = coreHtml(st.core, st.coreErr, now) + schedsHtml(st.scheds, st.schedErr, now) + archivesHtml(st);
    findings();
  }
  // Only the list (a filter changed): the filters keep their focus.
  function paintList() {
    const box = st && st.el.querySelector('[data-bk-list]');
    if (box) box.innerHTML = tableHtml(st);
  }

  // The doctor's server_no_recent_backup findings under the schedules.
  async function findings() {
    const box = st && st.el.querySelector('[data-bk-sched-findings]');
    if (!box) return;
    try {
      const r = await window.apiGet('/api/doctor');
      const fs = ((r && r.findings) || []).filter(f => !f.muted && f.kind === 'server_no_recent_backup');
      if (fs && fs.length && box.isConnected) {
        box.innerHTML = '<p><span class="pill warn">Doctor</span> ' + esc(fs.length + (fs.length === 1 ? ' server has' : ' servers have') + ' no recent scheduled backup') +
          ' — <a href="#doctor">open the Doctor</a></p>';
      }
    } catch (_) { /* the Doctor tab says why */ }
  }

  async function load(s) {
    const get = (url, k, ek) => window.apiGet(url).then(v => { s[k] = v; s[ek] = null; }, e => { s[k] = null; s[ek] = e; });
    await Promise.all([get('/api/backups/core', 'core', 'coreErr'), get('/api/backups/schedules', 'scheds', 'schedErr'), get('/api/backups', 'list', 'listErr')]);
    if (st !== s) return;
    paint();
    if (s.opts.core) {
      s.opts.core = false;
      const c = s.el.querySelector('#backups-core');
      if (c && c.scrollIntoView) c.scrollIntoView({ block: 'start' });
    }
  }

  function render(el, opts) {
    opts = opts || {};
    const s = { el, opts, core: null, coreErr: null, scheds: null, schedErr: null, list: null, listErr: null,
      f: { instance: opts.instance || '', reasons: new Set(), deleted: false } };
    st = s;
    paint();
    return load(s);
  }
  function reload() { return st ? load(st) : Promise.resolve(); }

  async function backupNow(btn) {
    const sel = st.el.querySelector('[data-bk-now-pick]');
    const out = st.el.querySelector('[data-bk-tab-result]');
    const id = sel && sel.value;
    if (!id) return;
    btn.disabled = true;
    try {
      const op = await window.runInstanceOp('/api/instances/' + encodeURIComponent(id) + '/backups', 'POST', undefined, id);
      window.showToast('Backup ' + (op.result.archive || '') + ' written', 'success');
      await reload();
    } catch (err) {
      if (!err.shown && out) out.innerHTML = window.errorBox(err);
      btn.disabled = false;
    }
  }

  document.addEventListener('click', e => {
    if (!st || !st.el.contains(e.target)) return;
    let el;
    if ((el = e.target.closest('[data-bk-f-reason]'))) {
      const r = el.dataset.bkFReason;
      if (st.f.reasons.has(r)) st.f.reasons.delete(r); else st.f.reasons.add(r);
      el.setAttribute('aria-pressed', st.f.reasons.has(r) ? 'true' : 'false');
      paintList();
      return;
    }
    if ((el = e.target.closest('[data-bk-tab-now]'))) backupNow(el);
  });
  document.addEventListener('change', e => {
    if (!st || !st.el.contains(e.target)) return;
    if (e.target.matches('[data-bk-f-instance]')) { st.f.instance = e.target.value; paintList(); }
    if (e.target.matches('[data-bk-f-deleted]')) { st.f.deleted = e.target.checked; paintList(); }
  });

  // inCore … rowHtml: the pure parts (webui_backups_test.go).
  window.PortcullisBackups = { render, reload, inCore, filtered, coreHtml, schedsHtml, rowHtml, ago };
})();
