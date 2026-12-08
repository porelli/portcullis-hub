// Database major upgrades on the instance page (contract §11.7
// "db_upgrade", §13.19): the Database card (each declared database
// service's data major, target and state) and the upgrade dialog — the
// preview's plan and steps, the backup choice when the template offers a
// database-only one, the data-check skip only when the databases are big
// enough, and the plan line to type. The start needs a fresh sign-in;
// its progress is the usual operation panel (Stop puts everything back).
// Every value is escaped; no inline handlers.
(function () {
  'use strict';
  const esc = s => window.escapeHtml(String(s == null ? '' : s));

  const STATUS = {
    current: ['ok', 'up to date'],
    fresh: ['info', 'no data yet'],
    pending: ['warn', 'upgrade available'],
    keep: ['warn', 'upgrade needed'],
    newer: ['bad', 'held'],
    no_path: ['bad', 'held'],
    failed: ['bad', 'rollback failed'],
  };

  const ENGINES = { postgres: 'PostgreSQL', mariadb: 'MariaDB', mysql: 'MySQL', mongo: 'MongoDB', elasticsearch: 'Elasticsearch' };
  function engineName(e) { return ENGINES[e] || e; }

  // section is the card (none when the template declares no database).
  function section(inst) {
    const dbs = inst.databases || [];
    if (!dbs.length) return '';
    let h = '<div class="inst-section" data-dbup-section><h4>Database</h4><table class="inst-table"><thead><tr><th>Service</th><th>Engine</th><th>Data</th><th>Template</th><th>State</th></tr></thead><tbody>';
    for (const d of dbs) {
      const st = STATUS[d.status] || ['info', d.status];
      h += '<tr data-dbup-row="' + esc(d.service) + '"><td><code>' + esc(d.service) + '</code></td><td>' + esc(engineName(d.engine)) + '</td>' +
        '<td>' + (d.data_major ? esc(d.data_major) : '—') + '</td><td>' + esc(d.target_major) + '</td>' +
        '<td><span class="pill ' + st[0] + '">' + esc(st[1]) + '</span></td></tr>';
      if (d.reason) h += '<tr><td colspan="5"><small>' + esc(d.reason) + '</small></td></tr>';
    }
    h += '</tbody></table>';
    if (dbs.some(d => d.upgradable)) {
      h += '<div class="inst-row"><button type="button" class="btn btn-primary btn-sm" data-dbup-open>Upgrade the database…</button></div>';
    }
    if (dbs.some(d => d.status === 'failed')) {
      h += '<div class="inst-row" data-dbup-hold><input type="text" data-dbup-hold-id placeholder="type ' + esc(inst.id) + '" autocomplete="off" spellcheck="false">' +
        ' <button type="button" class="btn btn-secondary btn-sm" data-dbup-release>Release the hold</button></div>' +
        '<small>Only once the data is right again (a backup restored): the instance can then start.</small>';
    }
    h += '<div data-dbup-box></div></div>';
    return h;
  }

  // method is how a service is upgraded: pg_upgrade in our helper, or the
  // new server's own upgrade, hop by hop through each image.
  function method(s) {
    if (s.helper) return '(pg_upgrade in <code>' + esc(s.helper.split('@')[0]) + '</code>)';
    const hops = s.hops || [];
    return '(the server\'s own upgrade' + (hops.length > 1 ? ', via ' + hops.slice(0, -1).map(x => esc(x.to)).join(', ') : '') + ')';
  }

  function dialogHtml(p) {
    let h = '<div class="dbup-dialog" data-dbup-dialog>';
    if ((p.refusals || []).length) {
      h += '<div class="op-msg inst-error" data-dbup-refusals>' + p.refusals.map(esc).join('<br>') + '</div>';
    }
    h += '<ul>' + (p.services || []).map(s => '<li><code>' + esc(s.service) + '</code>: ' + esc(engineName(s.engine)) + ' ' + esc(s.from) + ' → ' + esc(s.to) +
      ' <small>' + method(s) + '</small></li>').join('') + '</ul>';
    h += '<p class="public-warn">The app is <strong>down</strong> for the whole upgrade. First a backup is taken and verified (its checksums and a trial start of the old database on a copy): it can\'t be skipped and is kept afterwards. ' +
      'Any failure, or Stop, puts the database back as it was and starts the app on its old database.</p>';
    if ((p.backup_scopes || []).length > 1) {
      h += '<fieldset class="inst-form"><legend>Backup</legend>' +
        '<label><input type="radio" name="dbup-backup" value="instance" checked data-dbup-backup> The whole instance (recommended)</label><br>' +
        '<label><input type="radio" name="dbup-backup" value="database" data-dbup-backup> Only the database volumes (shorter downtime; the app\'s other data isn\'t in this backup)</label></fieldset>';
    }
    if (p.data_check_skippable) {
      h += '<label class="block"><input type="checkbox" data-dbup-skip> Skip the data check (pg_amcheck, CHECK TABLE) before and after: only for very big databases — a corruption would then go unnoticed</label>';
    }
    h += '<ol class="dbup-steps">' + (p.steps || []).map(s => '<li>' + esc(s.label) + '</li>').join('') + '</ol>';
    h += '<label class="block" for="dbup-typed">Type <code data-dbup-typed-want>' + esc(p.typed) + '</code> to confirm</label>' +
      '<input type="text" id="dbup-typed" data-dbup-typed autocomplete="off" spellcheck="false" style="width:100%">' +
      '<div class="inst-row"><button type="button" class="btn btn-danger btn-sm" data-dbup-go disabled>Upgrade now</button>' +
      ' <button type="button" class="btn btn-secondary btn-sm" data-dbup-cancel>Cancel</button></div><div data-dbup-result></div></div>';
    return h;
  }

  async function open(box, inst, reload) {
    box.innerHTML = '<p class="settings-empty">Checking…</p>';
    let p;
    try { p = await window.apiGet('/api/instances/' + encodeURIComponent(inst.id) + '/db-upgrade'); } catch (e) { box.innerHTML = window.errorBox(e); return; }
    box.innerHTML = dialogHtml(p);
    const typed = box.querySelector('[data-dbup-typed]');
    const go = box.querySelector('[data-dbup-go]');
    const blocked = (p.refusals || []).length > 0;
    typed.addEventListener('input', () => { go.disabled = blocked || typed.value.trim() !== p.typed; });
    box.querySelector('[data-dbup-cancel]').addEventListener('click', () => { box.innerHTML = ''; });
    go.addEventListener('click', () => {
      if (go.disabled || go.dataset.busy) return;
      const fa = p.fresh_auth;
      if (!fa || !window.PortcullisFreshAuth) { window.showToast('Fresh sign-in isn\'t available: try again in a moment.', 'error'); return; }
      const scope = box.querySelector('[data-dbup-backup]:checked');
      const skip = box.querySelector('[data-dbup-skip]');
      const body = { plan_hash: p.plan_hash, typed: typed.value.trim(), backup: scope ? scope.value : 'instance', skip_data_check: !!(skip && skip.checked) };
      go.dataset.busy = '1';
      // The fresh sign-in starts from the click (no await before it).
      window.PortcullisFreshAuth.start(fa, {
        ctx: { db_upgrade: inst.id },
        status: (t, warn) => { if (warn) window.showToast(t, 'error'); },
        busy: () => {},
        end: () => { delete go.dataset.busy; },
        proof: async pr => {
          const out = box.querySelector('[data-dbup-result]');
          try {
            const op = await window.runInstanceOp('/api/instances/' + encodeURIComponent(inst.id) + '/db-upgrade', 'POST',
              Object.assign({}, body, { code: pr.code, code_verifier: pr.code_verifier, nonce: pr.nonce }), inst.id);
            window.showToast('Database of ' + inst.id + ' upgraded (backup ' + (op.result.archive || '') + ')', 'success');
            reload();
          } catch (e) {
            if (out && !e.shown) out.innerHTML = window.errorBox(e);
            if (e.shown) reload();
          }
          delete go.dataset.busy;
        },
      });
    });
  }

  function wire(pane, inst, reload) {
    const sec = pane.querySelector('[data-dbup-section]');
    if (!sec) return;
    sec.addEventListener('click', async e => {
      const b = e.target.closest && e.target.closest('[data-dbup-open]');
      if (b && sec.contains(b)) { open(sec.querySelector('[data-dbup-box]'), inst, reload); return; }
      const r = e.target.closest && e.target.closest('[data-dbup-release]');
      if (!r || !sec.contains(r)) return;
      const typed = (sec.querySelector('[data-dbup-hold-id]') || {}).value || '';
      try {
        await window.apiPost('/api/instances/' + encodeURIComponent(inst.id) + '/db-hold/release', { confirm: typed.trim() });
        window.showToast('Hold of ' + inst.id + ' released', 'success');
        reload();
      } catch (err) { window.showToast(err.message || 'Failed', 'error'); }
    });
  }

  window.PortcullisDBUpgrade = { section, wire, dialogHtml };
})();
