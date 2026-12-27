/**
 * Plan 9f Task 2: the "Connect your AI" models (web/myai.js; the old
 * TestMyAICardCovers and TestMyAICardServerNames, case for case), the
 * decisions in words from decision_kind / deny_code (Review Focus 3) and
 * the https-only URLs.
 */
import { describe, it, expect } from 'vitest';
import type { AccessLine, MyApp, MyAICompanion } from '@portcullis/api';
import {
  AGGREGATE_SERVER,
  aiApps,
  companionKey,
  coverage,
  decisionOf,
  domainOf,
  httpsURL,
  joinNames,
  kindOfDecision,
  lineName,
  serverName,
  serverNames,
} from '../lib/my-apps/ai';
import { connWords } from '../lib/my-apps/when';

function comp(name: string, label: string, mode: string, identity: string, aggregate: boolean): MyAICompanion {
  return {
    name,
    label,
    url: 'https://x.example.org/' + name,
    identity_mode: identity,
    mode,
    official: true,
    aggregate,
  };
}

function app(id: string, name: string, companions: MyAICompanion[]): MyApp {
  return { id, name, icon: '', url: '', values: [], entries: [], credentials: [], ai: { companions } };
}

function line(over: Partial<AccessLine>): AccessLine {
  return {
    time: '2026-12-22T10:00:00Z',
    user: 'bob',
    client: 'portcullis-ai-claude',
    resource: '',
    instance: 'nextcloud',
    companion: 'files',
    via: 'aggregate',
    method: 'tools/call',
    tool: 'list_files',
    args_sha256: '',
    decision: 'allow',
    upstream_status: 200,
    duration_ms: 3,
    decision_kind: 'allow',
    ...over,
  };
}

describe('Connect your AI models', () => {
  it('covers only aggregate companions, the rest separate', () => {
    const apps = aiApps([
      app('aiapp', 'AI App', [
        comp('tok', 'Tokens', 'read_write', 'app_token', true),
        comp('wiki', 'Wiki <b>', 'read_only', 'identity_headers', false),
      ]),
      app('homeauto', 'Home Assistant', [comp('oauth', 'Home Assistant', 'read_write', 'app_oauth', false)]),
      app('notes', 'Notes', [comp('n', 'Notes', 'read_only', 'identity_headers', false)]),
      { ...app('plain', 'Plain', []), ai: undefined },
    ]);
    expect(apps.map((a) => a.id)).toEqual(['aiapp', 'homeauto', 'notes']);
    const { covered, separate } = coverage(apps);
    expect(covered).toEqual(['AI App']);
    // "Wiki <b>" stays a plain string (drawn as text).
    expect(separate).toEqual(['Wiki <b>', 'Home Assistant', 'Notes']);
    expect(joinNames(separate)).toBe('Wiki <b>, Home Assistant and Notes');
    expect(joinNames(['A', 'B'])).toBe('A and B');
    expect(joinNames(['A'])).toBe('A');
    expect(joinNames([])).toBe('');
    // Tokens is covered: its app is named once.
    expect(
      coverage(
        aiApps([
          app('x', 'X', [
            comp('a', 'A', 'read_only', 'app_token', true),
            comp('b', 'B', 'read_only', 'app_token', true),
          ]),
        ])
      ).covered
    ).toEqual(['X']);
  });

  it('server names unique, never portcullis-apps', () => {
    const apps = aiApps([
      app('gitea', 'Gitea', [comp('gitea', 'Gitea', 'read_write', 'app_token', true)]),
      app('gitea-b', 'Gitea B', [comp('gitea', 'Gitea', 'read_write', 'app_token', true)]),
      app('grafana', 'Grafana', [comp('graf', 'Grafana', 'read_only', 'app_token', true)]),
      app('pa', 'PA', [comp('pa', 'Portcullis Apps', 'read_only', 'app_token', true)]),
    ]);
    const names = serverNames(apps);
    expect(names.get(companionKey('gitea', 'gitea'))).toBe('gitea-gitea');
    expect(names.get(companionKey('gitea-b', 'gitea'))).toBe('gitea-gitea-b');
    expect(names.get(companionKey('grafana', 'graf'))).toBe('grafana');
    expect(names.get(companionKey('pa', 'pa'))).toBe('portcullis-apps-pa');
    const all = [...names.values()];
    expect(new Set(all).size).toBe(all.length);
    expect(all).not.toContain(AGGREGATE_SERVER);
    expect(serverName('Nextcloud · Family')).toBe('nextcloud-family');
    expect(serverName('***')).toBe('portcullis-app');
  });

  it('decisions as words, links only for a valid id', () => {
    expect(decisionOf(line({}))).toEqual({ kind: 'allow', words: 'allowed' });
    expect(decisionOf(line({ decision: 'rate_limited', decision_kind: 'rate_limited' }))).toEqual({
      kind: 'rate_limited',
      words: 'rate limited',
    });
    expect(
      decisionOf(line({ decision: 'confirm:7Q2M-KDWX', decision_kind: 'confirm', confirmation_id: '7Q2M-KDWX' }))
    ).toEqual({ kind: 'confirm', words: 'waiting for your confirmation', confirmation: '7Q2M-KDWX' });
    // A confirmation id that fails Plan 8's pattern: no link.
    for (const id of ['<b>', '', 'ABC1', 'a'.repeat(65), '7Q2M KDWX']) {
      const d = decisionOf(line({ decision: 'confirm:x', decision_kind: 'confirm', confirmation_id: id }));
      expect(d.kind).toBe('confirm');
      expect(d.confirmation).toBeUndefined();
    }
    expect(decisionOf(line({ decision: 'confirm:x', decision_kind: 'confirm' })).confirmation).toBeUndefined();
    expect(decisionOf(line({ decision: 'deny:read_only', decision_kind: 'deny', deny_code: 'read_only' })).words).toBe(
      'refused: read only'
    );
    // A deny code that fails the pattern, or none: just "refused".
    expect(decisionOf(line({ decision: 'deny:x', decision_kind: 'deny', deny_code: '<b>' }))).toEqual({
      kind: 'deny',
      words: 'refused',
    });
    expect(decisionOf(line({ decision: 'deny:x', decision_kind: 'deny', deny_code: undefined })).words).toBe('refused');
    // An unknown kind: other, the raw decision as text.
    expect(
      decisionOf(line({ decision: 'quarantine', decision_kind: 'quarantine' as AccessLine['decision_kind'] }))
    ).toEqual({ kind: 'other', words: 'quarantine' });
    expect(decisionOf(line({ decision: '<img src=x>', decision_kind: 'other' }))).toEqual({
      kind: 'other',
      words: '<img src=x>',
    });
    // A write timeout after its request's allow (after: 'allow'): the answer was cut off, not refused.
    const wt = { decision: 'deny:write_timeout', decision_kind: 'deny' as const, deny_code: 'write_timeout' };
    expect(decisionOf(line({ ...wt, after: 'allow' }))).toEqual({
      kind: 'cut_off',
      words: 'answer cut off: the client stopped reading',
    });
    expect(decisionOf(line(wt))).toEqual({ kind: 'deny', words: 'refused: write timeout' });
    expect(
      decisionOf(line({ decision: 'deny:timeout', decision_kind: 'deny', deny_code: 'timeout', after: 'allow' }))
    ).toEqual({ kind: 'deny', words: 'refused: timeout' });
    expect(lineName(line({}))).toBe('nextcloud__list_files');
    expect(lineName(line({ instance: '', tool: 'my_apps' }))).toBe('my_apps');
    expect(lineName(line({ tool: '', method: 'tools/list' }))).toBe('tools/list');
    expect(lineName(line({ instance: '', tool: '__proto__' }))).toBe('__proto__');
  });

  it('the structured field wins; the split is only a fallback', () => {
    // decision_kind beats the text.
    expect(decisionOf(line({ decision: 'allow', decision_kind: 'deny', deny_code: 'scope' }))).toEqual({
      kind: 'deny',
      words: 'refused: scope',
    });
    expect(decisionOf(line({ decision: 'deny:scope', decision_kind: 'allow' })).kind).toBe('allow');
    // No decision_kind (an older Hub or fixture): the split, failing closed.
    const bare = (decision: string, confirmation_id?: string) => {
      const l: Partial<AccessLine> = line({ decision, confirmation_id });
      delete l.decision_kind;
      return decisionOf(l as AccessLine);
    };
    expect(bare('deny:read_only')).toEqual({ kind: 'deny', words: 'refused: read only' });
    expect(bare('deny:Bad')).toEqual({ kind: 'other', words: 'deny:Bad' });
    expect(bare('deny:')).toEqual({ kind: 'other', words: 'deny:' });
    expect(bare('allow')).toEqual({ kind: 'allow', words: 'allowed' });
    expect(bare('Allow')).toEqual({ kind: 'other', words: 'Allow' });
    expect(bare('rate_limited').kind).toBe('rate_limited');
    expect(bare('confirm:7Q2M-KDWX', '7Q2M-KDWX')).toEqual({
      kind: 'confirm',
      words: 'waiting for your confirmation',
      confirmation: '7Q2M-KDWX',
    });
    expect(bare('confirm:').kind).toBe('other');
    expect(bare('quarantine')).toEqual({ kind: 'other', words: 'quarantine' });
    expect(kindOfDecision('deny:' + 'a'.repeat(33)).kind).toBe('other');
  });

  it('https only', () => {
    expect(httpsURL('https://mcp.example.org/mcp')).toBe('https://mcp.example.org/mcp');
    for (const u of [
      'http://mcp.example.org/mcp',
      'https://a b',
      'javascript:alert(1)',
      'https://a"b',
      '',
      null,
      undefined,
    ]) {
      expect(httpsURL(u)).toBe('');
    }
    expect(domainOf('https://mcp.example.org/mcp')).toBe('example.org');
    expect(domainOf('https://ai.example.org/mcp')).toBe('ai.example.org');
    expect(domainOf('nope')).toBe('');
  });

  it('connection words', () => {
    const day = (iso: string | null | undefined) => (iso === 'C' ? '2 Dec' : '2 Jan');
    const hub = { ago: () => '14 minutes ago' };
    expect(connWords({ consented_at: 'C', last_used_at: 'L', expires_at: 'E' }, day, hub)).toBe(
      'connected 2 Dec · last used 14 minutes ago · until 2 Jan'
    );
    expect(connWords({ consented_at: 'C', last_used_at: null, expires_at: null }, day, hub)).toBe('connected 2 Dec');
  });
});
