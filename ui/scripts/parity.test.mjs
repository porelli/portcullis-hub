import { describe, it, expect, afterEach } from 'vitest';
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { AREAS, STATE_ATTRS, collect, render, generate, OUT_PATH } from './parity.mjs';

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
  '// updates.js',
  'function x() {',
  '  return \'<button data-upd-act="now" id="upd-now">Update now</button>\';',
  "  if (!confirm('Update ' + id + ' now?')) return;",
  '  window.PortcullisFreshAuth.start(fa, {});',
  '}',
].join('\n');

describe('parity.mjs', () => {
  it('collects hooks, ids, confirms and fresh-auth calls with file:line, and the old tests naming them', () => {
    const root = fixture(
      { 'updates.js': UPDATES },
      { 'webui_updates_test.go': 'package httpapi\n\nfunc TestUpdateNow(t *testing.T) {\n\t_ = "data-upd-act"\n}\n' }
    );
    const items = collect(root);
    const by = (kind) =>
      items.filter((i) => i.kind === kind).map((i) => `${i.area} | ${i.item} | ${i.at} | ${i.tests}`);
    expect(by('hook')).toEqual(['Updates (Plan 2) | hook `data-upd-act` | web/updates.js:3 | webui_updates_test.go']);
    expect(by('id')).toEqual(['Updates (Plan 2) | id `#upd-now` | web/updates.js:3 | —']);
    expect(by('confirm')).toEqual(["Updates (Plan 2) | confirm `'Update ' + id + ' now?'` | web/updates.js:4 | —"]);
    expect(by('freshauth')).toEqual([
      'Updates (Plan 2) | fresh-auth `PortcullisFreshAuth.start` | web/updates.js:5 | —',
    ]);
    expect(by('test')).toEqual([
      'Updates (Plan 2) | test `TestUpdateNow` | internal/httpapi/webui_updates_test.go:3 | webui_updates_test.go',
    ]);
  });

  it('one line per literal value of a data-* attribute (not the state ones), and per call site of a fresh-auth wrapper', () => {
    const src = [
      'const a = \'<button data-act="save">S</button><button data-act="delete">D</button>\';',
      'const b = \'<button data-act="save">again</button><i data-srv-iact="lift"></i><i data-mail-state="wired"></i><i data-tab="apps"></i><i data-pick="\' + kind + \'"></i>\';',
      'function fresh(what, send) {',
      '  window.PortcullisFreshAuth.start(fa, {});',
      '}',
      "fresh('add', p => 1);",
      "fresh('undo', p => 2);",
      'fresh(action, p => 3);',
    ].join('\n');
    const items = collect(fixture({ 'servers.js': src }));
    expect(items.filter((i) => i.kind === 'value').map((i) => `${i.item} ${i.at}`)).toEqual([
      'value `data-act="save"` web/servers.js:1',
      'value `data-act="delete"` web/servers.js:1',
      'value `data-srv-iact="lift"` web/servers.js:2',
      'value `data-tab="apps"` web/servers.js:2',
    ]); // data-mail-state is a state attribute; data-pick's value is dynamic

    expect(items.filter((i) => i.kind === 'freshauth').map((i) => `${i.item} ${i.at}`)).toEqual([
      'fresh-auth `PortcullisFreshAuth.start` web/servers.js:4',
      "fresh-auth `fresh('add')` (calls PortcullisFreshAuth.start) web/servers.js:6",
      "fresh-auth `fresh('undo')` (calls PortcullisFreshAuth.start) web/servers.js:7",
      'fresh-auth `fresh(action, …)` (calls PortcullisFreshAuth.start) web/servers.js:8',
    ]);
  });

  it('the function a PortcullisFreshAuth.start call sits in, however long, gets a line per call site', () => {
    const body = Array.from({ length: 30 }, (_, k) => `  const v${k} = ${k};`);
    const src = [
      'async function act(root, e) {',
      ...body,
      '  window.PortcullisFreshAuth.start(fa, {});',
      '}',
      "act(root, 'wire');",
      'act(root, e);',
    ].join('\n');
    const items = collect(fixture({ 'mail.js': src }));
    expect(items.filter((i) => i.kind === 'freshauth').map((i) => `${i.item} ${i.at}`)).toEqual([
      'fresh-auth `PortcullisFreshAuth.start` web/mail.js:32',
      "fresh-auth `act('wire')` (calls PortcullisFreshAuth.start) web/mail.js:34",
      'fresh-auth `act(root, …)` (calls PortcullisFreshAuth.start) web/mail.js:35',
    ]);
  });

  it('every data-* attribute with a literal value in the old UI is a state attribute or has a line per value', () => {
    const items = collect();
    const emitted = new Set(items.filter((i) => i.kind === 'value').map((i) => /`data-([a-z0-9-]+)=/.exec(i.item)[1]));
    const web = join(OUT_PATH, '..', '..', '..', 'web');
    const literal = /data-([a-z0-9-]+)=\\?(["'])[^"'\\<>{}$+`\n]+\\?\2/g;
    const names = new Set();
    for (const f of readdirSync(web).filter((x) => /\.(js|html)$/.test(x))) {
      for (const m of readFileSync(join(web, f), 'utf8').matchAll(literal)) names.add(m[1]);
    }
    expect(names.size).toBeGreaterThan(40);
    const neither = [...names].filter((n) => !STATE_ATTRS.has(n) && !emitted.has(n)).sort();
    expect(neither).toEqual([]);
    for (const n of STATE_ATTRS) expect(names.has(n), `STATE_ATTRS lists ${n}, which has no literal value`).toBe(true);
    for (const n of ['tab', 'pick', 'act', 'action', 'settings-tab', 'pdtab']) expect(emitted.has(n), n).toBe(true);
  });

  it('no old-UI script reads a STATE_ATTRS attribute (so none of them dispatches)', () => {
    const web = join(OUT_PATH, '..', '..', '..', 'web');
    const files = readdirSync(web)
      .filter((x) => /\.(js|html)$/.test(x))
      .sort();
    const reads = [];
    for (const name of [...STATE_ATTRS].sort()) {
      const camel = name.replace(/-([a-z0-9])/g, (_, c) => c.toUpperCase());
      const re = new RegExp(
        `dataset\\.${camel}(?![\\w$])|dataset\\[['"]${camel}['"]\\]|getAttribute\\(['"]data-${name}['"]\\)|\\[data-${name}(?:\\]|[~|^$*]?=)`
      );
      for (const f of files) {
        readFileSync(join(web, f), 'utf8')
          .split('\n')
          .forEach((l, i) => {
            if (re.test(l)) reads.push(`data-${name} read at web/${f}:${i + 1}`);
          });
      }
    }
    expect(reads).toEqual([]);
  });

  it('a file it cannot map goes under Unassigned, never dropped', () => {
    const root = fixture(
      { 'brandnew.js': "const a = '<i data-new-thing></i>';\n" },
      { 'webui_brandnew_test.go': 'func TestNew(t *testing.T) {}\n' }
    );
    const md = render(collect(root), {}, root);
    expect(md).toContain('## Unassigned');
    expect(md).toContain('- [ ] Unassigned | hook `data-new-thing` | web/brandnew.js:1 | — | new test: —');
    expect(md).toContain(
      '- [ ] Unassigned | test `TestNew` | internal/httpapi/webui_brandnew_test.go:1 | webui_brandnew_test.go | new test: —'
    );
  });

  it('every line is unticked and in the checklist format; output is sorted and byte-stable', () => {
    const root = fixture({ 'updates.js': UPDATES, 'backups.js': "x('<a data-bk-x>');\nx('<a data-bk-a>');\n" });
    const a = render(collect(root), {}, root);
    const b = render(collect(root).reverse(), {}, root);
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
    const line = render(collect(root), {}, root)
      .split('\n')
      .find((l) => l.startsWith('- [') && l.includes('confirm'));
    expect(line).toContain('a \\| b');
  });

  it('names Plans 2–9 areas (from the plan series), Unassigned last', () => {
    expect(AREAS.slice(-1)).toEqual(['Unassigned']);
    for (const n of [2, 3, 4, 5, 6, 7, 8, 9])
      expect(
        AREAS.some((a) => a.includes(`(Plan ${n})`)),
        `Plan ${n}`
      ).toBe(true);
  });

  it('the committed docs/superpowers/ui-parity.md is what the old UI generates now (regenerate: node ui/scripts/parity.mjs)', () => {
    expect(readFileSync(OUT_PATH, 'utf8')).toBe(generate());
  });

  it('TestPasswordActionCopy is listed under Plan 9', () => {
    const md = generate();
    const lines = md.split('\n').filter((l) => l.startsWith('- [') && l.includes('test `TestPasswordActionCopy`'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^- \[[ x]\] people\.<domain> \(Plan 9\) \| test `TestPasswordActionCopy` \| internal\/httpapi\/webui_signin_test\.go:\d+ \| /
    );
    expect(lines[0]).toContain("| moved from Settings (Plan 7): the person page's password hint (directory.js) |");
  });

  it('TestVerifiedEmailPanelJS moves to Plan 3', () => {
    const md = generate();
    const lines = md.split('\n').filter((l) => l.startsWith('- [') && l.includes('test `TestVerifiedEmailPanelJS`'));
    expect(lines).toHaveLength(1);
    expect(lines[0]).toMatch(
      /^- \[[ x]\] Apps, Marketplace, instance pages \(Plan 3\) \| test `TestVerifiedEmailPanelJS` \| internal\/httpapi\/webui_picker_test\.go:\d+ \| /
    );
    expect(lines[0]).toContain(
      "| moved from people.<domain> (Plan 9): settings.js's verified_email option on the instance Settings tab |"
    );
  });

  it('the mail people tests move to Plan 9', () => {
    const md = generate();
    const cases = [
      ['TestMySignInMailSection', "the people Sign-in page's mail section"],
      ['TestDirectoryMailSections', "People → person's and group's mail sections (directory.js)"],
    ];
    for (const [test, why] of cases) {
      const lines = md.split('\n').filter((l) => l.startsWith('- [') && l.includes('test `' + test + '`'));
      expect(lines, test).toHaveLength(1);
      expect(lines[0]).toMatch(
        new RegExp(
          '^- \\[[ x]\\] people\\.<domain> \\(Plan 9\\) \\| test `' +
            test +
            '` \\| internal/httpapi/webui_mail_test\\.go:\\d+ \\| '
        )
      );
      expect(lines[0]).toContain('| moved from Settings (Plan 7): ' + why + ' |');
    }
    // TestSettingsMailPanel, in the same file, stays in Settings.
    expect(md.split('\n').filter((l) => l.includes('test `TestSettingsMailPanel`'))[0]).toMatch(
      /^- \[[ x]\] Settings \(Plan 7\) \| /
    );
  });

  it('the real old UI yields every kind, nothing Unassigned, and every webui_* test file', () => {
    const items = collect();
    for (const k of ['hook', 'value', 'id', 'route', 'confirm', 'freshauth', 'test'])
      expect(
        items.some((i) => i.kind === k),
        k
      ).toBe(true);
    expect(items.filter((i) => i.area === 'Unassigned').map((i) => i.at)).toEqual([]);
    expect(new Set(items.filter((i) => i.kind === 'test').map((i) => i.tests)).size).toBe(39);
    // The review's examples: each dispatch value and wrapped fresh-auth use is a line.
    const at = (k, s) => items.filter((i) => i.kind === k && i.item.includes(s)).length;
    expect(at('value', 'data-act="')).toBeGreaterThanOrEqual(52);
    for (const w of ['add', 'undo', 'leftover', 'lift']) expect(at('freshauth', `fresh('${w}')`), w).toBeGreaterThan(0);
  });

  it('a tick renders [x] with its test', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n" });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(join(root, 'ui', 'x.test.ts'), "it('does x', () => {});\n");
    const items = collect(root);
    const ticks = { 'Updates (Plan 2) | hook `data-upd-xx`': 'ui/x.test.ts::does x' };
    const md = render(items, ticks, root);
    expect(md).toContain(
      '- [x] Updates (Plan 2) | hook `data-upd-xx` | web/updates.js:1 | — | new test: ui/x.test.ts::does x'
    );
  });

  it('a tick naming no existing test fails', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n" });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(join(root, 'ui', 'x.test.ts'), "it('does y', () => {});\n");
    const items = collect(root);
    const ticks = { 'Updates (Plan 2) | hook `data-upd-xx`': 'ui/x.test.ts::does x' };
    expect(() => render(items, ticks, root)).toThrow(
      'parity tick Updates (Plan 2) | hook `data-upd-xx`: does x not found in ui/x.test.ts'
    );
  });

  it('a tick for an unknown item fails', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n" });
    const items = collect(root);
    const ticks = { 'Updates (Plan 2) | hook `data-upd-yy`': 'ui/y.test.ts::does y' };
    expect(() => render(items, ticks, root)).toThrow(
      'parity tick Updates (Plan 2) | hook `data-upd-yy`: no such checklist line'
    );
  });

  it('the area table shows ticked/total', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\nx('<a data-upd-yy>');\nx('<a data-upd-zz>');\n" });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(join(root, 'ui', 'x.test.ts'), "it('does x', () => {});\n");
    const items = collect(root);
    const ticks = { 'Updates (Plan 2) | hook `data-upd-xx`': 'ui/x.test.ts::does x' };
    const md = render(items, ticks, root);
    expect(md).toContain('| Updates (Plan 2) | 1 / 3 |');
  });

  it('a move lists the line under its new area', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n", 'backups.js': "x('<a data-bk-yy>');\n" });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(
      join(root, 'ui', 'parity-moves.json'),
      JSON.stringify({
        'Updates (Plan 2) | hook `data-upd-xx`': { to: 'Backups (Plan 4)', why: 'test move' },
      })
    );
    const items = collect(root);
    const md = render(items, {}, root);
    expect(md).toContain(
      '- [ ] Backups (Plan 4) | hook `data-upd-xx` | web/updates.js:1 | — | moved from Updates (Plan 2): test move | new test: —'
    );
    expect(md).not.toContain('- [ ] Updates (Plan 2) | hook `data-upd-xx`');
  });

  it('a move to an unknown area fails', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n" });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(
      join(root, 'ui', 'parity-moves.json'),
      JSON.stringify({
        'Updates (Plan 2) | hook `data-upd-xx`': { to: 'Nonexistent Area', why: 'test' },
      })
    );
    const items = collect(root);
    expect(() => render(items, {}, root)).toThrow(
      'parity move Updates (Plan 2) | hook `data-upd-xx`: no such area Nonexistent Area'
    );
  });

  it('a move of an unknown line fails', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n" });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(
      join(root, 'ui', 'parity-moves.json'),
      JSON.stringify({
        'Updates (Plan 2) | hook `data-upd-zz`': { to: 'Backups (Plan 4)', why: 'test' },
      })
    );
    const items = collect(root);
    expect(() => render(items, {}, root)).toThrow(
      'parity move Updates (Plan 2) | hook `data-upd-zz`: no such checklist line'
    );
  });

  it('the area table counts moved lines under their new area', () => {
    const root = fixture({
      'updates.js': "x('<a data-upd-xx>');\nx('<a data-upd-yy>');\n",
      'backups.js': "x('<a data-bk-aa>');\n",
    });
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(
      join(root, 'ui', 'parity-moves.json'),
      JSON.stringify({
        'Updates (Plan 2) | hook `data-upd-xx`': { to: 'Backups (Plan 4)', why: 'test move' },
      })
    );
    const items = collect(root);
    const md = render(items, {}, root);
    expect(md).toContain('| Updates (Plan 2) | 0 / 1 |');
    expect(md).toContain('| Backups (Plan 4) | 0 / 2 |');
  });

  it('the six owned-elsewhere tests move out of Plan 9', () => {
    const md = generate();
    const cases = [
      [
        'TestDoctorFindingsFor',
        'Doctor + Usage + Live (Plan 5)',
        'webui_filesharing_test.go',
        'the Doctor line on the instance page',
      ],
      [
        'TestIndexFileSharingTab',
        'Apps, Marketplace, instance pages (Plan 3)',
        'webui_filesharing_test.go',
        "the instance page's File sharing tab",
      ],
      [
        'TestRowGroupErrorJS',
        'Apps, Marketplace, instance pages (Plan 3)',
        'webui_picker_test.go',
        "the instance Settings tab's row group check (settings.js)",
      ],
      [
        'TestSettingsSwitch',
        'Settings (Plan 7)',
        'webui_impersonation_test.go',
        'Settings → Sign-in → signing in as someone else',
      ],
      ['TestSettingsLimitsForm', 'Settings (Plan 7)', 'webui_mysignin_test.go', 'Settings → Sign-in limits'],
      ['TestSignInEditorMarksCodeOnly', 'Settings (Plan 7)', 'webui_totp_test.go', 'Settings → Sign-in rule editor'],
    ];
    const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    for (const [test, area, file, why] of cases) {
      const lines = md.split('\n').filter((l) => l.startsWith('- [') && l.includes('test `' + test + '`'));
      expect(lines, test).toHaveLength(1);
      expect(lines[0]).toMatch(
        new RegExp(
          '^- \\[x\\] ' + esc(area) + ' \\| test `' + test + '` \\| internal/httpapi/' + esc(file) + ':\\d+ \\| '
        )
      );
      expect(lines[0]).toContain('| moved from people.<domain> (Plan 9): ' + why + ' |');
      expect(lines[0]).not.toMatch(/new test: TODO/);
    }
  });

  it('a tick citing a TODO marker fails --check', () => {
    const root = fixture({ 'updates.js': "x('<a data-upd-xx>');\n" });
    const items = collect(root);
    const ticks = { 'Updates (Plan 2) | hook `data-upd-xx`': "TODO(controller): Plan 2's test of the button" };
    expect(() => render(items, ticks, root)).toThrow(
      "parity tick Updates (Plan 2) | hook `data-upd-xx`: TODO(controller): Plan 2's test of the button is a TODO marker, not a test"
    );
    // A real file::test tick whose title merely mentions TODO is fine.
    mkdirSync(join(root, 'ui'), { recursive: true });
    writeFileSync(join(root, 'ui', 'x.test.ts'), "it('keeps the TODO list', () => {});\n");
    expect(() =>
      render(items, { 'Updates (Plan 2) | hook `data-upd-xx`': 'ui/x.test.ts::keeps the TODO list' }, root)
    ).not.toThrow();
  });
});
