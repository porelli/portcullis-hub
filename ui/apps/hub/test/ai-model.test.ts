import { describe, it, expect } from 'vitest';
import {
  activityRow,
  companionFacts,
  companionState,
  decisionWord,
  greyedReason,
  isLocalHost,
  providerChoices,
  providerReach,
  restartWarning,
  safeHttps,
  sourceBadge,
} from '../lib/ai/model';
import { aiView, anthropic, companion, line, provider } from '../components/ai/test-fixtures';
import { FAMILY } from './fixtures/instance';

const run = { state: 'enabled' as const };
const stop = { state: 'disabled' as const };

describe('lib/ai/model', () => {
  it('companionFacts: the mockup order, credentials for app tokens only, empty lists left out', () => {
    expect(companionFacts(companion())).toEqual([
      { label: 'MCP URL', codes: ['https://family.example.org/mcp'] },
      { label: 'Server', text: 'a companion container', source: 'https://github.com/example/nextcloud-mcp' },
      { label: 'Identity', text: 'an app token per person, made by the Hub' },
      { label: 'People', text: "4 (the app's settings population: who can use it with AI)" },
      { label: 'Credentials', text: '3 active, 1 being revoked' },
      { label: 'Asks to confirm', codes: ['delete_file', 'share_file'] },
      { label: 'Never allowed', codes: ['admin_users'] },
    ]);
    const f = companionFacts(
      companion({ url: '', kind: 'builtin', source: 'javascript:x', identity_mode: 'identity_headers', confirm: [], never: [] })
    );
    expect(f.map((x) => x.label)).toEqual(['Server', 'Identity', 'People']);
    expect(f[0]).toEqual({ label: 'Server', text: 'built into the app', source: undefined });
    expect(f[1]!.text).toBe('the gate tells the app who the person is (identity headers)');
    expect(companionFacts(companion({ revoking: 0 })).find((x) => x.label === 'Credentials')!.text).toBe('3 active');
    expect(companionFacts(companion({ identity_mode: 'weird' }))[2]!.text).toBe('weird');
  });

  it('companionState and sourceBadge: words for every status', () => {
    const v = aiView();
    expect(companionState(companion({ status: 'on' }), v)).toEqual({
      word: 'on',
      tone: 'ok',
      sentence: 'On: AI assistants of the people below can use it.',
    });
    expect(companionState(companion({ status: 'failed' }), v).tone).toBe('bad');
    expect(companionState(companion({ status: 'unavailable' }), { master_off: false, refused: 'no access group' }).sentence).toBe(
      'On, but unavailable now: no access group'
    );
    expect(companionState(companion({ status: 'unavailable' }), { master_off: true, refused: '' }).sentence).toBe(
      'On, but unavailable now: AI support is off on this Portcullis.'
    );
    expect(companionState(companion({ status: 'new-thing' }), v)).toEqual({ word: 'new-thing', tone: 'off', sentence: '' });
    expect(sourceBadge({ upstream: 'official' }).word).toBe('official');
    expect(sourceBadge({ upstream: 'community' })).toEqual({
      word: 'community',
      sentence: 'A community MCP server, vetted for this template.',
      tone: 'warn',
    });
  });

  it('activityRow: (no valid token), unknown, the tool or the method', () => {
    expect(activityRow(line())).toEqual({
      time: '2026-12-22T07:58:00',
      person: 'lea',
      client: 'claude-desktop',
      what: FAMILY + '__list_files',
      via: 'nextcloud-mcp · gate',
      decision: 'allow',
    });
    const r = activityRow(line({ user: '', client: '', tool: '', method: 'tools/list', companion: '' }));
    expect([r.person, r.client, r.what, r.via]).toEqual(['(no valid token)', 'unknown', 'tools/list', 'gate']);
  });

  it('decisionWord: always a word', () => {
    expect(decisionWord('allow')).toEqual({ word: '✓ allowed', tone: 'ok' });
    expect(decisionWord('rate_limited')).toEqual({ word: 'rate limited', tone: 'warn' });
    expect(decisionWord('confirm:abc')).toEqual({ word: '⏸ waiting for confirmation', tone: 'info' });
    expect(decisionWord('deny:never allowed')).toEqual({ word: '✗ denied: never allowed', tone: 'bad' });
    expect(decisionWord('other')).toEqual({ word: 'other', tone: 'off' });
    expect(decisionWord('')).toEqual({ word: 'unknown', tone: 'off' });
  });

  it('decisionWord: a write timeout after its allow is "answer cut off", without it a refusal', () => {
    const cut = { word: 'answer cut off: the client stopped reading', tone: 'warn' };
    expect(decisionWord('deny:write_timeout', 'allow')).toEqual(cut);
    expect(decisionWord('deny:write_timeout')).toEqual({ word: '✗ denied: write_timeout', tone: 'bad' });
    // after on any other decision changes nothing.
    expect(decisionWord('deny:timeout', 'allow')).toEqual({ word: '✗ denied: timeout', tone: 'bad' });
    expect(decisionWord('allow', 'allow')).toEqual({ word: '✓ allowed', tone: 'ok' });
    expect(decisionWord('deny:write_timeout', 'deny').word).toBe('✗ denied: write_timeout');
    const r = activityRow(line({ decision: 'deny:write_timeout', decision_kind: 'deny', deny_code: 'write_timeout', after: 'allow' }));
    expect(decisionWord(r.decision, r.after)).toEqual(cut);
  });

  it('restartWarning: only while running and not greyed; router labels only through the gate', () => {
    const v = aiView();
    expect(restartWarning(run, v)).toBe(
      'The app is running: switching AI support on or off, or changing its mode, restarts it (its router labels change).'
    );
    expect(restartWarning(stop, v)).toBeNull();
    expect(restartWarning(run, { ...v, master_off: true })).toBeNull();
    expect(restartWarning(run, { ...v, refused: 'x' })).toBeNull();
    expect(restartWarning(run, { ...v, companions: [companion({ identity_mode: 'app_oauth' })] })).toBe(
      'The app is running: switching AI support on or off, or changing its mode, restarts it.'
    );
    expect(greyedReason({ master_off: false, refused: '' })).toBe('');
    expect(greyedReason({ master_off: false, refused: 'no group' })).toBe("AI support can't be switched on: no group");
  });

  it('providerReach: your network or not, by host', () => {
    expect(providerReach(provider())).toBe('Requests go to ollama.lan (your network).');
    expect(providerReach(anthropic)).toBe('Requests leave your network for api.anthropic.com.');
    expect(providerReach(provider({ base_url: 'https://openrouter.ai/api/v1' }))).toBe(
      'Requests leave your network for openrouter.ai.'
    );
    // A host it can't place counts as remote (never overstates privacy).
    expect(providerReach(provider({ base_url: 'http://gpu-box.example.net:8000' }))).toBe(
      'Requests leave your network for gpu-box.example.net.'
    );
    expect(providerReach(provider({ base_url: 'http://192.168.1.20:8000' }))).toBe('Requests go to 192.168.1.20 (your network).');
    expect(providerReach(provider({ kind: 'litellm', base_url: undefined, instance: 'litellm' }))).toBe(
      'Requests go to litellm (your network), which forwards them to the providers configured in it.'
    );
    expect(providerReach(provider({ kind: 'bedrock', base_url: undefined, region: 'eu-west-1' }))).toBe(
      'Requests leave your network for bedrock-runtime.eu-west-1.amazonaws.com.'
    );
    expect(providerReach(provider({ kind: 'openai_compatible', base_url: 'not a url', label: 'Mine' }))).toBe(
      'What people send on the AI page, and what their apps return to it, goes to Mine.'
    );
    for (const h of ['localhost', 'ollama', '10.0.0.5', '172.16.0.1', '[::1]', 'fd12::1', 'box.home.arpa']) expect(isLocalHost(h)).toBe(true);
    for (const h of ['8.8.8.8', '172.32.0.1', 'api.openai.com', '']) expect(isLocalHost(h)).toBe(false);
  });

  it('providerChoices and safeHttps', () => {
    const google = provider({ name: 'gem', kind: 'google' });
    const r = providerChoices({ provider_kinds: { openai_compatible: 'many' }, providers: ['ollama', 'gone'] }, [provider(), google]);
    expect(r.usable.map((p) => p.name)).toEqual(['ollama']);
    expect(r.gone).toEqual(['gone']);
    expect(safeHttps('https://x.example/a')).toBe(true);
    expect(safeHttps('http://x.example')).toBe(false);
    expect(safeHttps('https://x" onmouseover="y')).toBe(false);
  });
});
