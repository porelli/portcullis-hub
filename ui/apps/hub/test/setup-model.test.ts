import { describe, it, expect } from 'vitest';
import type { ManifestOption } from '@portcullis/api';
import {
  deriveId,
  groupsWording,
  idShapeProblem,
  requestBody,
  setupProblems,
  smallRules,
  type SetupCtx,
  type SetupValues,
} from '../lib/setup/model';
import type { HostRow } from '../lib/instance/hosts';

const row = (router: string, subdomain = router): HostRow => ({ router, subdomain, value: '', immutable: false, fixed: false });

function ctxOf(o: Partial<SetupCtx> = {}): SetupCtx {
  return {
    tid: 'nextcloud',
    another: true,
    first: false,
    access: true,
    admin: true,
    accessName: 'users_nextcloud',
    adminName: 'admin_nextcloud',
    setupOptions: [],
    hostRows: [],
    domains: [{ name: 'example.org', main: true, assignable: true }],
    kube: false,
    servers: [],
    taken: new Set(),
    ...o,
  };
}

function valuesOf(o: Partial<SetupValues> = {}): SetupValues {
  return {
    label: 'Family',
    id: 'nextcloud-family',
    idEdited: false,
    domain: 'example.org',
    subs: {},
    server: '',
    priority: 'normal',
    mode: 'new',
    users: '',
    admins: '',
    setup: {},
    ...o,
  };
}

describe('setup model', () => {
  it('deriveId', () => {
    // TestHubSetupDeriveID's table.
    const cases: Record<string, string> = {
      Family: 'nextcloud-family',
      'Nextcloud family': 'nextcloud-family',
      '  Team  A  ': 'nextcloud-team-a',
      'Équipe Zürich': 'nextcloud-equipe-zurich',
      'ops__2026--x': 'nextcloud-ops-2026-x',
      'Portcullis team': 'nextcloud-team',
      portcullis: '',
      Nextcloud: '',
      '': '',
      '!!!': '',
      日本: '',
      'a very long label that keeps going on': 'nextcloud-a-very-long-label-tha',
      'Team-': 'nextcloud-team',
      'x portcullisx': 'nextcloud-x-portcullisx',
      'Cloud <script>': 'nextcloud-cloud-script',
      Straße: 'nextcloud-strasse',
      Øresund: 'nextcloud-oresund',
      Æble: 'nextcloud-aeble',
      Łódź: 'nextcloud-lodz',
      Œuvre: 'nextcloud-oeuvre',
      'Đà Nẵng': 'nextcloud-da-nang',
      Þór: 'nextcloud-thor',
    };
    for (const [label, want] of Object.entries(cases)) {
      const id = deriveId(label, 'nextcloud');
      expect(id, label).toBe(want);
      // Every derived id passes the Hub's own shape check.
      if (id) expect(idShapeProblem(id, 'nextcloud'), id).toBe('');
    }
    // A template id of several words isn't repeated either.
    expect(deriveId('Home Assistant upstairs', 'home-assistant')).toBe('home-assistant-upstairs');
    expect(deriveId('Home office', 'home-assistant')).toBe('home-assistant-home-office');
    // The id check says what CheckIDShape would refuse.
    const shapes = ['nextcloud-a', 'nextcloud', 'Nextcloud-a', '1cloud', 'next_cloud', 'next--cloud', 'next-', 'next-portcullis-x', 'a234567890123456789012345678901x', ''];
    const ok = [true, true, false, false, false, false, false, false, false, false];
    shapes.forEach((s, i) => expect(idShapeProblem(s, 'nextcloud') === '', s).toBe(ok[i]));
  });

  it('request body', () => {
    // TestHubSetupRequestBody: byte for byte.
    const ctx = ctxOf();
    const v = valuesOf({
      subs: { nextcloud: 'Cloud-Family' },
      users: 'ignored',
      admins: 'ignored',
      setup: { database: 'mysql', default_quota: 20 },
    });
    const first = ctxOf({ first: true, another: false });
    const usersOnly = ctxOf({ admin: false });
    const none = ctxOf({ access: false, admin: false });
    const got = JSON.stringify([
      requestBody(ctx, v),
      requestBody(ctx, { ...v, mode: 'existing', users: 'family', admins: 'lldap_admin', setup: {} }),
      requestBody(usersOnly, { ...v, mode: 'existing', users: 'family', admins: 'x' }),
      requestBody(first, { ...v, id: 'nextcloud', subs: { nextcloud: '', web: 'files' }, domain: 'team.example.net', setup: {} }),
      requestBody(none, { ...v, subs: {}, setup: {} }),
    ]);
    const want =
      `[` +
      `{"template":"nextcloud","id":"nextcloud-family","label":"Family","hosts":{"nextcloud":"cloud-family.example.org"},"groups":{"mode":"new"},"setup":{"database":"mysql","default_quota":20}},` +
      `{"template":"nextcloud","id":"nextcloud-family","label":"Family","hosts":{"nextcloud":"cloud-family.example.org"},"groups":{"mode":"existing","users":"family","admins":"lldap_admin"}},` +
      `{"template":"nextcloud","id":"nextcloud-family","label":"Family","hosts":{"nextcloud":"cloud-family.example.org"},"groups":{"mode":"existing","users":"family"},"setup":{"database":"mysql","default_quota":20}},` +
      `{"template":"nextcloud","id":"nextcloud","label":"Family","hosts":{"nextcloud":"team.example.net","web":"files.team.example.net"},"groups":{"mode":"new"}},` +
      `{"template":"nextcloud","id":"nextcloud-family","label":"Family"}]`;
    expect(got).toBe(want);

    // The server the old select sent (servers.js:560: '' = the primary,
    // sent as nothing); the priority never goes in the body (a separate PUT).
    expect(requestBody(ctx, { ...v, setup: {}, subs: {}, server: 'nas-garage', priority: 'high' })).toEqual({
      template: 'nextcloud',
      id: 'nextcloud-family',
      label: 'Family',
      groups: { mode: 'new' },
      server: 'nas-garage',
    });
    expect('server' in requestBody(ctx, { ...v, server: '' })).toBe(false);
    for (const b of [requestBody(ctx, v), requestBody(ctx, { ...v, server: 'x' })])
      for (const k of Object.keys(b)) expect('template id label hosts groups setup server'.split(' ')).toContain(k);

    // Checked before sending: label, id, hosts, missing groups, an editor's own error.
    const pctx = ctxOf({ hostRows: [row('nextcloud', 'cloud')] });
    const keys = (o: Record<string, string>) => Object.keys(o).sort().join(',');
    expect(
      keys(
        setupProblems(pctx, valuesOf({ label: '', id: 'Bad_id', subs: { nextcloud: 'a.b' }, mode: 'existing', bad: { 'default_quota': 'at least 1' } }))
      )
    ).toBe('admins,hosts,id,label,setup:default_quota,users');
    expect(keys(setupProblems(pctx, valuesOf({ subs: { nextcloud: 'cloud-family' } })))).toBe('');
    expect(
      keys(setupProblems({ ...pctx, first: true }, valuesOf({ label: 'x'.repeat(65), id: 'anything', subs: { nextcloud: 'cloud' }, mode: 'existing', users: 'family' })))
    ).toBe('admins,label');
  });

  it('small rules', () => {
    // TestHubSetupSmallRules: an id an instance already has is said early.
    const ctx = ctxOf({ taken: new Set(['nextcloud', 'nextcloud-family']) });
    expect(smallRules(ctx, valuesOf({ id: 'nextcloud-family' })).idTaken).toBe('instance nextcloud-family already exists: pick another id.');
    expect(smallRules(ctx, valuesOf({ id: 'nextcloud-team' })).idTaken).toBeUndefined();
    expect(smallRules(ctx, valuesOf({ id: '' })).idTaken).toBeUndefined();
    // The first instance keeps the template id: never "taken" by itself.
    expect(smallRules({ ...ctx, first: true }, valuesOf({ id: 'nextcloud' })).idTaken).toBeUndefined();

    // An optional size / duration left empty is sent as nothing; a
    // required one, one with a default, an unlimited or a filled one isn't.
    const opt = (key: string, o: Partial<ManifestOption>): ManifestOption => ({ key, label: key, type: 'size', setup: true, ...o });
    const setupOptions = [
      opt('a', {}),
      opt('b', { type: 'duration' }),
      opt('c', { required: true }),
      opt('d', { default: '1GiB' }),
      opt('e', {}),
      opt('f', {}),
      opt('g', { type: 'int' }),
    ];
    const bad = { a: 'enter a size', b: 'enter a duration', c: 'enter a size', d: 'enter a size', e: 'enter a size', f: 'not a size', g: 'not a number' };
    // blank: the number part is empty and "unlimited" isn't ticked (e is unlimited-ticked: not blank).
    const blank = { a: true, b: true, c: true, d: true, e: false, f: false, g: true };
    const r = smallRules(ctxOf({ setupOptions }), valuesOf({ bad, blank }));
    expect(r.dropEmpty).toEqual(['a', 'b']);
    // Dropped ones aren't problems either.
    expect(Object.keys(setupProblems(ctxOf({ setupOptions }), valuesOf({ bad, blank }))).sort()).toEqual([
      'setup:c',
      'setup:d',
      'setup:e',
      'setup:f',
      'setup:g',
    ]);
  });

  it('groups wording', () => {
    // TestHubSetupFirstGroupsWording.
    const first = (accessName: string, adminName: string) =>
      groupsWording(ctxOf({ first: true, another: false, accessName, adminName, access: !!accessName, admin: !!adminName }), valuesOf({ id: 'nextcloud' }));
    const a = first('users_nextcloud', 'admin_nextcloud').derived;
    expect(a).toContain('users_nextcloud / admin_nextcloud are created empty if missing');
    expect(a).toContain('add people on People.');
    const b = first('family', 'admin_nextcloud').derived;
    expect(b).toContain('users_nextcloud / admin_nextcloud are created empty if missing');
    expect(b).toContain("the Hub doesn't create family (only a warning)");
    expect(b).toContain('make sure it exists');
    const c = first('family', 'it').derived;
    expect(c).toContain("the Hub doesn't create family or it (only a warning)");
    expect(c).toContain('make sure they exist');
    expect(c).not.toContain('are created empty');

    // A further instance: the groups from the id.
    const w = groupsWording(ctxOf(), valuesOf({ id: 'nextcloud-family' }));
    expect(w.derived).toBe('users: users_nextcloud-family · admins: admin_nextcloud-family — created empty; add people on People.');
    expect(w.note).toBe("Chosen once: it can't change later, and deleting the instance never deletes these groups.");
    // The parts carry which words are names (shown in <Mono>).
    expect(w.parts.filter((p) => p.mono).map((p) => p.text)).toEqual(['users_nextcloud-family', 'admin_nextcloud-family']);
    expect(groupsWording(ctxOf({ admin: false }), valuesOf({ id: 'nextcloud-x' })).derived).toBe(
      'users: users_nextcloud-x — created empty; add people on People.'
    );
    // No id yet: <id>.
    expect(groupsWording(ctxOf(), valuesOf({ id: '' })).derived).toContain('users_<id>');
  });
});
