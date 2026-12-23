import { describe, it, expect } from 'vitest';
import type { EnvRowView } from '@portcullis/api';
import { ENV_NAME_MSG, ENV_NAME_RE, HUB_LOCK, SETTING_LOCK, envNameRefusal, envRows } from '../lib/expert/env';

const row = (o: Partial<EnvRowView>): EnvRowView => ({
  name: 'X',
  default: '',
  source: 'template',
  value: '',
  overridden: false,
  hub_set: false,
  secret: false,
  ...o,
});

describe('lib/expert/env', () => {
  it('env rows: sources, states and locks with links', () => {
    const rows = envRows({
      rows: [
        row({ name: 'PHP_MEMORY_LIMIT', default: '512M', value: '1G', overridden: true }),
        row({ name: 'OVERWRITEPROTOCOL', default: 'https' }),
        row({ name: 'EMPTY_ONE', default: '' }),
        row({ name: 'NEXTCLOUD_TRUSTED_DOMAINS', default: 'family.example.org', source: 'hub', hub_set: true }),
        row({ name: 'SMTP_HOST', default: 'mail.example.org', source: 'option', hub_set: true }),
        row({ name: 'POSTGRES_PASSWORD', default: '[set]', source: 'hub', hub_set: true, secret: true }),
        row({ name: 'UNSET_SECRET', default: '', source: 'template', hub_set: true, secret: true }),
        row({ name: 'MY_DEBUG_FLAG', source: 'custom', value: 'true', overridden: true }),
        row({ name: 'STALE', default: 'x', source: 'hub', hub_set: true, overridden: true, value: 'y' }),
      ],
    });
    expect(rows.map((r) => [r.name, r.source, r.state])).toEqual([
      ['PHP_MEMORY_LIMIT', 'template', 'overridden'],
      ['OVERWRITEPROTOCOL', 'template', 'default'],
      ['EMPTY_ONE', 'template', 'default'],
      ['NEXTCLOUD_TRUSTED_DOMAINS', 'hub', 'default'],
      ['SMTP_HOST', 'settings', 'default'],
      ['POSTGRES_PASSWORD', 'hub', 'default'],
      ['UNSET_SECRET', 'template', 'default'],
      ['MY_DEBUG_FLAG', 'yours', 'added'],
      ['STALE', 'hub', 'overridden'],
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(by.PHP_MEMORY_LIMIT).toMatchObject({ default: '512M', value: '1G', secret: false });
    expect(by.PHP_MEMORY_LIMIT!.locked).toBeUndefined();
    expect(by.OVERWRITEPROTOCOL!.value).toBeUndefined();
    expect(by.EMPTY_ONE!.default).toBe('');
    expect(by.MY_DEBUG_FLAG!.default).toBeUndefined();
    expect(by.MY_DEBUG_FLAG!.value).toBe('true');

    expect(by.NEXTCLOUD_TRUSTED_DOMAINS!.locked).toEqual({ why: HUB_LOCK });
    expect(HUB_LOCK).toBe("set by the Hub — can't be overridden");
    expect(by.SMTP_HOST!.locked).toEqual({ why: SETTING_LOCK, link: '?tab=settings' });
    expect(SETTING_LOCK).toBe('set by a setting — change it under Settings');

    // A secret's default stays masked; its value is never carried.
    expect(by.POSTGRES_PASSWORD).toMatchObject({ default: 'set (hidden)', secret: true, locked: { why: HUB_LOCK } });
    expect(by.POSTGRES_PASSWORD!.value).toBeUndefined();
    expect(by.UNSET_SECRET).toMatchObject({ default: 'not set', secret: true, locked: { why: HUB_LOCK } });
    expect(JSON.stringify(rows)).not.toContain('[set]');

    // A stored override the rules now refuse: locked, overridden (Reset stays).
    expect(by.STALE).toMatchObject({ state: 'overridden', locked: { why: HUB_LOCK } });
  });

  it('a secret row never carries a value, even one the server sent', () => {
    const [r] = envRows({ rows: [row({ name: 'S', secret: true, hub_set: true, overridden: true, value: 'leak' })] });
    expect(r!.value).toBeUndefined();
    expect(JSON.stringify(r)).not.toContain('leak');
  });

  it('name rule: the server’s (A–Z, a–z, 0–9 and _, up to 128), never PORTCULLIS_', () => {
    // internal/hub/envoverrides.go envOverrideNameRe.
    expect(ENV_NAME_RE.source).toBe('^[A-Za-z_][A-Za-z0-9_]{0,127}$');
    expect(ENV_NAME_MSG).toBe('MY_VARIABLE: names are A–Z, a–z, 0–9 and “_” (up to 128), and can\'t start with PORTCULLIS_.');
    const long = 'A'.repeat(129);
    for (const bad of ['1X', '9X', 'A-B', 'A B', long, 'PORTCULLIS_X', 'PORTCULLIS_']) {
      expect(envNameRefusal(bad)).toBe(bad + ": names are A–Z, a–z, 0–9 and “_” (up to 128), and can't start with PORTCULLIS_.");
    }
    // An empty name: the placeholder's name stands in.
    expect(envNameRefusal('')).toBe(ENV_NAME_MSG);
    for (const ok of ['MY_VARIABLE', 'http_proxy', 'my_var', '_X', 'A1', 'PORTCULLISX', 'A'.repeat(128)]) expect(envNameRefusal(ok)).toBeNull();
  });

  it('source lookup reads only its own keys', () => {
    const [a, b] = envRows({
      rows: [row({ name: 'A', source: 'constructor' as never }), row({ name: 'B', source: 'toString' as never })],
    });
    expect(a).toMatchObject({ source: 'hub', locked: { why: HUB_LOCK } });
    expect(b).toMatchObject({ source: 'hub', locked: { why: HUB_LOCK } });
  });
});
