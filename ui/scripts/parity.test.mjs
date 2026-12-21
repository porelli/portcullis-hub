import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AREAS, collect, render, generate, OUT_PATH } from './parity.mjs';

const LINE = /^- \[ \] [^|]+ \| .+ \| [^|]+:\d+ \| [^|]+ \| new test: —$/;

let dirs = [];
afterEach(() => {
  for (const d of dirs) rmSync(d, { recursive: true, force: true });
  dirs = [];
});

/** A fake repo: web/ and internal/httpapi/ with the given files. */
function fixture(web, tests = {}) {
  const root = mkdtempSync(join(tmpdir(), 'parity-'));
  dirs.push(root);
  mkdirSync(join(root, 'web'));
  mkdirSync(join(root, 'internal', 'httpapi'), { recursive: true });
  for (const [f, s] of Object.entries(web)) writeFileSync(join(root, 'web', f), s);
  for (const [f, s] of Object.entries(tests)) writeFileSync(join(root, 'internal', 'httpapi', f), s);
  return root;
}

const UPDATES = [
  "// updates.js",
  "function x() {",
  "  return '<button data-upd-act=\"now\" id=\"upd-now\">Update now</button>';",
  "  if (!confirm('Update ' + id + ' now?')) return;",
  "  window.PortcullisFreshAuth.start(fa, {});",
  "}",
].join('\n');

describe('parity.mjs', () => {
  it('collects hooks, ids, confirms and fresh-auth calls with file:line, and the old tests naming them', () => {
    const root = fixture(
      { 'updates.js': UPDATES },
      { 'webui_updates_test.go': 'package httpapi\n\nfunc TestUpdateNow(t *testing.T) {\n\t_ = "data-upd-act"\n}\n' },
    );
    const items = collect(root);
    const by = (kind) => items.filter((i) => i.kind === kind).map((i) => `${i.area} | ${i.item} | ${i.at} | ${i.tests}`);
    expect(by('hook')).toEqual(['Updates (Plan 2) | hook `data-upd-act` | web/updates.js:3 | webui_updates_test.go']);
    expect(by('id')).toEqual(['Updates (Plan 2) | id `#upd-now` | web/updates.js:3 | —']);
    expect(by('confirm')).toEqual(["Updates (Plan 2) | confirm `'Update ' + id + ' now?'` | web/updates.js:4 | —"]);
    expect(by('freshauth')).toEqual(['Updates (Plan 2) | fresh-auth `PortcullisFreshAuth.start` | web/updates.js:5 | —']);
    expect(by('test')).toEqual([
      'Updates (Plan 2) | test `TestUpdateNow` | internal/httpapi/webui_updates_test.go:3 | webui_updates_test.go',
    ]);
  });

  it('one line per literal value of a dispatch attribute, and per call site of a fresh-auth wrapper', () => {
    const src = [
      "const a = '<button data-act=\"save\">S</button><button data-act=\"delete\">D</button>';",
      "const b = '<button data-act=\"save\">again</button><i data-srv-iact=\"lift\"></i><i data-state=\"on\"></i>';",
      'function fresh(what, send) {',
      '  window.PortcullisFreshAuth.start(fa, {});',
      '}',
      "fresh('add', p => 1);",
      "fresh('undo', p => 2);",
      'fresh(action, p => 3);',
    ].join('\n');
    const items = collect(fixture({ 'servers.js': src }));
    expect(items.filter((i) => i.kind === 'action').map((i) => `${i.item} ${i.at}`)).toEqual([
      'action `data-act="save"` web/servers.js:1',
      'action `data-act="delete"` web/servers.js:1',
      'action `data-srv-iact="lift"` web/servers.js:2',
    ]);
    expect(items.filter((i) => i.kind === 'freshauth').map((i) => `${i.item} ${i.at}`)).toEqual([
      'fresh-auth `PortcullisFreshAuth.start` web/servers.js:4',
      "fresh-auth `fresh('add')` (wraps PortcullisFreshAuth.start) web/servers.js:6",
      "fresh-auth `fresh('undo')` (wraps PortcullisFreshAuth.start) web/servers.js:7",
      'fresh-auth `fresh(action, …)` (wraps PortcullisFreshAuth.start) web/servers.js:8',
    ]);
  });

  it('a file it cannot map goes under Unassigned, never dropped', () => {
    const root = fixture({ 'brandnew.js': "const a = '<i data-new-thing></i>';\n" }, { 'webui_brandnew_test.go': 'func TestNew(t *testing.T) {}\n' });
    const md = render(collect(root));
    expect(md).toContain('## Unassigned');
    expect(md).toContain('- [ ] Unassigned | hook `data-new-thing` | web/brandnew.js:1 | — | new test: —');
    expect(md).toContain('- [ ] Unassigned | test `TestNew` | internal/httpapi/webui_brandnew_test.go:1 | webui_brandnew_test.go | new test: —');
  });

  it('every line is unticked and in the checklist format; output is sorted and byte-stable', () => {
    const root = fixture({ 'updates.js': UPDATES, 'backups.js': "x('<a data-bk-x>');\nx('<a data-bk-a>');\n" });
    const a = render(collect(root));
    const b = render(collect(root).reverse());
    expect(b).toBe(a);
    const lines = a.split('\n').filter((l) => l.startsWith('- ['));
    expect(lines.length).toBeGreaterThan(0);
    for (const l of lines) expect(l).toMatch(LINE);
    expect(a).not.toMatch(/- \[x\]/i);
    // Areas in plan order; within one, by file and line.
    expect(a.indexOf('## Updates (Plan 2)')).toBeLessThan(a.indexOf('## Backups (Plan 4)'));
    expect(a.indexOf('`data-bk-x`')).toBeLessThan(a.indexOf('`data-bk-a`'));
  });

  it('a | in an item cannot break the columns', () => {
    const root = fixture({ 'updates.js': "if (!confirm('a | b')) return;\n" });
    const line = render(collect(root)).split('\n').find((l) => l.startsWith('- [') && l.includes('confirm'));
    expect(line).toContain('a \\| b');
  });

  it('names Plans 2–9 areas (from the plan series), Unassigned last', () => {
    expect(AREAS.slice(-1)).toEqual(['Unassigned']);
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9]) expect(AREAS.some((a) => a.includes(`(Plan ${n})`)), `Plan ${n}`).toBe(true);
  });

  it('the committed docs/superpowers/ui-parity.md is what the old UI generates now (regenerate: node ui/scripts/parity.mjs)', () => {
    expect(readFileSync(OUT_PATH, 'utf8')).toBe(generate());
  });

  it('the real old UI yields every kind, nothing Unassigned, and every webui_* test file', () => {
    const items = collect();
    for (const k of ['hook', 'action', 'id', 'route', 'confirm', 'freshauth', 'test']) expect(items.some((i) => i.kind === k), k).toBe(true);
    expect(items.filter((i) => i.area === 'Unassigned').map((i) => i.at)).toEqual([]);
    expect(new Set(items.filter((i) => i.kind === 'test').map((i) => i.tests)).size).toBe(39);
    // The review's examples: each dispatch value and wrapped fresh-auth use is a line.
    const at = (k, s) => items.filter((i) => i.kind === k && i.item.includes(s)).length;
    expect(at('action', 'data-act="')).toBeGreaterThanOrEqual(52);
    for (const w of ['add', 'undo', 'leftover', 'lift']) expect(at('freshauth', `fresh('${w}')`), w).toBeGreaterThan(0);
  });
});
