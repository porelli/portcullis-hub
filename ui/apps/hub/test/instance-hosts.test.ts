import { describe, it, expect } from 'vitest';
import type { CatalogEntry } from '@portcullis/api';
import {
  HOST_LABEL_RE,
  defaultLabel,
  diffHosts,
  domainOptionText,
  fillHostnames,
  hostDomains,
  hostProblem,
  hostRows,
  normHost,
} from '../lib/instance/hosts';
import { pageCatalog } from './fixtures/instance';

/** nextcloud with its two routers, nextcloud's own hostname fixed. */
const fixedNextcloud: CatalogEntry = {
  ...pageCatalog['nextcloud']!,
  manifest: { ...pageCatalog['nextcloud']!.manifest, hosts: { immutable: ['nextcloud'] } },
};
const hosts = { nextcloud: 'family.example.org', office: 'family-office.example.org' };

describe('the host editor model', () => {
  it('HOST_LABEL_RE is the old regex', () => {
    expect(HOST_LABEL_RE.source).toBe('^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$');
    expect(HOST_LABEL_RE.test('family-office')).toBe(true);
    expect(HOST_LABEL_RE.test('-family')).toBe(false);
    expect(HOST_LABEL_RE.test('a.b')).toBe(false);
    expect(normHost('  Family.Example.ORG. ')).toBe('family.example.org');
  });

  it('hostRows: one row per router, sorted, with the old fixed and "Choose carefully" notes', () => {
    expect(hostRows(fixedNextcloud, hosts, true, 'nextcloud-family')).toEqual([
      {
        router: 'nextcloud',
        subdomain: 'cloud-family',
        value: 'family.example.org',
        immutable: true,
        fixed: true,
        note: "Fixed: Nextcloud binds its data to this hostname; it can't change once the instance exists.",
      },
      { router: 'office', subdomain: 'office-family', value: 'family-office.example.org', immutable: false, fixed: false },
    ]);
    // Before the instance exists: nothing is fixed yet, the note warns.
    const fresh = hostRows(fixedNextcloud, {}, false);
    expect(fresh.map((r) => [r.router, r.subdomain, r.value, r.fixed])).toEqual([
      ['nextcloud', 'cloud', '', false],
      ['office', 'office', '', false],
    ]);
    expect(fresh[0]!.note).toBe(
      "Choose carefully: Nextcloud binds its data to this hostname; it can't change after creation."
    );
    // A template without routers has no rows.
    expect(hostRows({ ...fixedNextcloud, host_routers: null }, hosts, true)).toEqual([]);
  });

  it('defaultLabel follows the Hub: <sub>-<suffix>, cut to 63 characters', () => {
    expect(defaultLabel('cloud', 'nextcloud', 'nextcloud')).toBe('cloud');
    expect(defaultLabel('cloud', 'nextcloud', 'nextcloud-family')).toBe('cloud-family');
    expect(defaultLabel('cloud', 'nextcloud', 'other')).toBe('cloud-other');
    const long = defaultLabel('cloud', 'nextcloud', 'nextcloud-' + 'a'.repeat(56) + '-zz');
    expect(long).toBe('cloud-' + 'a'.repeat(56));
    expect(long.length).toBeLessThanOrEqual(63);
    expect(defaultLabel('x'.repeat(62), 'nextcloud', 'nextcloud-family')).toBe('');
  });

  it('Fill hostnames uses the chosen domain and keeps fixed rows', () => {
    const rows = hostRows(fixedNextcloud, hosts, true, 'nextcloud-family');
    expect(fillHostnames(rows, 'family.example.net')).toEqual({
      nextcloud: 'family.example.org',
      office: 'office-family.family.example.net',
    });
    // A row with no default keeps what it has.
    expect(fillHostnames([{ ...rows[1]!, subdomain: '' }], 'example.net')).toEqual({ office: 'family-office.example.org' });
  });

  it('diffHosts compares normalised hostnames', () => {
    expect(diffHosts(hosts, { office: 'Family-Office.example.org.', nextcloud: 'family.example.org' })).toBe(false);
    expect(diffHosts(hosts, { ...hosts, office: 'x.example.org' })).toBe(true);
    expect(diffHosts({ a: '' }, {})).toBe(false);
    expect(diffHosts({ a: 'x.example.org' }, {})).toBe(true);
  });

  it('the domains: the main one first, then the added ones, ready ones assignable', () => {
    const ds = hostDomains('example.org', [
      { name: 'z.example.net', provider: 'p', records_ok: false, cert_not_after: null, last_error: '', state: 'pending', caa_ok: false, dnssec: '' },
      { name: 'example.org', provider: 'p', records_ok: true, cert_not_after: null, last_error: '', state: 'ready', caa_ok: true, dnssec: '' },
      { name: 'family.example.net', provider: 'p', records_ok: true, cert_not_after: null, last_error: '', state: 'ready', caa_ok: true, dnssec: '' },
    ]);
    expect(ds).toEqual([
      { name: 'example.org', main: true, assignable: true },
      { name: 'family.example.net', main: false, state: 'ready', assignable: true },
      { name: 'z.example.net', main: false, state: 'pending', assignable: false },
    ]);
    expect(ds.map(domainOptionText)).toEqual([
      'example.org (main)',
      'family.example.net',
      'z.example.net — not ready (pending)',
    ]);
  });

  it('hostProblem: the old checks before sending', () => {
    const ds = hostDomains('example.org', [
      { name: 'family.example.net', provider: 'p', records_ok: true, cert_not_after: null, last_error: '', state: 'ready', caa_ok: true, dnssec: '' },
      { name: 'z.example.net', provider: 'p', records_ok: false, cert_not_after: null, last_error: '', state: 'pending', caa_ok: false, dnssec: '' },
    ]);
    expect(hostProblem('web', 'family.example.org', ds, false)).toBe('');
    expect(hostProblem('web', 'family.example.net', ds, false)).toBe('');
    expect(hostProblem('web', 'a.family.example.net', ds, false)).toBe('');
    expect(hostProblem('web', '', ds, false)).toBe('web: a hostname is required');
    expect(hostProblem('web', 'a.b.example.org', ds, false)).toBe(
      'web: a.b.example.org — only <label>.example.org; deeper names need an added domain'
    );
    expect(hostProblem('web', 'a.b.family.example.net', ds, false)).toBe(
      "web: a.b.family.example.net — only family.example.net or <label>.family.example.net (the domain's website certificate covers one label)"
    );
    expect(hostProblem('web', 'a.z.example.net', ds, false)).toBe(
      'web: a.z.example.net — domain z.example.net is not ready yet (pending): its records or website certificate (HTTPS) are not OK'
    );
    expect(hostProblem('web', 'a.z.example.net', ds, true)).toBe('');
    expect(hostProblem('web', 'other.test', ds, false)).toBe(
      'web: other.test is neither <label>.example.org nor on an added domain'
    );
  });
});
