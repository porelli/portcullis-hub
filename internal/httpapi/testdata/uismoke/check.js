// The Settings subtabs + Access → SSH access computed-style smoke check (ux3 item 5):
// every visible input, textarea, select and button there must have a
// dark background (no browser-default white or grey), and every link a
// light colour. Run by TestSettingsControlsStyled with the Hub's URL;
// prints a JSON list of the offenders.
const { chromium, webkit } = require('playwright');
// marketplaceBehaviour: what the Marketplace must do in a real browser —
// a search filters (the hostile template's name stays text), the drawer
// opens with focus on its close button, focus survives polls, Esc closes
// it and restores #marketplace with focus back on the card's Details.
async function marketplaceBehaviour(p, evil) {
  const bad = [];
  const say = (ok, what) => { if (!ok) bad.push('marketplace behaviour: ' + what); };
  const total = await p.$$eval('#mkt-root [data-mkt-card]', es => es.length);
  await p.fill('#mkt-root [data-mkt-search]', 'evilapp');
  await p.waitForTimeout(400);
  const hits = await p.$$eval('#mkt-root [data-mkt-card]', es => es.map(e => [e.dataset.mktCard, e.querySelector('.app-name').textContent]));
  say(hits.length === 1 && hits[0][0] === 'evilapp' && hits[0][1] === evil && total > 1, 'search "evilapp" shows ' + JSON.stringify(hits) + ' of ' + total);
  say(await p.$$eval('#mkt-root img, #mkt-root script, #mkt-root b', es => es.length) === 0, 'markup from a manifest field in the list');
  await p.fill('#mkt-root [data-mkt-search]', '');
  await p.waitForTimeout(400);
  say(await p.$$eval('#mkt-root [data-mkt-card]', es => es.length) === total, 'clearing the search doesn\'t show every card');
  // Open from the keyboard.
  const id = await p.$eval('#mkt-root [data-mkt-open]', e => e.dataset.mktOpen);
  await p.focus('#mkt-root [data-mkt-open="' + id + '"]');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(600);
  const opened = await p.evaluate(() => [document.getElementById('mkt-drawer').open, location.hash, document.activeElement && document.activeElement.hasAttribute('data-mkt-close')]);
  say(opened[0] && opened[1] === '#marketplace/' + id && opened[2], 'Enter on Details: ' + JSON.stringify(opened));
  await p.evaluate(() => { window.__focusMark = document.activeElement; });
  await p.waitForTimeout(2500);
  say(await p.evaluate(() => document.activeElement === window.__focusMark && document.getElementById('mkt-drawer').open), 'focus in the drawer lost across polls');
  await p.keyboard.press('Escape');
  await p.waitForTimeout(400);
  const closed = await p.evaluate(() => [document.getElementById('mkt-drawer').open, location.hash, document.activeElement && document.activeElement.getAttribute('data-mkt-open')]);
  say(!closed[0] && closed[1] === '#marketplace' && closed[2] === id, 'Esc: ' + JSON.stringify(closed));
  await p.evaluate(() => { window.__focusMark = document.activeElement; });
  await p.waitForTimeout(2500);
  say(await p.evaluate(() => document.activeElement === window.__focusMark), 'focus on Details lost across polls');
  // The hostile template's drawer: text only, no unsafe link.
  await p.goto(p.url().replace(/#.*$/, '') + '#marketplace/evilapp');
  await p.waitForTimeout(800);
  const d = await p.evaluate(() => { const x = document.getElementById('mkt-drawer'); return [x.open, x.querySelector('h3').textContent, x.querySelectorAll('a[href^="javascript"], a[href^="http:"], img, script, b').length]; });
  say(d[0] && d[1] === evil && d[2] === 0, 'hostile drawer: ' + JSON.stringify(d));
  await p.keyboard.press('Escape');
  return bad;
}

// shareBehaviour: the Usage tab's Share view in a real browser — the
// donuts and legend tables are there, an app name stays text, a slice
// opens from the keyboard (focus on "← All apps"), back returns focus to
// the app's name, the 1 h toggle asks for window=1h, and a server whose
// host has a why shows it instead of donuts.
async function shareBehaviour(p, base) {
  const bad = [];
  const say = (ok, what) => { if (!ok) bad.push('share behaviour: ' + what); };
  const asked = [];
  p.on('request', r => { if (r.url().indexOf('/api/usage?window=') >= 0) asked.push(r.url().replace(/^.*\?/, '')); });
  await p.goto(base + '/#usage/share');
  await p.waitForTimeout(1500);
  const shape = await p.evaluate(() => [document.querySelectorAll('#usage-root svg.share-donut').length, document.querySelectorAll('#usage-root table.share-legend').length,
    document.querySelectorAll('#usage-root .share b').length, (document.querySelector('#usage-root .share') || {}).textContent || '']);
  say(shape[0] >= 5 && shape[1] >= 5 && shape[2] === 0 && shape[3].indexOf('Grafana <b>') >= 0, 'donuts/legends/escaping: ' + JSON.stringify(shape.slice(0, 3)));
  const id = await p.$eval('#usage-root path[data-share-app]', e => e.getAttribute('data-share-app')).catch(() => '');
  say(!!id, 'no focusable app slice');
  if (id) {
    await p.focus('#usage-root path[data-share-app="' + id + '"]');
    // The first Enter selects the slice (its legend row highlighted, the
    // tooltip shown on focus), the second opens the app's containers.
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    const sel = await p.evaluate(i => {
      const s = document.activeElement;
      const card = s && s.closest('[data-share-card]');
      const row = card && [...card.querySelectorAll('tr[data-share-row]')].find(r => r.getAttribute('data-share-row') === 'app:' + i);
      const tip = card && card.querySelector('[data-share-tipbox]');
      return [!!(s && s.classList.contains('share-sel')), !!(row && row.classList.contains('share-sel')), !!(tip && !tip.hidden && tip.textContent.length > 0)];
    }, id);
    say(sel[0] && sel[1] && sel[2], 'Enter on a slice selects it (slice, row, tooltip): ' + JSON.stringify(sel));
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    const drill = await p.evaluate(() => [!!document.querySelector('#usage-root [data-share-back]'), document.activeElement && document.activeElement.hasAttribute('data-share-back')]);
    say(drill[0] && drill[1], 'second Enter on a slice opens the app: ' + JSON.stringify(drill));
    await p.keyboard.press('Enter');
    await p.waitForTimeout(300);
    say(await p.evaluate(i => !document.querySelector('#usage-root [data-share-back]') && document.activeElement && document.activeElement.getAttribute('data-share-app') === i, id), 'back: focus not on the app');
  }
  // axe's aria-hidden-focus, by hand: nothing focusable under aria-hidden.
  const hiddenFocus = await p.evaluate(() => [...document.querySelectorAll('#usage-root [aria-hidden="true"]')]
    .flatMap(h => [h, ...h.querySelectorAll('*')]).filter(n => n.matches('a[href], button, input, select, textarea, [tabindex]') && n.getAttribute('tabindex') !== '-1').length);
  say(hiddenFocus === 0, hiddenFocus + ' focusable element(s) under aria-hidden');
  say(await p.$$eval('#usage-root path[data-share-app]', es => es.every(e => (e.getAttribute('aria-label') || '').length > 0)), 'a slice without an accessible name');
  await p.click('#usage-root [data-share-window="1h"]');
  await p.waitForTimeout(800);
  say(asked.indexOf('window=1h') >= 0 && await p.$eval('#usage-root [data-share-window="1h"]', e => e.getAttribute('aria-pressed')) === 'true', '1 h toggle: ' + JSON.stringify(asked));
  // A reply that crosses the toggle is dropped: last (slow) then 1 h
  // (fast) — the 1 h figures (7 CPUs here) stay, the slow last never
  // lands on them.
  await p.route('**/api/usage?window=*', async r => {
    const w = new URL(r.request().url()).searchParams.get('window');
    const res = await r.fetch();
    const v = await res.json();
    v.window = w;
    if (w === '1h') v.hosts.primary.cpus = 7;
    else await new Promise(ok => setTimeout(ok, 1200));
    await r.fulfill({ response: res, json: v });
  });
  await p.click('#usage-root [data-share-window="last"]');
  await p.waitForTimeout(100);
  await p.click('#usage-root [data-share-window="1h"]');
  await p.waitForTimeout(2500);
  const crossed = await p.evaluate(() => [document.querySelector('#usage-root [data-share-window="1h"]').getAttribute('aria-pressed'), !!document.querySelector('#usage-root [data-share-wait]'),
    (document.querySelector('#usage-root [data-usage-head]') || {}).textContent || '']);
  say(crossed[0] === 'true' && !crossed[1] && crossed[2].indexOf('7 CPUs') >= 0, 'a crossed reply: ' + JSON.stringify(crossed));
  await p.unroute('**/api/usage?window=*');
  if (await p.$('#usage-root [data-share-server]')) {
    await p.selectOption('#usage-root [data-share-server]', 'w1');
    await p.waitForTimeout(300);
    say(await p.evaluate(() => { const w = document.querySelector('#usage-root [data-share-why]'); const caps = [...document.querySelectorAll('#usage-root .share-title')].map(x => x.textContent); return !!w && w.textContent.indexOf('unreachable') >= 0 && caps.indexOf('CPU') < 0 && caps.indexOf('Network') >= 0; }), 'w1 without figures: the reason, no host donuts, the network kept');
    await p.selectOption('#usage-root [data-share-server]', 'primary');
    await p.waitForTimeout(300);
  } else say(false, 'no server picker');
  return bad;
}

// updatesDetailBehaviour: the Updates tab's per-app batch details in a
// real browser (bulk update detail), on fixtures for GET /api/updates and
// the child records: the running app opens on its own from
// updating.steps with no extra request; an ended failed app's record is
// fetched once and its open Output survives two polls; the summary's
// counts; markup in a step detail stays text; Open progress panel opens
// the dialog on that app; once the batch ends, the failed app shows its
// failing step, error and Output, and a 404 record "no longer kept".
async function updatesDetailBehaviour(p, base, engine) {
  const bad = [];
  const say = (ok, what) => { if (!ok) bad.push('updates details (' + engine + '): ' + what); };
  const T0 = new Date(Date.now() - 6 * 60000).toISOString();
  const EVIL = '<img src=x onerror="window.__xss=9">';
  const failedRec = (id, opId) => ({ op: 'update', op_id: opId, ok: false, running: false, actor: 'root', at: new Date().toISOString(), error: 'hook update-check failed', hint: 'check the hook',
    rolled_back: true, output: 'step 1\nstep 2 ' + EVIL, steps: [{ key: 'preflight', label: 'Checking', state: 'done', started_at: T0, ended_at: T0 }, { key: 'verify', label: 'Verifying', state: 'failed', detail: 'exit 1 ' + EVIL }] });
  const runningGrafana = { op_id: '1111111111111111', step: 'Downloading', index: 2, total: 3, started_at: T0, stoppable: true, actor: 'root',
    steps: [{ key: 'preflight', label: 'Checking', state: 'done', started_at: T0, ended_at: T0, detail: EVIL }, { key: 'pull', label: 'Downloading', state: 'running', started_at: T0, percent: 40 }, { key: 'backup', label: 'Backing up', state: 'waiting' }] };
  const inst = (id, extra) => Object.assign({ instance: id, status: 'available', kind: 'patch', mode: 'manual', changes: [] }, extra || {});
  const fixtures = {
    running: { instances: [inst('grafana', { kind: 'minor', updating: runningGrafana }), inst('gitea'), inst('vik', { status: 'failed', failed: { at: T0 } })],
      batch: { op: 'update_batch', op_id: 'aaaaaaaaaaaaaaaa', running: true, actor: 'root', at: T0, steps: [
        { key: 'instance:vik', label: 'Updating vik', state: 'done', started_at: T0, ended_at: T0, detail: 'failed: hook update-check failed', op_id: '3333333333333333' },
        { key: 'instance:grafana', label: 'Updating grafana', state: 'running', started_at: T0, op_id: '1111111111111111' },
        { key: 'instance:gitea', label: 'Updating gitea' }] }, counts: {}, databases: [] },
    ended: { instances: [inst('grafana', { kind: 'minor', status: 'failed', failed: { at: T0 } }), inst('gitea'), inst('vik', { status: 'failed', failed: { at: T0 } })],
      batch: { op: 'update_batch', op_id: 'aaaaaaaaaaaaaaaa', running: false, ok: true, actor: 'root', at: new Date().toISOString(), steps: [
        { key: 'instance:vik', label: 'Updating vik', state: 'done', started_at: T0, ended_at: T0, detail: 'failed: hook update-check failed', op_id: '3333333333333333' },
        { key: 'instance:grafana', label: 'Updating grafana', state: 'done', started_at: T0, detail: 'failed: hook update-check failed', op_id: '1111111111111111' },
        { key: 'instance:gitea', label: 'Updating gitea', state: 'done', started_at: T0, detail: 'failed: x', op_id: '2222222222222222' }] }, counts: {}, databases: [] },
  };
  let phase = 'running';
  const asked = {};
  await p.route(/\/api\/updates$/, r => r.fulfill({ json: fixtures[phase] }));
  await p.route(/\/api\/instances\/[a-z0-9-]+\/op(\?.*)?$/, r => {
    const u = new URL(r.request().url());
    const id = u.pathname.split('/')[3], opId = u.searchParams.get('op_id') || '';
    asked[opId || id] = (asked[opId || id] || 0) + 1;
    if (opId === '2222222222222222') return r.fulfill({ status: 404, body: 'no such operation' });
    if (opId === '3333333333333333') return r.fulfill({ json: failedRec('vik', opId) });
    if (id === 'grafana' && (phase === 'ended' || opId)) return r.fulfill({ json: failedRec('grafana', '1111111111111111') });
    if (id === 'grafana') return r.fulfill({ json: { op: 'update', op_id: '1111111111111111', running: true, stoppable: true, actor: 'root', at: T0, steps: runningGrafana.steps } });
    return r.fulfill({ status: 404, body: 'no record' });
  });
  await p.goto(base + '/#updates');
  await p.waitForTimeout(1500);
  const panel = key => '#updates-root [data-upd-det="' + key + '"]';
  const st = await p.evaluate(sel => { const e = document.querySelector(sel); return e ? [!e.hidden, e.querySelectorAll('.opp-step').length, e.textContent] : null; }, panel('instance:grafana'));
  say(st && st[0] && st[1] === 3 && st[2].indexOf('Open progress panel') >= 0, 'the running app is not open with its 3 steps: ' + JSON.stringify(st));
  say(!asked['1111111111111111'] && !asked.grafana, 'a running row asked for its record: ' + JSON.stringify(asked));
  const sum = await p.$eval('#updates-root [data-upd-batch]', e => e.textContent).catch(() => '');
  say(/Update all — started by root at .* · running \d+ min · 1 of 3 apps done \(0 updated, 1 failed\)/.test(sum), 'summary: ' + sum);
  // vik (failed earlier) is open on its own; open its Output, then two polls.
  say(await p.$eval(panel('instance:vik'), e => !e.hidden && e.textContent.indexOf('Verifying — failed') >= 0).catch(() => false), 'the failed app is not open with its failing step');
  await p.click(panel('instance:vik') + ' details summary');
  await p.waitForTimeout(6800);
  say(await p.$eval(panel('instance:vik') + ' details', e => e.open).catch(() => false), 'the open Output closed across polls');
  say(asked['3333333333333333'] === 1, 'an ended record was not read exactly once: ' + JSON.stringify(asked));
  say(await p.$eval(panel('instance:grafana'), e => !e.hidden).catch(() => false), 'the running app collapsed across polls');
  // gitea (queued): Details from the keyboard opens "waiting for its
  // turn", the focus stays on it (WebKit doesn't focus a clicked button).
  await p.focus('#updates-root [data-upd-det-toggle="instance:gitea"]');
  await p.keyboard.press('Enter');
  await p.waitForTimeout(300);
  say(await p.$eval(panel('instance:gitea'), e => !e.hidden && /Waiting for its turn \(1 app before it\)/.test(e.textContent)).catch(() => false), 'queued row');
  say(await p.$eval('#updates-root [data-upd-det-toggle="instance:gitea"]', e => e.getAttribute('aria-expanded') === 'true' && document.activeElement === e).catch(() => false), 'Details toggle state or focus');
  // Open progress panel: the dialog on grafana.
  await p.click(panel('instance:grafana') + ' [data-upd-open-panel]');
  await p.waitForTimeout(1200);
  const dlg = await p.evaluate(() => { const d = document.getElementById('op-panel'); return [d.open, (d.querySelector('#opp-title') || {}).textContent || '']; });
  say(dlg[0] && /grafana/.test(dlg[1]), 'Open progress panel: ' + JSON.stringify(dlg));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  // The batch ends.
  phase = 'ended';
  await p.waitForTimeout(3800);
  const g = await p.evaluate(sel => { const e = document.querySelector(sel); return e ? [!e.hidden, e.textContent, !!e.querySelector('details summary')] : null; }, panel('instance:grafana'));
  say(g && g[0] && g[1].indexOf('Verifying — failed') >= 0 && g[1].indexOf('hook update-check failed') >= 0 && g[2], 'the ended failed app: ' + JSON.stringify(g));
  const gone = await p.$eval(panel('instance:gitea'), e => e.textContent).catch(() => '');
  say(/no longer keeps this operation/.test(gone), '404 record: ' + gone);
  const sum2 = await p.$eval('#updates-root [data-upd-batch]', e => e.textContent).catch(() => '');
  say(/^Last batch: Update all — started by root at .*, ended .*\. 3 failed\.$/.test(sum2.trim()), 'ended summary: ' + sum2);
  say(await p.$$eval('#updates-root img, #updates-root script', es => es.length) === 0 && !(await p.evaluate(() => window.__xss)), 'markup from a record ran or rendered');
  await p.unroute(/\/api\/updates$/);
  await p.unroute(/\/api\/instances\/[a-z0-9-]+\/op(\?.*)?$/);
  return bad;
}

// backupsBehaviour: the Backups tab in a real browser (design
// 2026-12-18; fixtures _api_backups*.json) — the three sections render,
// markup in an instance's template or a reason stays text, the filters
// narrow the rows, "In core backup" on both sides of the run's start,
// Delete stays disabled until the archive name is typed, Restore opens
// the op panel, and a core error or a list error never blanks the other
// section. name: the browser, for the messages.
async function backupsBehaviour(p, base, name) {
  const bad = [];
  const say = (ok, what) => { if (!ok) bad.push('backups (' + name + '): ' + what); };
  await p.goto(base + '/#backups');
  await p.waitForTimeout(1500);
  const rows = () => p.$$eval('#backups-root tr[data-bk-row]', es => es.map(e => e.getAttribute('data-bk-row')));
  const shape = await p.evaluate(() => [!!document.querySelector('#backups-root [data-bk-core] dl'), document.querySelectorAll('#backups-root tr[data-bk-sched]').length,
    document.querySelectorAll('#backups-root tr[data-bk-row]').length, (document.querySelector('#backups-root [data-bk-total]') || {}).textContent || '',
    document.querySelector('.tab[data-tab="backups"]').classList.contains('active')]);
  say(shape[0] && shape[1] === 2 && shape[2] === 5 && shape[3].indexOf('5 archives') === 0 && shape[3].indexOf('2 instances') > 0 && shape[4], 'sections: ' + JSON.stringify(shape));
  say(await p.$$eval('#backups-root img, #backups-root b, #backups-root i, #backups-root script', es => es.length) === 0, 'markup from a template, a reason or a server name');
  say((await p.textContent('#backups-root')).indexOf('<img src=x') >= 0, 'the hostile reason isn\'t shown as text');
  // In core backup: 02:58:19 is before the run's start (offsite), 02:58:20 is not.
  const ic = await p.$$eval('#backups-root tr[data-bk-row]', es => Object.fromEntries(es.map(e => [e.getAttribute('data-bk-row'), e.querySelector('[data-bk-incore]').getAttribute('data-bk-incore')])));
  say(ic['grafana/20261210T025819Z.tar'] === 'offsite' && ic['grafana/20261210T025820Z.tar'] === 'not yet' && ic['grafana/20261211T000000Z.tar'] === 'not yet' && ic['old-app/20261201T000000Z.tar'] === 'offsite', 'in core: ' + JSON.stringify(ic));
  // Filters: a reason chip, the instance picker, deleted only.
  await p.click('#backups-root [data-bk-f-reason="update"]');
  await p.waitForTimeout(200);
  say(JSON.stringify(await rows()) === '["grafana/20261210T025819Z.tar"]', 'reason update: ' + JSON.stringify(await rows()));
  await p.click('#backups-root [data-bk-f-reason="update"]');
  await p.selectOption('#backups-root [data-bk-f-instance]', 'old-app');
  await p.waitForTimeout(200);
  say((await rows()).length === 2 && (await rows()).every(r => r.indexOf('old-app/') === 0), 'instance old-app: ' + JSON.stringify(await rows()));
  await p.selectOption('#backups-root [data-bk-f-instance]', '');
  await p.check('#backups-root [data-bk-f-deleted]');
  await p.waitForTimeout(200);
  say((await rows()).length === 2, 'deleted only: ' + JSON.stringify(await rows()));
  await p.uncheck('#backups-root [data-bk-f-deleted]');
  await p.waitForTimeout(200);
  // #backups?instance= filters from the start.
  await p.goto(base + '/#backups?instance=grafana');
  await p.waitForTimeout(1200);
  say((await rows()).length === 3 && await p.$eval('#backups-root [data-bk-f-instance]', e => e.value) === 'grafana', '#backups?instance=grafana: ' + JSON.stringify(await rows()));
  // Delete stays disabled until the archive name is typed.
  const arch = 'grafana/20261211T000000Z.tar';
  await p.click('#backups-root [data-bk-delete="' + arch + '"]');
  await p.waitForTimeout(200);
  const del = '#backups-root [data-bk-go-delete="' + arch + '"]';
  say(await p.$eval(del, e => e.disabled), 'Delete enabled before typing');
  await p.fill('#backups-root [data-bk-del-confirm]', 'grafana/20261211T000000Z');
  say(await p.$eval(del, e => e.disabled), 'Delete enabled with a wrong name');
  await p.fill('#backups-root [data-bk-del-confirm]', arch);
  say(!(await p.$eval(del, e => e.disabled)), 'Delete still disabled with the name typed');
  await p.click('#backups-root [data-bk-cancel]');
  // Restore here opens the op panel (the restore and its record faked).
  const posts = [];
  await p.route('**/api/instances/grafana/restore', r => { posts.push(r.request().postData()); r.fulfill({ status: 202, contentType: 'application/json', body: JSON.stringify({ op_id: 'op1', op: 'restore', instance: 'grafana', poll: '/api/instances/grafana/op?op_id=op1' }) }); });
  await p.route('**/api/instances/grafana/op*', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ op: 'restore', op_id: 'op1', running: true, stoppable: true, steps: [{ key: 'backup', label: 'Pre-restore backup', state: 'running' }] }) }));
  await p.click('#backups-root [data-bk-restore="' + arch + '"]');
  await p.waitForTimeout(200);
  await p.click('#backups-root [data-bk-go-same="' + arch + '"]');
  await p.waitForTimeout(1200);
  say(await p.evaluate(() => document.getElementById('op-panel').open) && posts.length === 1 && JSON.parse(posts[0]).archive === arch, 'restore: panel ' + JSON.stringify(posts));
  await p.keyboard.press('Escape');
  await p.waitForTimeout(300);
  await p.unroute('**/api/instances/grafana/restore');
  await p.unroute('**/api/instances/grafana/op*');
  // A core error keeps the list; a list error keeps the core card.
  await p.route('**/api/backups/core', r => r.fulfill({ contentType: 'application/json', body: JSON.stringify({ source: 'textfile', local: null, offsite: null, destination: null, config_reported: false, next_run: null, config_at: null, error: 'backup_local.prom isn\'t valid <b>metrics</b> text' }) }));
  await p.goto(base + '/#backups');
  await p.reload();
  await p.waitForTimeout(1200);
  const ce = await p.evaluate(() => [(document.querySelector('#backups-root [data-bk-core-error]') || {}).textContent || '', document.querySelectorAll('#backups-root tr[data-bk-row]').length,
    [...document.querySelectorAll('#backups-root [data-bk-incore]')].every(e => e.getAttribute('data-bk-incore') === 'unknown')]);
  say(ce[0].indexOf('can\'t be read: backup_local.prom isn\'t valid <b>metrics</b> text') >= 0 && ce[1] === 5 && ce[2], 'core error: ' + JSON.stringify(ce));
  await p.unroute('**/api/backups/core');
  await p.route('**/api/backups', r => r.fulfill({ status: 500, contentType: 'text/plain', body: 'the backups directory can\'t be read' }));
  // The same hash again isn't a navigation: load the page anew.
  await p.reload();
  await p.waitForTimeout(1200);
  const le = await p.evaluate(() => [!!document.querySelector('#backups-root [data-bk-core] dl'), ((document.querySelector('#backups-root [data-bk-archives]') || {}).textContent || '').indexOf('can\'t be read') >= 0,
    document.querySelectorAll('#backups-root tr[data-bk-row]').length]);
  say(le[0] && le[1] && le[2] === 0, 'list error: ' + JSON.stringify(le));
  await p.unroute('**/api/backups');
  // #backups/core lands on the tab with the core card.
  await p.goto(base + '/#backups/core');
  await p.waitForTimeout(1200);
  say(await p.evaluate(() => document.getElementById('tab-backups').classList.contains('active') && !!document.querySelector('#backups-core')), '#backups/core');
  return bad;
}

// liveBehaviour: the Live tab in a real browser (contract §11.13) — the
// sections render, hostile names stay text, the impersonation badge
// shows, an open <details> survives polls, a section's error shows next
// to the others' data, and the poll runs only while the tab is shown and
// the page visible (PORTCULLIS_TEST_POLL_MS: 1 s here).
async function liveBehaviour(p, base) {
  const bad = [];
  const say = (ok, what) => { if (!ok) bad.push('live behaviour: ' + what); };
  let n = 0;
  const onReq = r => { if (/\/api\/live$/.test(r.url())) n++; };
  p.on('request', onReq);
  await p.goto(base + '/#live');
  await p.waitForTimeout(1500);
  const shape = await p.evaluate(() => {
    const r = document.getElementById('live-root');
    const q = s => !!r.querySelector(s);
    return [q('[data-live-strip]'), q('[data-live-imp]'), q('[data-live-people]'), q('[data-live-apps]'), q('[data-live-ops]'), q('[data-live-signins]'),
      r.querySelectorAll('img, b, script').length, (r.querySelector('[data-live-by="root"]') || {}).textContent || '', (r.querySelector('[data-live-imp]') || {}).textContent || ''];
  });
  say(shape.slice(0, 6).every(Boolean), 'a section is missing: ' + JSON.stringify(shape.slice(0, 6)));
  say(shape[6] === 0, shape[6] + ' element(s) from a name');
  say(!(await p.evaluate(() => window.__xss)), 'a name ran script');
  say(shape[7].indexOf('root as carol') >= 0 && shape[8].indexOf('root as carol') >= 0 && shape[8].indexOf('<b onmouseover') >= 0, 'impersonation marks: ' + JSON.stringify(shape.slice(7)));
  await p.click('#live-root details[data-live-details="quiet"] > summary');
  await p.waitForTimeout(2500);
  say(await p.evaluate(() => document.querySelector('#live-root details[data-live-details="quiet"]').open), 'a poll closed Show quiet apps');
  // The focus survives a redraw: a section is redrawn (its data changed)
  // while a button in it has the focus.
  await p.route('**/api/live', async r => {
    const res = await r.fetch();
    const v = await res.json();
    v.ops[0].step = 'Check ' + Date.now();
    await r.fulfill({ response: res, json: v });
  });
  await p.focus('#live-root [data-live-op="grafana-a"]');
  await p.waitForTimeout(2500);
  say(await p.evaluate(() => (document.activeElement || {}).getAttribute && document.activeElement.getAttribute('data-live-op') === 'grafana-a'), 'a redraw lost the focus');
  await p.unroute('**/api/live');
  const texts = await p.evaluate(() => document.getElementById('live-root').textContent);
  say(texts.indexOf('name unavailable') >= 0, 'an unresolved name isn\u2019t "name unavailable"');
  say(texts.indexOf('\u2265 1') >= 0, 'the AI count isn\u2019t a lower bound');
  const shownAt = n;
  await p.waitForTimeout(2500);
  say(n > shownAt, 'no poll while the tab is shown');
  // The page hidden: no poll; shown again: it polls.
  await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(300);
  const hiddenAt = n;
  await p.waitForTimeout(2500);
  say(n === hiddenAt, (n - hiddenAt) + ' poll(s) while the page was hidden');
  await p.evaluate(() => { Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'visible' }); document.dispatchEvent(new Event('visibilitychange')); });
  await p.waitForTimeout(1500);
  say(n > hiddenAt, 'no poll once the page was visible again');
  // One section's source failing: its error, the others kept.
  await p.route('**/api/live', async r => {
    const res = await r.fetch();
    const v = await res.json();
    v.people = { rows: [], sessions: 0, total: -1, truncated: false, error: 'keycloak auth failed: HTTP 503' };
    await r.fulfill({ response: res, json: v });
  });
  await p.waitForTimeout(2000);
  const err = await p.evaluate(() => {
    const r = document.getElementById('live-root');
    return [(r.querySelector('[data-live-sec="people"] [data-live-cant]') || {}).textContent || '', !!r.querySelector('[data-live-signins]'), !!r.querySelector('[data-live-people]'), !!r.querySelector('[data-live-sec="people"] [data-live-empty]')];
  });
  say(err[0].indexOf('keycloak auth failed') >= 0 && err[1] && !err[2] && !err[3], 'a section\'s error: ' + JSON.stringify(err));
  await p.unroute('**/api/live');
  // Another tab shown: the poll stops.
  await p.click('.tab[data-tab="usage"]');
  await p.waitForTimeout(300);
  const leftAt = n;
  await p.waitForTimeout(2500);
  say(n === leftAt, (n - leftAt) + ' poll(s) after leaving the tab');
  p.off('request', onReq);
  return bad;
}

// liveWebKit: liveBehaviour in WebKit too (Playwright's own; skipped when
// it isn't installed, unless PORTCULLIS_UI_SMOKE_WEBKIT=require).
async function liveWebKit(base) {
  let b;
  try {
    b = await webkit.launch(process.env.PLAYWRIGHT_WEBKIT ? { executablePath: process.env.PLAYWRIGHT_WEBKIT } : {});
  } catch (e) {
    if (process.env.PORTCULLIS_UI_SMOKE_WEBKIT === 'require') return ['webkit: ' + e.message.split('\n')[0]];
    return [];
  }
  try {
    const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
    await p.addInitScript(() => { window.PORTCULLIS_TEST_POLL_MS = 1000; });
    const errs = [];
    p.on('pageerror', e => errs.push(String(e)));
    const bad = await liveBehaviour(p, base);
    if (await p.evaluate(() => window.__xss)) bad.push('live: a name ran script');
    return bad.concat(errs.map(e => 'page error: ' + e)).map(x => 'webkit: ' + x);
  } finally {
    await b.close();
  }
}

(async () => {
  const base = process.argv[2];
  const opts = process.env.PLAYWRIGHT_CHROMIUM ? { executablePath: process.env.PLAYWRIGHT_CHROMIUM } : {};
  const b = await chromium.launch(opts);
  const p = await b.newPage({ viewport: { width: 1400, height: 900 } });
  // The instances poll every second (index.html's test hook; 15 s in
  // use), so "focus survives a poll" below is a real poll.
  await p.addInitScript(() => { window.PORTCULLIS_TEST_POLL_MS = 1000; });
  // A hostile template added to the catalog: its fields must stay text.
  const EVIL = '<img src=x onerror="window.__xss=1"> evilapp';
  await p.route('**/api/templates', async r => {
    const res = await r.fetch();
    const list = await res.json();
    list.push({ id: 'evilapp', template: 'evilapp', source: 'community', category_rank: 1000, category_label: '', routerless: false, mail_provider: false,
      logo_url: 'https://evil.invalid/x.svg', manifest: { name: EVIL, description: '<b onmouseover="window.__xss=2">d</b>', icon: '<i>', category: '', tags: ['<script>window.__xss=3</script>'],
        instances: 'single', auth: { method: '<b>m</b>', sso: false, notes: '"onx=1' }, links: { website: 'javascript:window.__xss=4', source: 'http://evil.invalid/' } } });
    await r.fulfill({ response: res, json: list });
  });
  const errs = [];
  p.on('pageerror', e => errs.push(String(e)));
  // audit(name, scope): the visible controls under scope (default: the
  // shown tab).
  const audit = (name, scope) => p.evaluate(([name, scope]) => {
    const bad = [];
    const rgb = c => { const m = c.match(/[\d.]+/g); return m ? m.map(Number) : null; };
    const light = c => { const v = rgb(c); if (!v || (v.length === 4 && v[3] === 0)) return false; return (v[0] + v[1] + v[2]) / 3 > 180; };
    const dark = c => { const v = rgb(c); return v && (v[0] + v[1] + v[2]) / 3 < 110; };
    const sel = ['input', 'textarea', 'select', 'button', 'a'].map(t => scope + ' ' + t).join(', ');
    for (const e of document.querySelectorAll(sel)) {
      if (e.offsetParent === null || ['checkbox', 'radio', 'hidden', 'file'].includes(e.type)) continue;
      const cs = getComputedStyle(e);
      const off = e.tagName === 'A' ? dark(cs.color) : light(cs.backgroundColor) || (e.tagName !== 'BUTTON' && dark(cs.color));
      if (off) bad.push(name + ': ' + e.tagName.toLowerCase() + '.' + e.className + ' "' + (e.textContent || e.placeholder || e.id || '').trim().slice(0, 30) + '" bg=' + cs.backgroundColor + ' color=' + cs.color);
    }
    return bad;
  }, [name, scope || '.tab-content.active']);
  let all = [];
  await p.goto(base + '/#settings');
  await p.waitForTimeout(1500);
  const secs = await p.$$eval('[data-settings-tab]', es => es.map(e => e.dataset.settingsTab));
  if (secs.length !== 8) all.push('settings: ' + secs.length + ' subtabs rendered');
  for (const id of secs) {
    await p.click('[data-settings-tab="' + id + '"]');
    await p.waitForTimeout(1500);
    all = all.concat(await audit('settings-' + id));
  }
  // The Updates tab (its own top tab since 2026-12-12).
  await p.goto(base + '/#updates');
  await p.waitForTimeout(1500);
  if (!(await p.$('#updates-root [data-upd-fleet]'))) all.push('updates: the list did not render');
  all = all.concat(await audit('updates'));
  await p.goto(base + '/#access/ssh');
  await p.waitForTimeout(1500);
  const ids = await p.$$eval('#ssh-root [data-ssh-section]', es => es.map(e => e.dataset.sshSection));
  if (!ids.length) all.push('ssh: no subtabs rendered');
  for (const id of ids) {
    await p.click('#ssh-root [data-ssh-section="' + id + '"]');
    await p.waitForTimeout(800);
    all = all.concat(await audit('ssh-' + id));
  }
  // The Marketplace (Apps' + Add app) and a template's drawer.
  await p.goto(base + '/#marketplace');
  await p.waitForTimeout(1500);
  if (!(await p.$('#mkt-root [data-mkt-card]'))) all.push('marketplace: no cards rendered');
  else {
    await p.click('#mkt-root [data-mkt-toggle="sso"]');
    await p.waitForTimeout(300);
    all = all.concat(await audit('marketplace'));
    await p.click('#mkt-root [data-mkt-toggle="sso"]');
    await p.click('#mkt-root [data-mkt-open]');
    await p.waitForTimeout(800);
    all = all.concat(await audit('mkt-drawer', '#mkt-drawer[open]'));
    await p.keyboard.press('Escape');
    await p.waitForTimeout(300);
    all = all.concat(await marketplaceBehaviour(p, EVIL));
  }
  // The Usage tab's Share view.
  all = all.concat(await shareBehaviour(p, base));
  all = all.concat(await audit('usage-share'));
  // The Updates tab's batch details and the Backups tab (its controls
  // styled too), in Chromium and (when installed) WebKit.
  all = all.concat(await updatesDetailBehaviour(p, base, 'chromium'));
  all = all.concat(await audit('updates-details'));
  all = all.concat(await backupsBehaviour(p, base, 'chromium'));
  await p.goto(base + '/#backups');
  await p.waitForTimeout(1200);
  all = all.concat(await audit('backups'));
  try {
    const wk = await webkit.launch(process.env.PLAYWRIGHT_WEBKIT ? { executablePath: process.env.PLAYWRIGHT_WEBKIT } : {});
    const wp = await wk.newPage({ viewport: { width: 1400, height: 900 } });
    wp.on('pageerror', e => errs.push('webkit: ' + String(e)));
    all = all.concat(await updatesDetailBehaviour(wp, base, 'webkit'));
    all = all.concat(await backupsBehaviour(wp, base, 'webkit'));
    if (await wp.evaluate(() => window.__xss)) all.push('updates or backups (webkit): a hostile field ran script');
    await wk.close();
  } catch (e) {
    if (!/Executable doesn't exist|browserType\.launch/.test(String(e.message))) all.push('updates details / backups (webkit): ' + e.message);
  }
  // The Live tab (its controls styled too), in Chromium and WebKit.
  all = all.concat(await liveBehaviour(p, base));
  await p.goto(base + '/#live');
  await p.waitForTimeout(1500);
  all = all.concat(await audit('live'));
  all = all.concat(await liveWebKit(base));
  all = all.concat(errs.map(e => 'page error: ' + e));
  if (await p.evaluate(() => window.__xss)) all.push('marketplace, updates, backups or live: a hostile field ran script');
  await b.close();
  process.stdout.write(JSON.stringify(all));
})().catch(e => { process.stdout.write(JSON.stringify(['check failed: ' + e.message])); process.exit(0); });
