import { describe, it, expect } from 'vitest';
import type { AccessLine, AuditEntry, AuditItem, AuditPage } from '@portcullis/api';
import { FILTERS, RESULT, accessWhat, columns, decisionWords, emptyWords, heading, resultWords } from '../lib/audit/model';

const T = '2026-12-22T11:40:00Z';
const entry = (n: number): AuditItem => ({
  source: 'audit',
  time: T,
  entry: { time: T, actor: 'admin', action: 'instance.enable', target: 'immich-' + n, result: 'ok' } as AuditEntry,
});
const LINE: AccessLine = {
  time: T,
  user: 'alice',
  client: 'Claude',
  resource: 'immich',
  instance: 'immich',
  companion: '',
  via: 'mcp',
  method: 'tools/call',
  tool: 'search',
  args_sha256: '',
  decision: 'allow',
  upstream_status: 0,
  duration_ms: 3,
  decision_kind: 'allow',
};
const line = (): AuditItem => ({ source: 'access', time: T, line: LINE });
const page = (items: AuditItem[], next?: string): AuditPage => ({ items, incomplete: false, ...(next ? { next } : {}) });
const many = (n: number, f: (i: number) => AuditItem) => Array.from({ length: n }, (_, i) => f(i));

describe('audit model', () => {
  it('the filters, all standing for the old empty value', () => {
    expect(FILTERS).toEqual([
      ['all', 'All changes'],
      ['ai', 'Changes made via AI'],
      ['access', 'Via AI, with the AI requests (access log)'],
    ]);
  });

  it('headings per filter and after Older', () => {
    // One page (or none yet): the old texts, even when the page holds fewer than 100.
    expect(heading('all', [])).toBe('Audit log (last 100 changes)');
    expect(heading('all', [page(many(3, entry))])).toBe('Audit log (last 100 changes)');
    expect(heading('ai', [page(many(100, entry), 'c1')])).toBe('Audit log: changes made via AI (last 100)');
    expect(heading('access', [page([...many(100, entry), ...many(100, line)], 'c1')])).toBe(
      'Audit log via AI and AI requests (last 100 of each)'
    );
    // Older added pages: the loaded count, counted from what is loaded.
    expect(heading('all', [page(many(100, entry), 'c1'), page(many(42, entry))])).toBe(
      'Audit log (last 142 changes)'
    );
    expect(heading('ai', [page(many(100, entry), 'c1'), page(many(7, entry))])).toBe(
      'Audit log: changes made via AI (last 107)'
    );
    expect(
      heading('access', [page([...many(100, entry), ...many(100, line)], 'c1'), page([...many(50, entry), ...many(50, line)])])
    ).toBe('Audit log via AI and AI requests (last 150 of each)');
    // The Hub trims an access page to keep time order: the counts differ.
    expect(
      heading('access', [page([...many(100, entry), ...many(80, line)], 'c1'), page([...many(20, entry), ...many(9, line)])])
    ).toBe('Audit log via AI and AI requests (last 120 changes and 89 AI requests)');
  });

  it('results and decisions in words', () => {
    expect(RESULT).toEqual({
      ok: { word: 'ok', variant: 'success' },
      refused: { word: 'refused', variant: 'warn' },
      error: { word: 'error', variant: 'danger' },
    });
    expect(resultWords('ok')).toEqual({ word: 'ok', variant: 'success' });
    expect(resultWords('refused')).toEqual({ word: 'refused', variant: 'warn' });
    expect(resultWords('error')).toEqual({ word: 'error', variant: 'danger' });
    expect(resultWords('odd')).toEqual({ word: 'odd', variant: 'secondary' });
    expect(resultWords('toString')).toEqual({ word: 'toString', variant: 'secondary' });

    expect(decisionWords('allow')).toEqual({ word: 'allowed', variant: 'success' });
    expect(decisionWords('rate_limited')).toEqual({ word: 'rate limited', variant: 'warn' });
    expect(decisionWords('confirm:abc')).toEqual({ word: 'waiting for confirmation', variant: 'info' });
    expect(decisionWords('deny:read-only tools')).toEqual({ word: 'denied: read-only tools', variant: 'danger' });
    expect(decisionWords('weird')).toEqual({ word: 'weird', variant: 'secondary' });
    expect(decisionWords('')).toEqual({ word: '', variant: 'secondary' });
    for (const d of ['allow', 'confirm:x', 'deny:y']) expect(decisionWords(d).word).not.toMatch(/[✓✗⏸]/);
    // A write timeout after its request's allow (after: 'allow'): the answer was cut off, not denied.
    expect(decisionWords('deny:write_timeout', 'allow')).toEqual({
      word: 'answer cut off: the client stopped reading',
      variant: 'warn',
    });
    expect(decisionWords('deny:write_timeout')).toEqual({ word: 'denied: write_timeout', variant: 'danger' });
    expect(decisionWords('deny:timeout', 'allow')).toEqual({ word: 'denied: timeout', variant: 'danger' });
  });

  it('what an AI request did: instance__tool, the tool, or the method', () => {
    expect(accessWhat(LINE)).toBe('immich__search');
    expect(accessWhat({ ...LINE, instance: '' })).toBe('search');
    expect(accessWhat({ ...LINE, tool: '' })).toBe('tools/call');
  });

  it('columns follow the filter and the access state', () => {
    const plain = ['Time', 'Who', 'Action', 'Target', 'Result'];
    const access = ['Time', 'Who (client)', 'Action or AI request', 'Target or resource', 'Result or decision'];
    expect(columns('all')).toEqual(plain);
    expect(columns('ai', 'ok')).toEqual(plain);
    expect(columns('access', 'ok')).toEqual(access);
    expect(columns('access')).toEqual(access);
    expect(columns('access', 'unavailable')).toEqual(plain);
  });

  it('the empty words', () => {
    expect(emptyWords('all')).toEqual({ title: 'No changes yet.' });
    const ai = {
      title: 'Nothing made via AI yet',
      body: 'Changes made through the Portcullis MCP show here, with the AI client\u2019s name.',
    };
    expect(emptyWords('ai')).toEqual(ai);
    expect(emptyWords('access')).toEqual(ai);
    // An empty page with next (ruling R19): Older looks further back.
    const more = { title: 'Nothing via AI in the newest part of the log.', body: 'Older looks further back.' };
    expect(emptyWords('ai', true)).toEqual(more);
    expect(emptyWords('access', true)).toEqual(more);
    expect(emptyWords('all', true)).toEqual({ title: 'No changes yet.' });
  });
});
