import { describe, it, expect } from 'vitest';
import type { Preview } from '@portcullis/api';
import {
  body,
  bodyKey,
  changesText,
  effectText,
  initDraft,
  isDirty,
  newRowValue,
  setPersonDefault,
  setPort,
  resetPort,
  setPublic,
  setRows,
  setSecret,
  setSignIn,
  setSigninTemplate,
  setValue,
  type Draft,
} from '../lib/settings/draft';
import { addRecord, moveRecord, removeRecord, setRecordField } from '../lib/settings/records';
import { addRow, moveRow, removeRow, setRowGroup, setRowValue } from '../lib/settings/groups';
import { familyPanel, familySignIn, sambaPanel } from './fixtures/settings';

const GiB = 2 ** 30;

// Recorded once from the frozen web/settings.js body(st) in a Node
// harness (the webui_records_test.go way: the state, records and save-bar
// blocks of settings.js, index.html's collectPublic and signin.js's
// pickBody over a stub form), with the same edits as below on the same
// fixtures (test/fixtures/settings.ts).
const SAMBA_GOLDEN =
  '{"values":{"workgroup":"HOME","tm":null,"admins":["family_adults","ops"]},"value_group_ids":{"admins":{"family_adults":3}},"person":{"quota":{"default":21474836480,"rows":[{"group":"family_kids","value":53687091200,"group_id":4},{"group":"Family_Adults","value":214748364800},{"group":"ops","value":"unlimited"}],"resolve":"priority"}},"groups":{"tm_quota":[{"group":"family_adults","value":644245094400,"group_id":3}]},"records":{"shares":{"rev":"r2","items":[{"id":"aaaaaaaa","values":{"name":"Family photos","readers":["family_kids","ops"],"read_only":true},"group_ids":{"readers":{"family_kids":4}}},{"id":"cccccccc","values":{"name":"Scans","limit":"unlimited"}},{"id":"bbbbbbbb","values":{"name":"Paperwork 2026","readers":["family_adults"]},"group_ids":{"readers":{"family_adults":3}}}],"remove":["oooooooo"]}},"secrets":{"admin_pw":{"value":"typed-but-fake"},"guest_pw":{"clear":true}},"ports":{"SMB_PORT":"445","SMB_PORT_BIND":"192.168.1.10","NETBIOS_PORT":"139","NETBIOS_PORT_BIND":"192.168.1.10"}}';
const FAMILY_GOLDEN =
  '{"sign_in":"native","sign_in_template":"strict","public_access":true,"public_mode":"all","public_tokens":["AAAAAAAAAAAAAAA","BBBBBBBBBBBBBBB","CCCCCCCCCCCCCCC"]}';
const FAMILY_GOLDEN_2 =
  '{"values":{"max_upload":34359738368},"sign_in":"native","sign_in_template":"strict","public_access":true,"public_mode":"all","public_tokens":["AAAAAAAAAAAAAAA","BBBBBBBBBBBBBBB","CCCCCCCCCCCCCCC"]}';

const samba = () => initDraft(structuredClone(sambaPanel), undefined, 'samba-home');
const preview = (effect: Preview['effect'], extra: Partial<Preview> = {}): Preview => ({
  effect,
  options: {},
  population: { count: 9 },
  warnings: [],
  plan_hash: 'h',
  ...extra,
});

/** The Samba edits the golden was recorded with. */
function sambaEdited(): Draft {
  let d = samba();
  d = setValue(d, 'workgroup', 'HOME');
  d = setValue(d, 'admins', ['family_adults', 'ops']);
  d = setValue(d, 'tm', null);
  d = setPersonDefault(d, 'quota', 20 * GiB);
  let rows = d.groups.quota!;
  const [adults, kids, guests] = rows.map((r) => r.uid);
  rows = removeRow(rows, guests!);
  rows = moveRow(rows, kids!, 0);
  rows = addRow(rows, 'unlimited');
  rows = setRowGroup(rows, rows[rows.length - 1]!.uid, 'ops');
  rows = setRowGroup(rows, adults!, 'Family_Adults');
  d = setRows(d, 'quota', rows);
  d = setRows(d, 'tm_quota', setRowValue(d.groups.tm_quota!, d.groups.tm_quota![0]!.uid, 600 * GiB));
  d = removeRecord(d, 'shares', 'oooooooo');
  d = addRecord(d, 'shares', { id: 'cccccccc', rev: 'r2' });
  d = setRecordField(d, 'shares', 'bbbbbbbb', 'name', 'Paperwork 2026');
  d = setRecordField(d, 'shares', 'aaaaaaaa', 'readers', ['family_kids', 'ops']);
  d = moveRecord(d, 'shares', 'cccccccc', -1);
  d = setRecordField(d, 'shares', 'cccccccc', 'name', 'Scans');
  d = setRecordField(d, 'shares', 'cccccccc', 'limit', 'unlimited');
  d = setSecret(d, 'admin_pw', { mode: 'replace', value: 'typed-but-fake' });
  d = setSecret(d, 'guest_pw', { mode: 'clear' });
  d = setPort(d, 'SMB_PORT_BIND', '192.168.1.10');
  return d;
}

describe('the settings draft', () => {
  it('body matches the old body for the Samba fixture', () => {
    const d0 = samba();
    expect(JSON.stringify(body(d0))).toBe('{}');
    expect(isDirty(d0)).toBe(false);
    const d = sambaEdited();
    expect(JSON.stringify(body(d))).toBe(SAMBA_GOLDEN);
    // The preview key never holds a typed secret.
    expect(bodyKey(d)).toBe(SAMBA_GOLDEN.replace('"admin_pw":{"value":"typed-but-fake"}', '"admin_pw":{"value":true}'));
    expect(bodyKey(d)).not.toContain('typed-but-fake');
    expect(bodyKey(setPort(d, 'SMB_PORT', '1'))).not.toBe(bodyKey(d));
    expect(isDirty(d)).toBe(true);
    // The edits never touched the draft they started from.
    expect(JSON.stringify(body(d0))).toBe('{}');
  });

  it('body matches the old body for the sign-in and public parts', () => {
    let d = initDraft(structuredClone(familyPanel), familySignIn, 'nextcloud-family');
    expect(JSON.stringify(body(d))).toBe('{}');
    d = setSignIn(d, 'native');
    d = setSigninTemplate(d, 'strict');
    d = setPublic(d, { useDefault: false, on: true, mode: 'all', newText: 'BBBBBBBBBBBBBBB\n  CCCCCCCCCCCCCCC \n\n' });
    expect(JSON.stringify(body(d))).toBe(FAMILY_GOLDEN);
    d = setValue(d, 'max_upload', 32 * GiB);
    expect(JSON.stringify(body(d))).toBe(FAMILY_GOLDEN_2);
    // Back to what was saved: nothing to send.
    d = setSignIn(setSigninTemplate(d, ''), 'gateway');
    d = setPublic(setValue(d, 'max_upload', null), { useDefault: true, on: false, mode: 'listed', newText: '' });
    expect(JSON.stringify(body(d))).toBe('{}');
  });

  it('without the sign-in choices there is no template pick to send', () => {
    // GET …/signin failed (or the app takes no template): the pick isn't drawn.
    let d = initDraft(structuredClone(familyPanel), undefined, 'nextcloud-family');
    expect(d.signinTemplate).toBeUndefined();
    d = setSigninTemplate(d, 'strict');
    expect(body(d).sign_in_template).toBeUndefined();
    const mtls = initDraft({ ...structuredClone(familyPanel), method: 'mtls' }, familySignIn);
    expect(mtls.signinTemplate).toBeUndefined();
    const none = initDraft(structuredClone(familyPanel), { ...familySignIn, takes_template: false });
    expect(none.signinTemplate).toBeUndefined();
  });

  it('PersonChange and RecordsChange always carry both required keys', () => {
    // The server's schema requires default + rows, and rev + items.
    let d = samba();
    d = setRows(d, 'quota', []);
    d = removeRecord(d, 'shares', 'aaaaaaaa');
    d = removeRecord(d, 'shares', 'bbbbbbbb');
    d = removeRecord(d, 'shares', 'oooooooo');
    const b = body(d);
    expect(Object.keys(b.person!.quota!)).toEqual(['default', 'rows', 'resolve']);
    expect(b.person!.quota!.rows).toEqual([]);
    expect(Object.keys(b.records!.shares!)).toEqual(['rev', 'items', 'remove']);
    expect(b.records!.shares!.items).toEqual([]);
    // A person option the panel has no record of: the template default, no resolve.
    const p = structuredClone(sambaPanel);
    p.person = {};
    let e = initDraft(p);
    expect(e.person.quota).toEqual({ default: 10 * GiB, resolve: '' });
    e = setPersonDefault(e, 'quota', 'unlimited');
    expect(JSON.stringify(body(e).person)).toBe('{"quota":{"default":"unlimited","rows":[]}}');
  });

  it('secrets: only a typed, generated or cleared one is sent', () => {
    let d = samba();
    d = setSecret(d, 'admin_pw', { mode: 'replace', value: '' });
    expect(body(d).secrets).toBeUndefined();
    expect(isDirty(d)).toBe(false);
    d = setSecret(d, 'admin_pw', { mode: 'keep' });
    expect(body(d).secrets).toBeUndefined();
    d = setSecret(d, 'admin_pw', { mode: 'generate' });
    expect(JSON.stringify(body(d).secrets)).toBe('{"admin_pw":{"generate":true}}');
    d = setSecret(d, 'admin_pw', { mode: 'keep' });
    expect(d.secrets.admin_pw).toBeUndefined();
    expect(isDirty(d)).toBe(false);
  });

  it('ports: an edit, then Reset puts the definition back', () => {
    let d = setPort(samba(), 'SMB_PORT', '1445');
    expect(body(d).ports).toEqual({ SMB_PORT: '1445', SMB_PORT_BIND: '0.0.0.0', NETBIOS_PORT: '139', NETBIOS_PORT_BIND: '192.168.1.10' });
    d = resetPort(d, 'SMB_PORT');
    expect(body(d).ports).toBeUndefined();
    // Reset of a port whose bind differs from its definition: the definition's.
    d = resetPort(samba(), 'NETBIOS_PORT');
    expect(body(d).ports!.NETBIOS_PORT_BIND).toBe('0.0.0.0');
  });

  it('a new row starts at the default (per person) or the type empty value', () => {
    const d = samba();
    expect(newRowValue(d, d.panel.options.find((o) => o.key === 'quota')!)).toBe(10 * GiB);
    expect(newRowValue(d, { key: 'x', label: 'x', type: 'bool', default_display: '', effect: '' })).toBe(false);
    expect(newRowValue(d, { key: 'x', label: 'x', type: 'groups', default_display: '', effect: '' })).toEqual([]);
    expect(newRowValue(d, { key: 'x', label: 'x', type: 'enum', options: [{ value: 'a', label: 'A' }], default_display: '', effect: '' })).toBe('a');
    expect(newRowValue(d, { key: 'x', label: 'x', type: 'size', default: '1GiB', default_display: '', effect: '' })).toBe(GiB);
  });

  it('effectText words', () => {
    // Recorded from the old effectText with the same drafts.
    const d = sambaEdited();
    expect(effectText(d)).toBe('Checking what saving does…');
    expect(effectText(d, preview('reload'))).toBe('Saving reloads Samba · Home');

    let s = setValue(samba(), 'motd', 'Hello');
    expect(effectText(s, preview('none'))).toBe("Takes effect at each person's next sign-in; no restart");
    s = setValue(s, 'admins', ['admins']);
    expect(effectText(s, preview('none'))).toBe(
      "Takes effect at once; no restart · Takes effect at each person's next sign-in; no restart",
    );
    s = setValue(setValue(setValue(s, 'motd', null), 'admins', ['admins', 'family_adults']), 'proto', 'smb2');
    expect(effectText(s, preview('none'))).toBe('No restart needed');
    expect(effectText(s, preview('restart'))).toBe('Saving restarts Samba · Home');
    const stopped = { ...s, panel: { ...s.panel, enabled: false } };
    expect(effectText(stopped, preview('none'))).toBe('Saved for the next start');
    expect(effectText(stopped, preview('restart'))).toBe('Samba · Home is not running: the change applies when it starts');
    expect(effectText(samba())).toBe('');

    // The sign-in / access part.
    let f = initDraft(structuredClone(familyPanel), familySignIn, 'nextcloud-family');
    f = setSignIn(f, 'native');
    f = setSigninTemplate(f, 'strict');
    f = setPublic(f, { useDefault: false, on: true, mode: 'all', newText: 'BBBBBBBBBBBBBBB' });
    expect(effectText(f)).toBe('The sign-in/access change restarts Nextcloud · Family');
    f = setValue(f, 'max_upload', 32 * GiB);
    expect(effectText(f)).toBe('Checking what saving does… and the sign-in/access change restarts Nextcloud · Family');
    expect(effectText(f, preview('none'))).toBe(
      'Takes effect at once; no restart and the sign-in/access change restarts Nextcloud · Family',
    );
    f = { ...f, panel: { ...f.panel, enabled: false } };
    expect(effectText(f, preview('none'))).toBe(
      'Takes effect at once; no restart and the sign-in/access change applies when Nextcloud · Family starts',
    );
  });

  it('changesText words', () => {
    const d = setPersonDefault(samba(), 'quota', 1);
    const op = { people: [], changes: 2, no_access: {} };
    // One option is named, as the mockup (and Task 8's brief) words it.
    expect(changesText(d, preview('restart', { options: { quota: op } }))).toBe('Quota: 2 people get a new value');
    // Several: the old "Changes: <label>: …; <label>: …".
    const d2 = setPersonDefault(
      initDraft(
        {
          ...structuredClone(sambaPanel),
          options: [...sambaPanel.options, { ...sambaPanel.options.find((o) => o.key === 'quota')!, key: 'quota2', label: 'Home size' }],
        },
        undefined,
        'samba-home',
      ),
      'quota2',
      2,
    );
    const both = setPersonDefault(d2, 'quota', 1);
    expect(changesText(both, preview('restart', { options: { quota: op, quota2: { ...op, changes: 1 } } }))).toBe(
      'Changes: Quota: 2 people get a new value; Home size: 1 person gets a new value',
    );
    expect(changesText(d)).toBe('');
  });
});
