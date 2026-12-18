// Portcullis Hub — the Usage tab's Share view (#usage/share): who uses
// how much of each server, as donuts (donut.js) with a legend table.
//
//   PortcullisShare.render(el, {view, storage, server, window, app?, onWindow})
//       view: GET /api/usage?window=<window>; storage: GET
//       /api/usage/storage; server: a hosts key (default primary); app:
//       one app's containers instead of the server's apps; onWindow(w):
//       the admin picked another window (usage.js reads the view again).
//   PortcullisShare.update(view, storage)   new data (the 15 s poll)
//   PortcullisShare.act(kind, value)        what a click does (back, app,
//       window, server); the delegated listeners call it
//
// Donuts: CPU (of the host's CPUs), memory (of its RAM), disk IO (of its
// disk IO), network (of the apps' measured traffic: there's no host-wide
// figure) and one per disk for storage. A figure that isn't measured is
// "not measured" with its reason, never 0; a host with a why (a worker
// unreachable, Kubernetes) shows that text instead of its donuts.
// Accessibility: every slice is a row of the legend table (label, value,
// share), colour is never the only cue; an app's legend name opens its
// containers, its slice (keyboard focusable) selects it, then opens them.
// Hovering or focusing a slice shows a tooltip (name, figure, share) and
// marks its row; clicking a slice or a row selects the pair (others dim).
// Rules: markup only from esc()/num() and the *Html helpers; no inline
// styles (the colours are CSS classes); the HTML is replaced only when it
// changed, and focus is put back on the control with the same key.
(function () {
  'use strict';

  const D = window.PortcullisDonut;
  const esc = D.esc, num = D.num;
  const isNum = v => typeof v === 'number' && isFinite(v);
  const UNITS = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const METRICS = [['cpu', 'CPU'], ['mem', 'Memory'], ['io', 'Disk IO'], ['net', 'Network']];
  const FOCUS_KEYS = ['data-share-app', 'data-share-window', 'data-share-back', 'data-share-server'];

  let st = null; // {el, view, storage, server, window, app, onWindow, html}

  function fmtBytes(n) {
    let v = Number(n), i = 0;
    while (v >= 1024 && i < UNITS.length - 1) { v /= 1024; i++; }
    return (i === 0 ? v.toFixed(0) : v.toFixed(v >= 100 ? 0 : 1)) + ' ' + UNITS[i];
  }
  function fmtVal(v, unit) {
    if (!isNum(v)) return 'not measured';
    if (unit === 'cores') return v.toFixed(2) + ' CPU';
    if (unit === 'bps') return fmtBytes(v) + '/s';
    return fmtBytes(v);
  }
  function fmtPct(v, total) {
    if (!isNum(v) || !(total > 0)) return '';
    const p = (100 * v) / total;
    return p > 0 && p < 1 ? '< 1 %' : p.toFixed(0) + ' %';
  }

  // ── markup ─────────────────────────────────────────────────
  function controlsHtml(view) {
    const hosts = Object.keys(view.hosts || {}).sort((a, b) => (a === 'primary' ? -1 : b === 'primary' ? 1 : a.localeCompare(b)));
    let h = '<div class="share-bar">';
    if (hosts.length > 1) {
      const optsHtml = hosts.map(k => '<option value="' + esc(k) + '"' + (k === st.server ? ' selected' : '') + '>' +
        esc(((view.hosts[k] || {}).name || k) + (k === 'primary' ? ' (primary)' : '')) + '</option>').join('');
      h += '<label class="share-pick">Server <select data-share-server>' + optsHtml + '</select></label>';
    }
    const winHtml = (k, label) => '<button type="button" class="share-win" data-share-window="' + esc(k) + '" aria-pressed="' + (st.window === k ? 'true' : 'false') + '">' + esc(label) + '</button>';
    h += '<span class="share-wins" role="group" aria-label="Window">' + winHtml('last', 'Last sample') + winHtml('1h', '1 h average') + '</span></div>';
    return h;
  }
  // hintOf: a slice's explanation ("" none), with its upper bound.
  function hintOf(s) {
    if (!s.hint) return '';
    return s.hint + (typeof s.upTo === 'number' && isFinite(s.upTo) ? ' (up to ' + fmtBytes(s.upTo) + ')' : '');
  }
  function legendHtml(d) {
    // Largest remainder: the Share column sums to exactly 100 %.
    const pcts = D.shares(d.slices.map(s => s.value), d.total);
    const rowsHtml = d.slices.map((s, i) => {
      const hint = hintOf(s);
      const nameHtml = (s.app ? '<button type="button" class="share-link" data-share-app="' + esc(s.app) + '">' + esc(s.label) + '</button>' : esc(s.label)) +
        (hint ? '<span class="share-hint">' + esc(hint) + '</span>' : '');
      return '<tr data-share-row="' + esc(s.key) + '"><td><span class="share-swatch ' + esc(s.cls) + '" aria-hidden="true"></span>' + nameHtml + '</td><td>' + esc(fmtVal(s.value, d.unit)) + '</td><td>' + esc(pcts[i]) + '</td></tr>';
    });
    for (const m of d.missing) rowsHtml.push('<tr class="share-nm"><td><span class="share-swatch share-none" aria-hidden="true"></span>' + esc(m.label) + '</td><td colspan="2">' + esc(D.nm(m.why)) + '</td></tr>');
    if (!rowsHtml.length) return '';
    return '<table class="share-legend"><thead><tr><th>Who</th><th>Use</th><th>Share</th></tr></thead><tbody>' + rowsHtml.join('') + '</tbody></table>';
  }
  function centerOf(d) {
    if (d.why || !(d.total > 0)) return '';
    const used = d.slices.filter(s => s.key !== 'free').reduce((a, s) => a + s.value, 0);
    return d.slices.some(s => s.key === 'free') ? fmtPct(used, d.total) + ' used' : fmtVal(used, d.unit);
  }
  // cardHtml: tab: the donut's app slices are in the tab order (the first
  // donut only: the legend buttons are every donut's keyboard route).
  // tipped: each slice with its figure as the legend shows it ("1.2 GiB
  // · 30 %", the same largest-remainder share), for the tooltip.
  function tipped(d) {
    const pcts = D.shares(d.slices.map(s => s.value), d.total);
    return d.slices.map((s, i) => {
      const hint = hintOf(s);
      return Object.assign({}, s, { sub: fmtVal(s.value, d.unit) + (pcts[i] ? ' · ' + pcts[i] : '') + (hint ? ' — ' + hint : '') });
    });
  }
  // The tooltip is filled with textContent only (tipShow), hidden until a
  // slice is hovered or focused; aria-hidden: each slice's aria-label
  // already says the same.
  const TIP_HTML = '<div class="share-tip" data-share-tipbox hidden aria-hidden="true"><strong></strong><span></span></div>';
  function cardHtml(title, d, tab) {
    const whyHtml = d.why ? '<p class="share-cap usage-nm">' + esc(D.nm(d.why)) + '</p>' : '';
    const noteHtml = d.note ? '<p class="share-cap share-note">' + esc(d.note) + '</p>' : '';
    const tipHtml = d.tip ? '<p class="share-cap share-reclaim" data-share-reclaim>' + esc(d.tip) + '</p>' : '';
    return '<figure class="share-card" data-share-card="' + esc(title) + '"><figcaption class="share-title">' + esc(title) + '</figcaption>' +
      '<div class="share-donut-wrap">' + D.svg(tipped(d), { size: 160, hole: 0.62, total: d.total, why: d.why, center: centerOf(d), label: title + ' donut', tab: !!tab }) + TIP_HTML + '</div>' +
      (d.caption ? '<p class="share-cap">' + esc(d.caption) + '</p>' : '') + whyHtml + noteHtml + legendHtml(d) + tipHtml + '</figure>';
  }
  // diskTitle: a disk by its role (contract §11.11 "Disk roles").
  function diskTitle(k, view) {
    const where = k.path ? ' (' + k.path + ')' : '';
    let name;
    switch (k.role) {
      case 'docker_data':
        name = st.server !== 'primary' ? 'Engine data' : (view.engine && view.engine.runtime === 'podman' ? 'Podman data' : 'Docker data');
        break;
      case 'folder_root': name = 'Shared folders'; break;
      case 'agent_data': name = 'Portcullis data'; break;
      default: name = 'Disk ' + (k.device || k.dev);
    }
    return name + where + ' · ' + fmtBytes(k.total_bytes);
  }
  function storageHtml(view, storage) {
    const ds = D.disks(storage, st.server);
    let h = '<h4 class="share-h">Storage</h4>';
    if (!ds.length) return h + '<p class="usage-sub">Storage is not measured yet on this server (Storage → Measure now).</p>';
    const disksHtml = ds.map(k => cardHtml(diskTitle(k, view), D.slices(view, 'storage', st.server, { storage, dev: k.dev }), false)).join('');
    return h + '<div class="share-grid">' + disksHtml + '</div>';
  }
  function serverHtml(view, storage) {
    const host = (view.hosts || {})[st.server];
    if (!host) return '<p class="settings-empty">No figures for this server.</p>';
    if (host.why) {
      // No host figures (an unreachable worker, Kubernetes, the first
      // sweep): the reason instead of the host donuts; the network and
      // the disks don't need them.
      return '<p class="usage-warn" data-share-why>' + esc(host.why) + '</p><p class="usage-sub">CPU, memory and disk IO shares need the host\'s figures; the apps\' own are under By app and By container.</p>' +
        '<div class="share-grid">' + cardHtml('Network', D.slices(view, 'net', st.server, {}), true) + '</div>' + storageHtml(view, storage);
    }
    const cardsHtml = METRICS.map(([m, label], i) => cardHtml(label, D.slices(view, m, st.server, {}), i === 0)).join('');
    return '<div class="share-grid">' + cardsHtml + '</div>' + storageHtml(view, storage);
  }
  function appHtml(view, storage) {
    const g = (view.apps || []).find(x => x.instance === st.app);
    if (!g) return '<p class="settings-empty">This app has no figures any more.</p>';
    let h = '<div class="share-bar"><button type="button" class="btn btn-sm" data-share-back>← All apps</button> <strong class="share-app">' + esc(g.name || g.instance) + '</strong> <span class="usage-sub">by container</span></div>';
    const cardsHtml = METRICS.map(([m, label]) => cardHtml(label, D.drill(view, st.app, m, {}), false)).join('') + cardHtml('Storage', D.drill(view, st.app, 'storage', { storage }), false);
    h += '<div class="share-grid">' + cardsHtml + '</div>';
    return h;
  }
  function pageHtml() {
    const view = st.view || {}, storage = st.storage || {};
    if (!(view.hosts || {})[st.server]) st.server = 'primary';
    // Another window asked for and not read yet: the old figures stay,
    // dimmed, with the reason.
    const waitHtml = st.wait ? '<p class="usage-sub" role="status" data-share-wait>Reading the ' + esc(st.window === '1h' ? '1 h average' : 'last sample') + '…</p>' : '';
    return '<div class="share' + (st.wait ? ' share-wait' : '') + '" data-share>' + controlsHtml(view) + waitHtml + (st.app ? appHtml(view, storage) : serverHtml(view, storage)) + '</div>';
  }

  // ── drawing (only when the markup changed; focus kept) ─────
  function focusKey() {
    const a = document.activeElement;
    if (!a || !st || !st.el.contains(a) || !a.getAttribute) return null;
    for (const k of FOCUS_KEYS) if (a.getAttribute(k) != null) return [k, a.getAttribute(k), a.tagName];
    return null;
  }
  function draw() {
    if (!st) return;
    const html = pageHtml();
    if (html === st.html) return;
    const key = focusKey();
    st.el.innerHTML = html;
    st.html = html;
    applySel();
    if (key && st.el.querySelectorAll) {
      for (const n of st.el.querySelectorAll('[' + key[0] + ']')) {
        if (n.getAttribute(key[0]) === key[1] && n.tagName === key[2]) { n.focus(); break; }
      }
    }
  }

  // ── tooltip and selection ──────────────────────────────────
  // A slice and its legend row share a key inside one card (the donut's
  // title): hovering or focusing a slice shows its tooltip and marks its
  // row; a click on a slice or a row selects that pair (the others dim),
  // the same click again clears it. st.sel survives redraws.
  function byAttr(root, sel, attr, val) {
    for (const n of root.querySelectorAll(sel)) if (n.getAttribute(attr) === val) return n;
    return null;
  }
  function cardOf(n) { return n && n.closest ? n.closest('[data-share-card]') : null; }
  function applySel() {
    if (!st || !st.el.querySelectorAll) return;
    for (const c of st.el.querySelectorAll('[data-share-card]')) {
      for (const n of c.querySelectorAll('.share-sel')) n.classList.remove('share-sel');
      const svgEl = c.querySelector('svg');
      const on = st.sel && c.getAttribute('data-share-card') === st.sel.card;
      const slice = on ? byAttr(c, 'path[data-share-key]', 'data-share-key', st.sel.key) : null;
      const row = on ? byAttr(c, 'tr[data-share-row]', 'data-share-row', st.sel.key) : null;
      if (slice) slice.classList.add('share-sel');
      if (row) row.classList.add('share-sel');
      if (svgEl) svgEl.classList.toggle('share-has-sel', !!slice);
    }
  }
  function select(card, key) {
    const name = card.getAttribute('data-share-card');
    st.sel = st.sel && st.sel.card === name && st.sel.key === key ? null : { card: name, key };
    applySel();
    const row = st.sel ? byAttr(card, 'tr[data-share-row]', 'data-share-row', key) : null;
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }
  function tipShow(slice) {
    const card = cardOf(slice);
    const box = card && card.querySelector('[data-share-tipbox]');
    if (!box) return;
    box.firstChild.textContent = slice.getAttribute('data-share-tip') || '';
    box.lastChild.textContent = slice.getAttribute('data-share-sub') || '';
    box.className = 'share-tip share-tip-' + (slice.getAttribute('data-share-side') || 'top');
    box.hidden = false;
    for (const n of card.querySelectorAll('.share-hot')) n.classList.remove('share-hot');
    const row = byAttr(card, 'tr[data-share-row]', 'data-share-row', slice.getAttribute('data-share-key'));
    if (row) row.classList.add('share-hot');
  }
  function tipHide(card) {
    if (!card) return;
    const box = card.querySelector('[data-share-tipbox]');
    if (box) box.hidden = true;
    for (const n of card.querySelectorAll('.share-hot')) n.classList.remove('share-hot');
  }
  // sliceAct: a click (or Enter / Space) on a slice selects it; on an
  // app's slice already selected it opens the app's containers.
  function sliceAct(n) {
    const card = cardOf(n);
    if (!card) return;
    const key = n.getAttribute('data-share-key');
    const app = n.getAttribute('data-share-app');
    if (app && st.sel && st.sel.card === card.getAttribute('data-share-card') && st.sel.key === key) { act('app', app); return; }
    select(card, key);
  }

  function act(kind, value) {
    if (!st) return;
    const was = st.app;
    if (kind !== 'window') st.sel = null;
    if (kind === 'back') st.app = '';
    else if (kind === 'app') st.app = String(value || '');
    else if (kind === 'server') { st.server = String(value || 'primary'); st.app = ''; }
    else if (kind === 'window' && (value === 'last' || value === '1h') && value !== st.window) {
      st.window = value;
      st.wait = !!st.view && st.view.window !== value;
      if (st.onWindow) st.onWindow(value);
    }
    draw();
    if (st.onState) st.onState({ server: st.server, window: st.window, app: st.app });
    // Keyboard users land on the next thing to do: "← All apps" in an
    // app, that app's name in the legend on the way back.
    if (st.el.querySelector) {
      const n = kind === 'app' ? st.el.querySelector('[data-share-back]') : kind === 'back' && was ? st.el.querySelector('button[data-share-app="' + cssEsc(was) + '"]') : null;
      if (n) n.focus();
    }
  }
  function cssEsc(v) { return window.CSS && CSS.escape ? CSS.escape(v) : String(v).replace(/[^a-z0-9-]/gi, ''); }

  function bind(el) {
    if (el.dataset.shareBound) return;
    el.dataset.shareBound = '1';
    el.addEventListener('click', e => {
      const t = e.target;
      if (!t.closest) return;
      let n;
      if ((n = t.closest('[data-share-back]'))) act('back');
      else if ((n = t.closest('path[data-share-key]'))) sliceAct(n);
      else if ((n = t.closest('[data-share-app]'))) act('app', n.getAttribute('data-share-app'));
      else if ((n = t.closest('[data-share-window]'))) act('window', n.getAttribute('data-share-window'));
      else if ((n = t.closest('tr[data-share-row]')) && cardOf(n)) select(cardOf(n), n.getAttribute('data-share-row'));
    });
    el.addEventListener('keydown', e => {
      if (e.key !== 'Enter' && e.key !== ' ') return;
      const n = e.target.closest && e.target.closest('path[data-share-key]');
      // A slice (an SVG path) isn't a button: Enter and Space act on it.
      if (n) { e.preventDefault(); sliceAct(n); }
    });
    const sliceOf = t => (t && t.closest ? t.closest('path[data-share-key]') : null);
    el.addEventListener('mouseover', e => { const n = sliceOf(e.target); if (n) tipShow(n); });
    el.addEventListener('mouseout', e => {
      const n = sliceOf(e.target);
      // Kept only for keyboard focus (WebKit focuses a clicked slice too).
      const kbd = !!n && document.activeElement === n && !!n.matches && n.matches(':focus-visible');
      if (n && sliceOf(e.relatedTarget) !== n && !kbd) tipHide(cardOf(n));
    });
    el.addEventListener('focusin', e => { const n = sliceOf(e.target); if (n) tipShow(n); });
    el.addEventListener('focusout', e => { const n = sliceOf(e.target); if (n) tipHide(cardOf(n)); });
    el.addEventListener('change', e => {
      if (e.target.hasAttribute && e.target.hasAttribute('data-share-server')) act('server', e.target.value);
    });
  }

  function render(el, o) {
    const same = st && st.el === el;
    st = {
      el, view: o.view, storage: o.storage, server: o.server || (same ? st.server : 'primary'), window: o.window || 'last',
      app: o.app != null ? o.app : (same ? st.app : ''), onWindow: o.onWindow, onState: o.onState, html: same ? st.html : null, wait: false, sel: same ? st.sel : null,
    };
    if (el.dataset) bind(el);
    draw();
  }
  // update: new data; a view of another window than the one picked (a
  // reply that crossed the toggle) is dropped.
  function update(view, storage) {
    if (!st) return;
    if (view && view.window && view.window !== st.window) return;
    st.view = view;
    st.wait = false;
    if (storage !== undefined) st.storage = storage;
    draw();
  }

  window.PortcullisShare = { render, update, act, state: () => st && { server: st.server, window: st.window, app: st.app } };
})();
