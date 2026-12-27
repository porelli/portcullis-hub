import { describe, it, expect } from 'vitest';
import { PEOPLE_NAV, peopleNav, otherSites } from './nav';
import type { Session } from '@portcullis/api';
import type { Perm } from './roles';

describe('PEOPLE_NAV', () => {
  it('has all eight items in order', () => {
    expect(PEOPLE_NAV).toHaveLength(8);
    expect(PEOPLE_NAV.map((item) => item.key)).toEqual([
      'people',
      'groups',
      'org',
      'myapps',
      'signin',
      'vpn',
      'ssh',
      'setup',
    ]);
  });

  it('has correct hrefs and labels', () => {
    const items = PEOPLE_NAV;
    expect(items[0]).toMatchObject({
      key: 'people',
      href: '/',
      label: 'People',
      who: 'all',
    });
    expect(items[1]).toMatchObject({
      key: 'groups',
      href: '/groups/',
      label: 'Groups',
      who: 'all',
    });
    expect(items[2]).toMatchObject({
      key: 'org',
      href: '/org/',
      label: 'Org chart',
      who: 'all',
    });
    expect(items[3]).toMatchObject({
      key: 'myapps',
      href: '/my-apps/',
      label: 'My apps',
      who: 'all',
    });
    expect(items[4]).toMatchObject({
      key: 'signin',
      href: '/signin/',
      label: 'Sign-in',
      who: 'all',
    });
    expect(items[5]).toMatchObject({
      key: 'vpn',
      href: '/vpn/',
      label: 'VPN devices',
      who: 'all',
    });
    expect(items[6]).toMatchObject({
      key: 'ssh',
      href: '/ssh/',
      label: 'SSH access',
      who: 'ssh',
    });
    expect(items[7]).toMatchObject({
      key: 'setup',
      href: '/setup/',
      label: 'Setup',
      who: 'admin',
    });
  });
});

describe('peopleNav', () => {
  it('items by role, in order', () => {
    // Bob: no admin, no ssh_access → 6 items
    const bobRoles = { admin: false, perms: new Set<Perm>(['invite']) };
    const bobItems = peopleNav(bobRoles);
    expect(bobItems).toHaveLength(6);
    expect(bobItems.map((item) => item.href)).toEqual(['/', '/groups/', '/org/', '/my-apps/', '/signin/', '/vpn/']);

    // Dana: ssh_access, not admin → 7 items
    const danaRoles = { admin: false, perms: new Set<Perm>(['ssh_access']) };
    const danaItems = peopleNav(danaRoles);
    expect(danaItems).toHaveLength(7);
    expect(danaItems.map((item) => item.href)).toEqual([
      '/',
      '/groups/',
      '/org/',
      '/my-apps/',
      '/signin/',
      '/vpn/',
      '/ssh/',
    ]);

    // Alice: admin → all 8 items
    const aliceRoles = {
      admin: true,
      perms: new Set<Perm>(['ssh_access', 'invite', 'remove', 'edit_details', 'sign_in_help']),
    };
    const aliceItems = peopleNav(aliceRoles);
    expect(aliceItems).toHaveLength(8);
    expect(aliceItems.map((item) => item.href)).toEqual([
      '/',
      '/groups/',
      '/org/',
      '/my-apps/',
      '/signin/',
      '/vpn/',
      '/ssh/',
      '/setup/',
    ]);

    // VPN marked as native
    const roles = { admin: false, perms: new Set<Perm>([]) };
    const items = peopleNav(roles);
    const vpnItem = items.find((item) => item.href === '/vpn/');
    expect(vpnItem).toBeDefined();
    expect(vpnItem!.native).toBe(true);
  });
});

describe('otherSites', () => {
  const baseSession: Session = {
    listener: 'people',
    user: 'test',
    email: 'test@example.org',
    domain: 'example.org',
    portal_name: 'example.org',
    is_admin: false,
    bootstrap_admin: false,
    roles: null,
    impersonation: null,
    fresh_auth: null,
    time_zone: 'UTC',
    hub_url: '',
    people_url: '',
    metrics_url: '',
  };

  it('sites: Portal, Hub for admins, People and Sign-in, the current one marked; unsafe URLs dropped', () => {
    const user = { admin: false, perms: new Set<Perm>([]) };
    const admin = { admin: true, perms: new Set<Perm>([]) };
    const urls = { hub_url: 'https://hub.example.org/', people_url: 'https://people.example.org/' };
    const all = { ...baseSession, domain: 'example.org', ...urls };
    const row = (s: { key: string; href: string; current: boolean }) => [s.key, s.href, s.current];

    // An administrator: the 4, in the old bar's order (web/directory.js).
    expect(otherSites(all, admin, 'people').map(row)).toEqual([
      ['portal', 'https://example.org/', false],
      ['hub', 'https://hub.example.org/', false],
      ['people', 'https://people.example.org/', true],
      ['signin', 'https://people.example.org/signin/', false],
    ]);
    expect(otherSites(all, admin, 'people').map((s) => s.label)).toEqual(['Portal', 'Hub', 'People', 'Sign-in']);
    expect(
      otherSites(all, admin, 'signin')
        .filter((s) => s.current)
        .map((s) => s.key)
    ).toEqual(['signin']);

    // Not an administrator: no Hub link (on people.<domain>).
    expect(otherSites(all, user, 'people').map((s) => s.key)).toEqual(['portal', 'people', 'signin']);
    // On the Hub, the Hub is the current site: shown, marked.
    expect(otherSites(all, user, 'hub').map(row)).toEqual([
      ['portal', 'https://example.org/', false],
      ['hub', 'https://hub.example.org/', true],
      ['people', 'https://people.example.org/', false],
      ['signin', 'https://people.example.org/signin/', false],
    ]);
    // A people_url without its trailing slash still gives /signin/.
    expect(otherSites({ ...all, people_url: 'https://people.example.org' }, user, 'hub').at(-1)!.href).toBe(
      'https://people.example.org/signin/'
    );

    // Unsafe URLs dropped, each on its own.
    const bad = { ...all, hub_url: 'javascript:alert(1)', people_url: '//evil.example/' };
    expect(otherSites(bad, admin, 'people').map((s) => s.key)).toEqual(['portal']);
    expect(otherSites({ ...all, domain: 'ex ample.org' }, admin, 'people').map((s) => s.key)).toEqual([
      'hub',
      'people',
      'signin',
    ]);
    expect(otherSites({ ...baseSession, domain: 'ex ample.org' }, user, 'people')).toHaveLength(0);

    // Every URL from the session (its domain, hub_url, people_url), never the browser's host
    const originalLocation = window.location;
    Object.defineProperty(window, 'location', {
      writable: true,
      value: {
        ...originalLocation,
        host: 'evil.example:9999',
        hostname: 'evil.example',
        protocol: 'https:',
      },
    });
    try {
      const sites6 = otherSites(all, admin, 'hub');
      expect(sites6.map((s) => s.href)).toEqual([
        'https://example.org/',
        'https://hub.example.org/',
        'https://people.example.org/',
        'https://people.example.org/signin/',
      ]);
      for (const s of sites6) expect(s.href).not.toContain('evil.example');
    } finally {
      Object.defineProperty(window, 'location', {
        writable: true,
        value: originalLocation,
      });
    }
  });

  it('allows http on http pages', () => {
    // Save original location
    const originalProtocol = location.protocol;

    // Mock location.protocol for this test
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...window.location, protocol: 'http:' },
    });

    const session = {
      ...baseSession,
      domain: 'localhost',
      hub_url: 'http://localhost:8080/',
    };
    const roles = { admin: true, perms: new Set<Perm>([]) };
    const sites = otherSites(session, roles, 'people');
    expect(sites).toHaveLength(2);
    expect(sites[1]!.href).toBe('http://localhost:8080/');

    // Restore location
    Object.defineProperty(window, 'location', {
      writable: true,
      value: { ...window.location, protocol: originalProtocol },
    });
  });
});
