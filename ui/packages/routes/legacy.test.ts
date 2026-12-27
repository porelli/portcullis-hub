import { describe, it, expect } from 'vitest';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { LEGACY, ROUTES, ROUTE_PATHS, resolveLegacyHash, redirectLegacyHash, type App } from './legacy';
import emitted from './legacy-emitted.json';

const EMITTED = emitted as { hash: string; from: App; was_at: string }[];

const PEOPLE = 'https://people.example.test/';
const hub = (hash: string, search = '') => redirectLegacyHash({ hash, search }, { app: 'hub', peopleURL: PEOPLE });
const ppl = (hash: string, search = '') => redirectLegacyHash({ hash, search }, { app: 'people' });

describe('legacy.json', () => {
  it('has entries, each anchored, with a fixed path and at least one example', () => {
    expect(LEGACY.length).toBeGreaterThan(20);
    for (const e of LEGACY) {
      expect(e.hash, e.hash).toMatch(/^\^.*\$$/);
      expect(e.from.length, e.hash).toBeGreaterThan(0);
      expect(e.examples.length, e.hash).toBeGreaterThan(0);
      const path = e.to.split('?')[0]!;
      expect(path, e.to).not.toContain('$');
      // Static export: every target is one of the app's (planned) routes.
      expect(ROUTE_PATHS[e.app], `${e.app} ${e.to}`).toContain(path);
    }
  });

  it("a passed-through query never keeps one of the entry's fixed params", () => {
    for (const e of LEGACY.filter((x) => x.query)) {
      const fixed = (e.to.split('?')[1] ?? '').split('&').map((p) => p.split('=')[0]);
      for (const k of e.query!.keep) expect(fixed, `${e.hash} keeps ${k}`).not.toContain(k);
    }
  });

  it("every target marked 'built' has its page in the app's export source", () => {
    for (const app of ['hub', 'people'] as const) {
      for (const [path, state] of Object.entries(ROUTES[app])) {
        if (state !== 'built') continue;
        expect(existsSync(join(__dirname, '..', '..', 'apps', app, 'app', path, 'page.tsx')), `${app} ${path}`).toBe(true);
      }
    }
  });

  it('every example hash maps to its path, from every app the entry serves, and this entry wins', () => {
    for (const e of LEGACY) {
      for (const [hash, to] of e.examples) {
        for (const from of e.from) {
          expect(resolveLegacyHash(hash, from), `${from} #${hash}`).toEqual({ app: e.app, path: to });
          const first = LEGACY.find((x) => x.from.includes(from) && new RegExp(x.hash).test(hash));
          expect(first, `${from} #${hash}`).toBe(e);
        }
      }
    }
  });
});

describe('legacy-emitted.json (every hash the old Hub handed out, frozen)', () => {
  // A variable part of the old link is "x"; where the route only takes
  // named values, one of them stands in (as the Go collector's probe did).
  const probe = (h: string) => h.replace(/^usage\/x$/, 'usage/storage').replace(/^access\/x$/, 'access/vpn');

  it('lists the Hub and people hashes, each with where it was built', () => {
    expect(EMITTED.filter((e) => e.from === 'hub').length).toBeGreaterThanOrEqual(10);
    expect(EMITTED.filter((e) => e.from === 'people').length).toBeGreaterThanOrEqual(5);
    for (const e of EMITTED) {
      expect(e.hash, JSON.stringify(e)).not.toMatch(/^#/);
      expect(e.was_at, JSON.stringify(e)).toMatch(/^(web|internal)\/.+:\d+$/);
    }
  });

  it('every frozen emitted hash resolves from its page, to a built route', () => {
    for (const e of EMITTED) {
      const r = resolveLegacyHash(probe(e.hash), e.from);
      expect(r, `${e.from} #${e.hash} (${e.was_at})`).not.toBeNull();
      const path = r!.path.split('?')[0]!;
      expect(ROUTES[r!.app][path], `${e.from} #${e.hash} → ${r!.app} ${r!.path}`).toBe('built');
    }
  });

  // The old page's routeHash over its ROUTES (Go's TestRouteHashNode, its
  // 16 cases): where each lands now on the Hub's root page.
  it.each<[string, string | null]>([
    ['#access/vpn', '/access/?section=vpn'],
    ['#access', '/access/?section=ssh'],
    ['#access/ssh/grants', '/access/?section=ssh&sub=grants'],
    ['#access/signins?user=alice', '/access/?section=signins&user=alice'],
    ['#ssh', null],
    ['#sources', null],
    ['#marketplace?filter=mail', '/apps/marketplace/?filter=mail'],
    ['#usage/storage', '/usage/?view=storage'],
    ['#settings/network?add=example.org', '/settings/?section=network&add=example.org'],
    ['#settings/ssh', '/settings/?section=ssh'],
    ['#app/grafana/settings', null],
    ['#app/aiapp/ai', null],
    ['#bogus', null],
    ['', null],
    ['#marketplace?filter=mail', '/apps/marketplace/?filter=mail'],
    ['#marketplace/stalwart', '/apps/marketplace/?id=stalwart'],
  ])('the old routeHash case %j → %s (null: the page renders)', (hash, to) => {
    expect(hub(hash)).toBe(to);
  });
});

describe('resolveLegacyHash', () => {
  it.each<[App, string, App, string]>([
    ['hub', 'apps', 'hub', '/apps/'],
    ['hub', 'apps/nextcloud', 'hub', '/apps/instance/?id=nextcloud'],
    ['hub', 'apps/nextcloud/settings/smtp_host', 'hub', '/apps/instance/?id=nextcloud&tab=settings&opt=smtp_host'],
    ['hub', 'marketplace?filter=mail', 'hub', '/apps/marketplace/?filter=mail'],
    ['hub', 'marketplace/stalwart', 'hub', '/apps/marketplace/?id=stalwart'],
    ['hub', 'backups?instance=grafana', 'hub', '/backups/?instance=grafana'],
    ['hub', 'backups/core', 'hub', '/backups/?section=core'],
    ['hub', 'usage/storage', 'hub', '/usage/?view=storage'],
    ['hub', 'access', 'hub', '/access/?section=ssh'],
    ['hub', 'access/ssh/grants', 'hub', '/access/?section=ssh&sub=grants'],
    ['hub', 'access/signins?user=alice', 'hub', '/access/?section=signins&user=alice'],
    ['hub', 'settings/network?add=example.org&provider=porkbun', 'hub', '/settings/?section=network&add=example.org&provider=porkbun'],
    ['hub', 'settings/ai?provider=openai&field=api_key', 'hub', '/settings/?section=ai&provider=openai&field=api_key'],
    ['hub', 'settings/ssh', 'hub', '/settings/?section=ssh'],
    ['hub', 'audit', 'hub', '/audit/'],
    ['hub', 'users', 'people', '/'],
    ['hub', 'users?create&username=bob&email=b%40x', 'people', '/people/?action=new&username=bob&email=b%40x'],
    ['hub', 'users/b%C3%B6b', 'people', '/people/?name=b%C3%B6b'],
    ['hub', 'users/bob?password', 'people', '/people/?name=bob&action=password'],
    ['hub', 'groups/admins', 'people', '/groups/?name=admins'],
    ['hub', 'people/bob', 'people', '/people/?name=bob'],
    ['people', 'groups', 'people', '/groups/'],
    ['people', 'invite?username=bob&groups=a,b', 'people', '/people/?action=new&username=bob&groups=a%2Cb'],
    ['people', 'myapps', 'people', '/my-apps/'],
  ])('from %s: #%s → %s %s', (from, hash, app, path) => {
    expect(resolveLegacyHash(hash, from)).toEqual({ app, path });
  });

  it.each<[App, string]>([
    ['hub', ''],
    ['hub', 'bogus'],
    ['hub', 'ssh'], // removed before the rewrite: no redirect
    ['hub', 'sources'],
    ['hub', 'app/grafana/settings'],
    ['hub', 'usersx'],
    ['hub', 'groupsx'],
    ['hub', 'people'], // the old Hub never sent a bare #people anywhere
    ['hub', 'users/bob?other'],
    ['hub', 'invite'], // the people page's own route only
    ['hub', 'apps/Bad_Id'],
    ['people', 'apps/nextcloud'], // the people page never routed Hub hashes
    ['people', 'users'],
    ['people', 'bogus'],
  ])('from %s: #%s is not an old link', (from, hash) => {
    expect(resolveLegacyHash(hash, from)).toBeNull();
  });

  it('decodes a captured name once and encodes it into its query value', () => {
    expect(resolveLegacyHash('people/a%20b', 'people')).toEqual({ app: 'people', path: '/people/?name=a%20b' });
  });

  it('a capture that is not valid percent-encoding goes to the app home', () => {
    expect(resolveLegacyHash('users/%E0%A4%A', 'hub')).toEqual({ app: 'people', path: '/' });
  });

  describe('a captured name never injects params or path segments', () => {
    it.each([
      ['people/a&admin=1', '/people/?name=a%26admin%3D1'],
      ['people/a%26admin%3D1', '/people/?name=a%26admin%3D1'],
      ['people/a#b', '/people/?name=a%23b'],
      ['people/100%25', '/people/?name=100%25'],
      ['people/../../apps', '/people/?name=..%2F..%2Fapps'],
      ['people/..%2F..%2Fapps', '/people/?name=..%2F..%2Fapps'],
      ['groups/a?b=c&action=new', '/groups/?name=a%3Fb%3Dc%26action%3Dnew'],
    ])('#%s → %s', (hash, path) => {
      expect(resolveLegacyHash(hash, 'people')?.path ?? resolveLegacyHash(hash, 'hub')?.path).toBe(path);
    });

    it('a passed-through query keeps only its allowed keys, and the fixed ones win', () => {
      expect(resolveLegacyHash('settings/network?section=audit&add=a.org&evil=1&token=t%26x%3D1', 'hub')).toEqual({
        app: 'hub',
        path: '/settings/?section=network&add=a.org&token=t%26x%3D1',
      });
      expect(resolveLegacyHash('invite?action=delete&name=root&username=a%2F..', 'people')).toEqual({
        app: 'people',
        path: '/people/?action=new&username=a%2F..',
      });
    });
  });
});

describe('redirectLegacyHash', () => {
  it('same app: a relative path', () => {
    expect(hub('#apps/nextcloud/backups')).toBe('/apps/instance/?id=nextcloud&tab=backups');
    expect(ppl('#groups/admins')).toBe('/groups/?name=admins');
  });

  it('from the Hub to people.<domain>: against the session people_url', () => {
    expect(hub('#users/bob')).toBe('https://people.example.test/people/?name=bob');
    expect(hub('#users')).toBe('https://people.example.test/');
    expect(
      redirectLegacyHash({ hash: '#groups', search: '' }, { app: 'hub', peopleURL: 'https://people.example.test' }),
    ).toBe('https://people.example.test/groups/');
  });

  it.each([
    undefined,
    '',
    'javascript:alert(1)',
    '//evil.test/',
    'ftp://people.example.test/',
    'people.example.test',
    'https://\tevil.test/',
    'https://\nevil.test/',
    'https://people.example.test\n/',
    'https://people.example.test/\r',
    'https://people.example.test /',
    ' https://people.example.test/',
    'https://people.exa\u0000mple.test/',
    'https://people.example.test/\u007f',
    'https://user:pw@people.example.test/',
    'https://user@people.example.test/',
    'https://@people.example.test/',
    'https:\\\\evil.test\\',
    'https:/evil.test/',
    'https:evil.test',
    'HTTPS://PEOPLE.EXAMPLE.TEST/',
    'https://people.example.test:443/',
    'https://people.example.test/?x=1',
    'https://people.example.test/#x',
    'https://people.example.test?',
    'https://[::1/',
  ])(
    'no usable people_url (%j): no redirect',
    (peopleURL) => {
      expect(redirectLegacyHash({ hash: '#users/bob', search: '' }, { app: 'hub', peopleURL })).toBeNull();
    },
  );

  it('a people_url with a path keeps it (trailing slashes trimmed)', () => {
    expect(
      redirectLegacyHash({ hash: '#users', search: '' }, { app: 'hub', peopleURL: 'https://example.test/people//' }),
    ).toBe('https://example.test/people/');
    expect(
      redirectLegacyHash({ hash: '#groups/a', search: '' }, { app: 'hub', peopleURL: 'https://people.example.test:8443/' }),
    ).toBe('https://people.example.test:8443/groups/?name=a');
  });

  it('http people_url only on an http page', () => {
    const loc = { hash: '#users', search: '' };
    expect(redirectLegacyHash({ ...loc, protocol: 'https:' }, { app: 'hub', peopleURL: 'http://p.test/' })).toBeNull();
    expect(redirectLegacyHash({ ...loc, protocol: 'http:' }, { app: 'hub', peopleURL: 'http://p.test/' })).toBe('http://p.test/');
  });

  it('never while a fresh-auth ?code or state is in the URL', () => {
    expect(hub('#apps', '?code=c&state=s')).toBeNull();
    expect(hub('#apps', '?state=s')).toBeNull();
    expect(hub('#users', '?code=c')).toBeNull();
    expect(hub('#apps', '?other=1')).toBe('/apps/');
  });

  it('no hash, or an unknown one: null (the page renders)', () => {
    expect(hub('')).toBeNull();
    expect(hub('#')).toBeNull();
    expect(hub('#bogus')).toBeNull();
  });
});
