#!/usr/bin/env node
/**
 * The parity checklist of the Next.js UI rewrite (spec "A parity
 * checklist"): one line per feature of the old UI, generated from it.
 *
 * Usage: node ui/scripts/parity.mjs          writes docs/superpowers/ui-parity.md
 *        node ui/scripts/parity.mjs --check  exits 1 when that file is stale
 *
 * It reads web/*.js and web/*.html (the frozen old UI) for:
 *   hooks      every data-* attribute name, once per file (first line);
 *   values     every literal value of every data-* attribute (data-act="save",
 *              data-tab="apps", data-pick="person", …), once per file, but
 *              for the state / styling attributes in STATE_ATTRS;
 *   ids        every literal id="…" (a dynamic id: its literal prefix);
 *   routes     index.html's ROUTES rows and every /^#…/ hash regex;
 *   confirms   every confirm( / window.confirm( / showConfirm( call;
 *   fresh-auth every PortcullisFreshAuth.start / .cancel call, and every
 *              call site of the function each start call sits in (servers.js
 *              fresh('add'), confirm.js send(…), mail.js act(…), …);
 * and internal/httpapi/webui_*_test.go for every Test function.
 *
 * Each line: `- [ ] <area> | <item> | <old source file:line> | <old test
 * files> | new test: —`. "Old test files" are the webui_* files naming the
 * item (else the ones naming its source file, if at most 5 do; else —). Areas are the plan
 * series' Plans 2–9 (plus Plan 1's shell); a file the tables below don't
 * map goes under Unassigned, never dropped. Lines are generated unticked;
 * a line is ticked only when the new UI has it and a test pins it.
 *
 * The output is sorted (area order, then file, line, item), so the same
 * old UI always gives the same bytes. parity.test.mjs fails when the
 * committed file differs from a fresh run.
 */
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
export const OUT_PATH = join(REPO, 'docs', 'superpowers', 'ui-parity.md');
const TICKS_PATH = join(REPO, 'ui', 'parity-ticks.json');

const SHELL = 'Shell, fresh-auth, old links (Plan 1)';
const UPDATES = 'Updates (Plan 2)';
const APPS = 'Apps, Marketplace, instance pages (Plan 3)';
const BACKUPS = 'Backups (Plan 4)';
const DUL = 'Doctor + Usage + Live (Plan 5)';
const ACCESS = 'Access (Plan 6)';
const SETTINGS = 'Settings (Plan 7)';
const AUDIT = 'Audit + confirm page (Plan 8)';
const PEOPLE = 'people.<domain> (Plan 9)';
const UNASSIGNED = 'Unassigned';

export const AREAS = [SHELL, UPDATES, APPS, BACKUPS, DUL, ACCESS, SETTINGS, AUDIT, PEOPLE, UNASSIGNED];

/**
 * web/ files → area. A string maps the whole file; a list maps sections:
 * [marker, area] pairs, each from the first line containing its marker
 * (searched after the previous one) to the next; the first marker is null
 * (line 1). A marker that isn't found fails the run: fix the table.
 */
const FILES = {
  'updates.js': UPDATES,
  'marketplace.js': APPS,
  'settings.js': APPS, // the instance settings panel
  'dbupgrade.js': APPS,
  'availability.js': APPS,
  'mailprovider.js': APPS,
  'backups.js': BACKUPS,
  'doctor.js': DUL,
  'usage.js': DUL,
  'share.js': DUL,
  'donut.js': DUL,
  'live.js': DUL,
  'access.js': ACCESS,
  'ssh.js': ACCESS,
  'settingsnav.js': SETTINGS,
  'signin.js': SETTINGS,
  'folders.js': SETTINGS,
  'dns.js': SETTINGS,
  'mail.js': SETTINGS,
  'servers.js': SETTINGS,
  'ha.js': SETTINGS,
  'confirm.js': AUDIT,
  'confirm.html': AUDIT,
  'freshauth.js': SHELL,
  'freshauth-callback.js': SHELL,
  'people.html': PEOPLE,
  'mysignin.html': PEOPLE,
  'mysignin.js': PEOPLE,
  'myai.js': PEOPLE,
  'myapps.js': PEOPLE,
  'myssh.js': PEOPLE,
  'vpn.html': PEOPLE,
  'vpn.js': PEOPLE,
  'impersonation.js': PEOPLE,
  'impersonation-stop.html': PEOPLE,
  'directory.js': [
    [null, PEOPLE],
    ['// ── shared top navigation (window.PortcullisNav)', SHELL],
    ['// ── state ──', PEOPLE],
    ['// ── the audit log (the Hub\'s Audit log tab: renderAudit)', AUDIT],
    ['// ── Import review ──', PEOPLE],
  ],
  'index.html': [
    [null, SHELL], // the head, the site bar and the tabs
    ['<!-- Apps: the installed apps and their instances', APPS],
    ['<!-- Updates Tab', UPDATES],
    ['<!-- Backups Tab', BACKUPS],
    ['<!-- Doctor Tab', DUL],
    ['<!-- Access Tab', ACCESS],
    ['<!-- Usage Tab', DUL],
    ['<!-- Audit log Tab', AUDIT],
    ['<!-- The settings panel (loadSettings)', APPS],
    ['<!-- Settings → Sign-in and the instance sign-in pick', SETTINGS],
    ['<!-- Failed lifecycle operation', APPS],
    ['<!-- Settings → AI: add / edit a model provider', SETTINGS],
    ['<!-- Operation progress (contract', APPS],
    ['// ── Tab switching ──', SHELL],
    ['// ── Operation progress panel', APPS],
    ['// ── Domains (contract §12)', SETTINGS],
    ['// ── an instance\'s AI support tab', APPS],
    ['// ── Sources ──', SETTINGS],
    ['// ── VPN (contract §5, §11)', APPS],
  ],
};

/** webui_*_test.go files whose name isn't a web/ file's: their area. */
const TESTS = {
  'webui_ai_test.go': SETTINGS,
  'webui_anyfield_test.go': PEOPLE,
  'webui_apps_test.go': APPS,
  'webui_bypass_test.go': APPS,
  'webui_delete_test.go': APPS,
  'webui_doctorlink_test.go': DUL,
  'webui_drift_test.go': APPS,
  'webui_emailverify_test.go': PEOPLE,
  'webui_filesharing_test.go': PEOPLE,
  'webui_nav_test.go': SHELL,
  'webui_pending_test.go': PEOPLE,
  'webui_people_links_test.go': PEOPLE,
  'webui_picker_test.go': PEOPLE,
  'webui_records_test.go': APPS,
  'webui_setup_test.go': APPS,
  'webui_share_disk_test.go': DUL,
  'webui_totp_test.go': PEOPLE,
  'webui_uismoke_test.go': SETTINGS,
};

/** Route regexes → area, by the hash's first word. */
const ROUTE_WORDS = {
  apps: APPS,
  marketplace: APPS,
  updates: UPDATES,
  backups: BACKUPS,
  doctor: DUL,
  usage: DUL,
  live: DUL,
  access: ACCESS,
  settings: SETTINGS,
  audit: AUDIT,
  people: PEOPLE,
  groups: PEOPLE,
  users: PEOPLE,
  invite: PEOPLE,
};

/**
 * data-* attributes whose literal values are state or styling only: no
 * old-UI script reads them (no dataset.x, getAttribute('data-x') or
 * [data-x…] selector; parity.test.mjs checks it), so nothing dispatches on
 * them. (data-new and data-unused are read by signin.js, data-immutable by
 * index.html's host editor: not here.) Their
 * name still gets its hook line; their values get none. Every other data-*
 * attribute gets one line per literal value (parity.test.mjs fails on an
 * attribute that is neither here nor emitted per value).
 */
export const STATE_ATTRS = new Set([
  'dr-sev', // a drift item's severity: styling (muted)
  'email-state', // a person's email badge: verified | unverified
  'fd-result', // a folder-delete result row: ok | failed (styling)
  'mail-state', // an instance's Mail tab state: none | wired | closed
  'upd-batch-state', // a batch row's state: queued | running
]);

/** A literal data-* value: name, value; the same (escaped) quote on both sides. */
export const DATA_VALUE = /\bdata-([a-z][a-z0-9-]*[a-z0-9])=(\\?)(["'])([^"'\\<>{}$+`\n]+)\2\3/g;

const byName = (a, b) => (a < b ? -1 : a > b ? 1 : 0);

/** The area of each line of a file (index 0 = line 1). */
function lineAreas(file, lines) {
  const map = FILES[file];
  if (map === undefined) return lines.map(() => UNASSIGNED);
  if (typeof map === 'string') return lines.map(() => map);
  const out = new Array(lines.length);
  let from = 0;
  for (let k = 0; k < map.length; k++) {
    const [, area] = map[k];
    const next = map[k + 1];
    let to = lines.length;
    if (next) {
      to = lines.findIndex((l, i) => i > from && l.includes(next[0]));
      if (to < 0) throw new Error(`parity.mjs: ${file} has no section marker ${JSON.stringify(next[0])}`);
    }
    for (let i = from; i < to; i++) out[i] = area;
    from = to;
  }
  return out;
}

/** The argument text of a call whose '(' is at s[open]. */
function callArg(s, open) {
  let depth = 0;
  let quote = '';
  for (let i = open; i < s.length; i++) {
    const c = s[i];
    if (quote) {
      if (c === '\\') i++;
      else if (c === quote) quote = '';
    } else if (c === '"' || c === "'" || c === '`') quote = c;
    else if (c === '(') depth++;
    else if (c === ')' && --depth === 0) return s.slice(open + 1, i);
  }
  return s.slice(open + 1);
}

const cut = (s, n = 80) => {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > n ? t.slice(0, n - 1) + '…' : t;
};

/**
 * Every item of the old UI under `root` (a repo: web/ and
 * internal/httpapi/): {area, kind, item, at, file, line, tests}.
 */
export function collect(root = REPO) {
  const webDir = join(root, 'web');
  const testDir = join(root, 'internal', 'httpapi');
  const webFiles = readdirSync(webDir)
    .filter((f) => /\.(js|html)$/.test(f))
    .sort(byName);
  const testFiles = readdirSync(testDir)
    .filter((f) => /^webui_.*_test\.go$/.test(f))
    .sort(byName);
  const testText = new Map(testFiles.map((f) => [f, readFileSync(join(testDir, f), 'utf8')]));
  const naming = (needles) => {
    const hit = testFiles.filter((f) => needles.some((n) => n.test(testText.get(f))));
    return hit.length ? hit.join(', ') : '';
  };
  const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

  const items = [];
  for (const file of webFiles) {
    const src = readFileSync(join(webDir, file), 'utf8');
    const lines = src.split('\n');
    const areas = lineAreas(file, lines);
    // The fallback: the old tests naming the source file, when it is a
    // specific list (index.html is named by most of them: no fallback).
    const named = naming([new RegExp(`\\b${esc(file)}\\b`)]);
    const fileTests = named.split(', ').length <= 5 ? named : '';
    const add = (kind, item, i, needles, area = areas[i]) => {
      const tests = (needles && naming(needles)) || fileTests || '—';
      items.push({ area, kind, item, at: `web/${file}:${i + 1}`, file: `web/${file}`, line: i + 1, tests });
    };
    const rStart = file === 'index.html' ? lines.findIndex((l) => l.includes('const ROUTES = [')) : -1;
    const rEnd = rStart < 0 ? -1 : lines.findIndex((l, i) => i > rStart && /^\s*\];/.test(l));
    const seenHook = new Set();
    const seenValue = new Set();
    const seenId = new Set();
    // The function each PortcullisFreshAuth.start call sits in (the
    // nearest function statement above it: servers.js fresh(), confirm.js
    // send(), mail.js act(), …): each of its call sites is a line of its own.
    const wrappers = new Set();
    lines.forEach((l, i) => {
      if (!l.includes('PortcullisFreshAuth.start(')) return;
      for (let d = i; d >= 0; d--) {
        const fn = /\bfunction (\w+)\(/.exec(lines[d]);
        if (fn) {
          wrappers.add(fn[1]);
          break;
        }
      }
    });
    const wrapCall = wrappers.size
      ? new RegExp(`(?<![\\w$.])(${[...wrappers].sort(byName).map(esc).join('|')})\\(`, 'g')
      : null;
    lines.forEach((l, i) => {
      for (const m of l.matchAll(/\bdata-([a-z][a-z0-9-]*[a-z0-9])/g)) {
        if (seenHook.has(m[1])) continue;
        seenHook.add(m[1]);
        add('hook', `hook \`data-${m[1]}\``, i, [new RegExp(`data-${esc(m[1])}(?![a-z0-9-])`)]);
      }
      // Every literal value of a data-* attribute but the state ones.
      for (const m of l.matchAll(DATA_VALUE)) {
        const [, name, , , value] = m;
        if (STATE_ATTRS.has(name) || seenValue.has(`${name}=${value}`)) continue;
        seenValue.add(`${name}=${value}`);
        add('value', `value \`data-${name}="${value}"\``, i, [
          new RegExp(`data-${esc(name)}=\\\\?["']${esc(value)}\\\\?["']`),
          new RegExp(`'${esc(value)}'`),
        ]);
      }
      for (const m of l.matchAll(/\bid=\\?["']([A-Za-z][\w-]*)/g)) {
        if (seenId.has(m[1])) continue;
        seenId.add(m[1]);
        add('id', `id \`#${m[1]}\``, i, [new RegExp(`["'#]${esc(m[1])}(?![\\w-])`)]);
      }
      const trimmed = l.trim();
      if (trimmed.startsWith('//') || trimmed.startsWith('*')) return;
      const route = i > rStart && i < rEnd ? /^\s*\[\/(.+?)\/, /.exec(l) : null;
      const hashRe = /\/\^#((?:\\\/|[^/])+)\//.exec(l);
      if (route || hashRe) {
        const re = route && !hashRe ? route[1] : '^#' + hashRe[1];
        const word = /^\^(?:#)?(?:\(\?:)?([a-z]+)/.exec(re.replace(/\\\//g, '/'));
        // The old tests of a route: ROUTES rows are webui_nav_test.go's
        // (hubRoutes); a hash regex, the ones naming its function.
        let needles = [/\bhubRoutes\(/];
        if (!route) {
          const fn = lines
            .slice(Math.max(0, i - 10), i + 1)
            .reverse()
            .map((x) => /\bfunction (\w+)\(/.exec(x))
            .find(Boolean);
          needles = fn ? [new RegExp(`\\b${fn[1]}\\b`)] : null;
        }
        add('route', `route \`/${re}/\``, i, needles, (word && ROUTE_WORDS[word[1]]) || areas[i]);
      }
      for (const m of l.matchAll(/(?<![A-Za-z_$.])(?:window\.)?(confirm|showConfirm)\(/g)) {
        if (/function\s+$/.test(l.slice(0, m.index))) continue;
        const arg = callArg(l, m.index + m[0].length - 1);
        add('confirm', `${m[1]} \`${cut(arg).replace(/`/g, "'")}\``, i, null);
      }
      for (const m of l.matchAll(/PortcullisFreshAuth\.(start|cancel)\(/g)) {
        add('freshauth', `fresh-auth \`PortcullisFreshAuth.${m[1]}\``, i, null);
      }
      for (const m of wrapCall ? l.matchAll(wrapCall) : []) {
        if (/function\s+$/.test(l.slice(0, m.index))) continue;
        const arg = callArg(l, m.index + m[0].length - 1);
        const lit = /(['"])((?:\\.|(?!\1).)*)\1/.exec(arg);
        const first = arg.split(',')[0].trim();
        const shown = lit ? `'${lit[2]}'` : cut(first + (first.length < arg.trim().length ? ', …' : ''), 40).replace(/`/g, "'");
        add('freshauth', `fresh-auth \`${m[1]}(${shown})\` (calls PortcullisFreshAuth.start)`, i, null);
      }
    });
  }
  for (const file of testFiles) {
    const stem = /^webui_(.*)_test\.go$/.exec(file)[1];
    const js = FILES[`${stem}.js`];
    const area = TESTS[file] ?? (typeof js === 'string' ? js : UNASSIGNED);
    testText
      .get(file)
      .split('\n')
      .forEach((l, i) => {
        const m = /^func (Test\w+)\(/.exec(l);
        if (m)
          items.push({
            area,
            kind: 'test',
            item: `test \`${m[1]}\``,
            at: `internal/httpapi/${file}:${i + 1}`,
            file: `internal/httpapi/${file}`,
            line: i + 1,
            tests: file,
          });
      });
  }
  return items;
}

const cell = (s) => s.replace(/\|/g, '\\|');

/** The checklist Markdown of `items` (sorted here: input order is irrelevant). */
export function render(items, ticks = {}, root = REPO) {
  // Load moves
  let moves = {};
  try {
    moves = JSON.parse(readFileSync(join(root, 'ui', 'parity-moves.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }

  // Apply moves: validate, then update items
  const originalItemKeys = new Set(items.map((i) => `${i.area} | ${i.item}`));
  for (const [key, { to, why }] of Object.entries(moves)) {
    if (!originalItemKeys.has(key)) {
      throw new Error(`parity move ${key}: no such checklist line`);
    }
    if (!AREAS.includes(to)) {
      throw new Error(`parity move ${key}: no such area ${to}`);
    }
  }

  const movedItems = items.map((i) => {
    const key = `${i.area} | ${i.item}`;
    const move = moves[key];
    if (move) {
      return { ...i, area: move.to, movedFrom: i.area, movedWhy: move.why };
    }
    return i;
  });

  const sorted = [...movedItems].sort(
    (a, b) =>
      AREAS.indexOf(a.area) - AREAS.indexOf(b.area) ||
      byName(a.file, b.file) ||
      a.line - b.line ||
      byName(a.item, b.item),
  );

  // Validate ticks: check that every tick refers to a known item and that the test exists
  const itemKeys = new Set(sorted.map((i) => `${i.area} | ${i.item}`));
  for (const [key, testRef] of Object.entries(ticks)) {
    if (!itemKeys.has(key)) {
      throw new Error(`parity tick ${key}: no such checklist line`);
    }
    // A plan's placeholder for a test another plan owns ("TODO(controller): …") is never a tick.
    if (/^\s*TODO/.test(testRef)) {
      throw new Error(`parity tick ${key}: ${testRef} is a TODO marker, not a test`);
    }
    const [file, testName] = testRef.split('::');
    if (testName) {
      try {
        const testContent = readFileSync(join(root, file), 'utf8');
        if (!testContent.includes(testName)) {
          throw new Error(`parity tick ${key}: ${testName} not found in ${file}`);
        }
      } catch (err) {
        if (err.code === 'ENOENT') {
          throw new Error(`parity tick ${key}: ${testName} not found in ${file}`);
        }
        throw err;
      }
    }
  }

  const out = [
    '# UI parity checklist (generated)',
    '',
    'Generated by `node ui/scripts/parity.mjs` from the old UI (`web/*.js`, `web/*.html`) and its',
    '`internal/httpapi/webui_*_test.go` tests. Do not edit by hand: regenerate, and',
    '`ui/scripts/parity.test.mjs` fails when this file is stale.',
    '',
    'A line is ticked only when the new UI has the item and a test pins it (the new test',
    'replaces the `—`). Cutover is gated on every line ticked.',
    '',
    'Columns: area | item | old source file:line | old test files | new test.',
    '',
    '| Area | Lines |',
    '|---|---|',
  ];

  // Calculate ticked/total for each area
  const areaStats = {};
  for (const area of AREAS) {
    const areaItems = sorted.filter((i) => i.area === area);
    const ticked = areaItems.filter((i) => ticks[`${i.area} | ${i.item}`]).length;
    areaStats[area] = { total: areaItems.length, ticked };
  }

  for (const area of AREAS) {
    const { total, ticked } = areaStats[area];
    if (total || area !== UNASSIGNED) out.push(`| ${area} | ${ticked} / ${total} |`);
  }
  const totalItems = sorted.length;
  const totalTicked = Object.values(areaStats).reduce((sum, { ticked }) => sum + ticked, 0);
  out.push(`| Total | ${totalTicked} / ${totalItems} |`);

  for (const area of AREAS) {
    const these = sorted.filter((i) => i.area === area);
    if (!these.length) continue;
    out.push('', `## ${area}`, '');
    for (const i of these) {
      const key = `${i.area} | ${i.item}`;
      const tick = ticks[key];
      const checkbox = tick ? '[x]' : '[ ]';
      const test = tick ? tick : '—';
      let testsField = cell(i.tests);
      if (i.movedFrom) {
        testsField += ` | moved from ${i.movedFrom}: ${i.movedWhy}`;
      }
      out.push(`- ${checkbox} ${cell(i.area)} | ${cell(i.item)} | ${i.at} | ${testsField} | new test: ${test}`);
    }
  }
  return out.join('\n') + '\n';
}

export function generate(root = REPO) {
  let ticks = {};
  try {
    ticks = JSON.parse(readFileSync(join(root, 'ui', 'parity-ticks.json'), 'utf8'));
  } catch (err) {
    if (err.code !== 'ENOENT') throw err;
  }
  return render(collect(root), ticks, root);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const md = generate();
  if (process.argv.includes('--check')) {
    let now = '';
    try {
      now = readFileSync(OUT_PATH, 'utf8');
    } catch {
      /* missing: stale */
    }
    if (now !== md) {
      console.error(`${OUT_PATH} is stale: run node ui/scripts/parity.mjs`);
      process.exit(1);
    }
  } else {
    writeFileSync(OUT_PATH, md);
    console.log(`wrote ${OUT_PATH} (${md.split('\n').filter((l) => l.startsWith('- [ ]')).length} lines)`);
  }
}
