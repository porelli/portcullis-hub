// App updates (contract §11.12, §11.7 "update"): the instance page's
// Updates card (what it runs, the update available and what it changes,
// its mode, Update now, Resume after a failure) and Settings → Updates
// (the maintenance window and the security delay, the fleet list, Check
// for updates, Update all minors and the batch's progress and Stop). An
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

  // ── Settings → Updates ────────────────────────────────────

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
  function batchCell(b, s) {
    if (!s) return '';
    if (s.state === 'running') return ' <span class="pill warn" data-upd-batch-state="running">updating…</span>';
    if (!s.state && b.running) return ' <span class="pill info" data-upd-batch-state="queued">queued</span>';
    if (!s.detail) return '';
    // A failed or skipped app's step ends "done" too: its detail says so.
    const bad = s.state === 'failed' || /^(failed|skipped|not started)/.test(String(s.detail));
    return '<br><small class="upd-batch-detail' + (bad ? ' bad' : '') + '" data-upd-batch-state="' + esc(s.state || 'done') + '">' + esc(s.detail) + '</small>';
  }

  function fleetHtml(l, set) {
    let h = '<div class="inst-section"><h4>Maintenance window</h4><p><small>Automatic updates run in this window of the server\'s time, one app at a time, each backed up first and rolled back on failure.</small></p>' +
      '<div class="inst-form inst-row"><label for="upd-win-start">From</label> <input type="text" id="upd-win-start" data-upd-win-start value="' + esc(set.window_start) + '" size="5" maxlength="5" spellcheck="false">' +
      ' <label for="upd-win-end">to</label> <input type="text" id="upd-win-end" data-upd-win-end value="' + esc(set.window_end) + '" size="5" maxlength="5" spellcheck="false">' +
      ' <label for="upd-sec-days">security delay (days)</label> <input type="number" id="upd-sec-days" data-upd-sec-days min="1" max="90" value="' + esc(set.security_days) + '" style="width:5rem">' +
      ' <button type="button" class="btn btn-primary btn-sm" data-upd-settings-save>Save</button></div></div>';
    const items = l.instances || [];
    const offer = items.some(u => u.status === 'available' && (u.kind === 'patch' || u.kind === 'minor') && !u.failed);
    const b = l.batch;
    const running = !!(b && b.running);
    const bySteps = batchSteps(b);
    h += '<div class="inst-section" data-upd-fleet><h4>Updates</h4><div class="inst-row">' +
      '<button type="button" class="btn btn-secondary btn-sm" data-upd-check>Check for updates</button> ' +
      '<button type="button" class="btn btn-primary btn-sm" data-upd-all' + (offer ? '' : ' disabled') + '>Update all minors</button>' +
      (running ? ' <button type="button" class="btn btn-secondary btn-sm" data-upd-batch-stop data-op="' + esc(b.op_id) + '">Stop after the current app</button>' : '') + '</div>';
    if (b && (b.steps || []).length) {
      const steps = b.steps || [];
      const done = steps.filter(s => s.state && s.state !== 'running').length;
      h += '<p data-upd-batch><small>' + (running ? 'Updating: ' + done + ' of ' + steps.length + ' apps done.' : 'Last batch: ' + steps.length + ' apps, the outcome of each in its row.') + '</small></p>';
    }
    if (l.last_sync && l.last_sync.finished_at) h += '<p><small>Templates last checked ' + esc(new Date(l.last_sync.finished_at).toLocaleString()) + '.</small></p>';
    if (!items.length) {
      h += '<p class="settings-empty">No instances.</p>';
    } else {
      h += '<table class="inst-table"><thead><tr><th>Instance</th><th>Status</th><th>Kind</th><th>Changes</th><th>Mode</th></tr></thead><tbody>';
      for (const u of items) {
        const ch = (u.changes || []).map(c => esc(c.service) + ' ' + esc(tagOf(c.from).split(':').pop() || '—') + ' → ' + esc(tagOf(c.to).split(':').pop() || '—')).join('<br>');
        // The mail provider shows like any other app; only where its
        // update is applied differs.
        const st = u.status === 'mail' ? pill(STATUS, u.mail_held ? 'available' : 'current') + '<br><small class="upd-mail-note">applied in its Mail tab</small>' : pill(STATUS, u.status);
        h += '<tr data-upd-row="' + esc(u.instance) + '"><td><a class="group-link" href="#apps/' + esc(enc(u.instance)) + '">' + esc(u.instance) + '</a></td>' +
          '<td>' + st + (u.security && u.security.overdue ? ' <span class="pill bad">security</span>' : '') + batchCell(b || {}, bySteps.get(u.instance)) + '</td>' +
          '<td>' + (u.kind && u.status !== 'current' ? pill(KIND, u.kind, u.kind) : '') + '</td><td><small>' + ch + '</small></td>' +
          '<td><small>' + esc(u.mode) + (u.automatic ? ' (in the window)' : '') + '</small></td></tr>';
        bySteps.delete(u.instance);
      }
      h += '</tbody></table>';
    }
    // Steps of instances no longer listed (deleted meanwhile).
    const rest = [...bySteps.values()].concat(((b && b.steps) || []).filter(s => !String(s.key || '').startsWith('instance:')));
    if (rest.length) h += '<ul class="upd-batch-rest">' + rest.map(s => '<li>' + esc(s.label) + (s.detail ? ' — <small>' + esc(s.detail) + '</small>' : '') + '</li>').join('') + '</ul>';
    return h + '</div>';
  }

  let pollTimer = null;

  async function renderFleet(root) {
    if (!root) return;
    if (pollTimer) { clearTimeout(pollTimer); pollTimer = null; }
    let l, set;
    try {
      [l, set] = await Promise.all([window.apiGet('/api/updates'), window.apiGet('/api/settings/updates')]);
    } catch (e) { root.innerHTML = window.errorBox(e); return; }
    root.innerHTML = fleetHtml(l, set);
    if (l.batch && l.batch.running) pollTimer = setTimeout(() => { if (document.body.contains(root)) renderFleet(root); }, 3000);
    if (root.dataset.wired) return;
    root.dataset.wired = '1';
    root.addEventListener('click', async e => {
      const t = e.target.closest && e.target.closest('button');
      if (!t || !root.contains(t) || t.dataset.busy) return;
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

  window.PortcullisUpdates = { section, wire, cardHtml, fleetHtml, render: renderFleet };
})();
