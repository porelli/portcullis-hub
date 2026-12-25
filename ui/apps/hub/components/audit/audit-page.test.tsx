/**
 * Plan 8 Task 5: /audit/ (was directory.js renderAudit / loadAudit): the
 * old #tab-audit #audit-root mount, the heading in #pd-audit-h, Refresh
 * (data-act="audit-reload"), the access-log notes (data-audit-incomplete),
 * Older and a failed load.
 */
import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import * as React from 'react';
import { cleanup, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES, stubWide } from '../../test/test-render';
import { json, renderWithSession } from '../../../../packages/ui/test/session-fixture';
import AuditRoute from '../../app/audit/page';
import { AuditPage } from './audit-page';
import { ENTRIES, entry, line, page, serveAudit } from './test-fixtures';

beforeEach(() => {
  stubWide(true);
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const INTRO =
  'Every change made on the Hub and on the people page (people, groups, app settings, AI). Pick \u201cvia AI\u201d to see only the changes made through the Portcullis MCP, or add the AI requests from the access log.';

const rows = () => Array.from(document.querySelectorAll('tbody tr'));
const status = () => document.querySelector('[data-audit-status]')!.textContent;

describe('<AuditPage>', () => {
  it('mounts in #tab-audit #audit-root with the heading in #pd-audit-h', async () => {
    const reads = serveAudit(() => json(page(ENTRIES)));
    const r = renderWithSession(<AuditRoute />);
    await waitFor(() => expect(rows()).toHaveLength(4));
    const root = document.querySelector('#tab-audit > #audit-root')!;
    expect(root).toBeTruthy();
    expect(within(root as HTMLElement).getByRole('heading', { level: 1, name: 'Audit' })).toBeTruthy();
    const h = document.getElementById('pd-audit-h')!;
    expect(root.contains(h)).toBe(true);
    expect(h.textContent).toBe('Audit log (last 100 changes)');
    expect(status()).toBe('Audit log (last 100 changes) · newest first · read just now');
    expect(screen.getByText(INTRO)).toBeTruthy();
    // In order: the filter, then the table.
    const filter = document.getElementById('pd-audit-filter')!;
    expect(filter.compareDocumentPosition(document.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(reads).toEqual([{ filter: 'all', before: null }]);

    // A filter change reads that filter's first page; its heading follows.
    fireEvent.click(screen.getByRole('radio', { name: 'Changes made via AI' }));
    await waitFor(() => expect(h.textContent).toBe('Audit log: changes made via AI (last 100)'));
    await waitFor(() => expect(reads).toEqual([{ filter: 'all', before: null }, { filter: 'ai', before: null }]));
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });

  it('Refresh refetches the first page', async () => {
    const reads = serveAudit((_f, before) =>
      json(before ? page([entry({ target: 'older' })]) : page([entry({ target: 'newest' })], { next: 'c/1' }))
    );
    renderWithSession(<AuditPage />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(rows()).toHaveLength(2));
    const refresh = document.querySelector<HTMLButtonElement>('[data-act="audit-reload"]')!;
    expect(refresh.textContent).toBe('Refresh');
    fireEvent.click(refresh);
    await waitFor(() => expect(reads).toHaveLength(3));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(reads).toEqual([
      { filter: 'all', before: null },
      { filter: 'all', before: 'c/1' },
      { filter: 'all', before: null },
    ]);
    expect(rows()[0]!.textContent).toContain('newest');
  });

  it('incomplete and unavailable notes', async () => {
    serveAudit((f) =>
      f === 'access'
        ? json(page([line(), ENTRIES[1]!], { incomplete: true, access: { state: 'ok' } }))
        : json(page(ENTRIES))
    );
    const r = renderWithSession(<AuditPage />);
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(document.querySelector('[data-audit-incomplete]')).toBeNull();
    expect(document.querySelector('[data-audit-unavailable]')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Via AI, with the AI requests (access log)' }));
    const inc = await waitFor(() => {
      const n = document.querySelector<HTMLElement>('[data-audit-incomplete]');
      expect(n).toBeTruthy();
      return n!;
    });
    expect(inc.textContent).toBe('Some AI requests may be missing: a gate replica\u2019s access log couldn\u2019t all be read right now.');
    await waitFor(() => expect(rows()).toHaveLength(2));
    expect(rows()[0]!.getAttribute('data-audit-source')).toBe('access');
    expect(status()).toBe('Audit log via AI and AI requests (last 100 of each) · newest first · read just now');
    // In order: the filter, the note, the table.
    expect(document.getElementById('pd-audit-filter')!.compareDocumentPosition(inc) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(inc.compareDocumentPosition(document.querySelector('table')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // The access log can't be read: the Hub's fallback, said so; the plain columns.
    const reads = serveAudit(() =>
      json(page([ENTRIES[1]!], { access: { state: 'unavailable', why: '503 no gate data directory' } }))
    );
    renderWithSession(<AuditPage />);
    await waitFor(() => expect(rows()).toHaveLength(1));
    fireEvent.click(screen.getByRole('radio', { name: 'Via AI, with the AI requests (access log)' }));
    const un = await waitFor(() => {
      const n = document.querySelector<HTMLElement>('[data-audit-unavailable]');
      expect(n).toBeTruthy();
      return n!;
    });
    expect(un.textContent).toBe(
      'The AI access log can\u2019t be read right now (503 no gate data directory): showing the changes made via AI only.'
    );
    expect(within(un).getByText('503 no gate data directory').tagName).toBe('CODE');
    expect(document.querySelector('[data-audit-incomplete]')).toBeNull();
    expect(screen.getAllByRole('columnheader').map((c) => c.textContent)).toEqual(['Time', 'Who', 'Action', 'Target', 'Result']);
    // No second URL: the fallback is in the answer.
    expect(reads.map((x) => x.filter)).toEqual(['all', 'access']);
  });

  it('Older appends; the end says so', async () => {
    const reads = serveAudit((_f, before) =>
      json(
        before === 'c/1+2'
          ? page([entry({ target: 'older' })])
          : page(Array.from({ length: 100 }, (_, i) => entry({ target: `t${i}` })), { next: 'c/1+2' })
      )
    );
    const r = renderWithSession(<AuditPage />);
    await waitFor(() => expect(rows()).toHaveLength(100));
    expect(screen.queryByText('That\u2019s the whole audit log.')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(rows()).toHaveLength(101));
    expect(rows()[100]!.textContent).toContain('older');
    expect(screen.queryByRole('button', { name: 'Older' })).toBeNull();
    expect(screen.getByText('That\u2019s the whole audit log.')).toBeTruthy();
    expect(document.getElementById('pd-audit-h')!.textContent).toBe('Audit log (last 101 changes)');
    expect(reads).toEqual([
      { filter: 'all', before: null },
      { filter: 'all', before: 'c/1+2' },
    ]);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    cleanup();

    // Nothing yet: the empty words, no end line.
    serveAudit(() => json(page([])));
    renderWithSession(<AuditPage />);
    await screen.findByText('No changes yet.');
    expect(screen.queryByText('That\u2019s the whole audit log.')).toBeNull();
    fireEvent.click(screen.getByRole('radio', { name: 'Changes made via AI' }));
    await screen.findByText('Nothing made via AI yet');
    expect(screen.getByText('Changes made through the Portcullis MCP show here, with the AI client\u2019s name.')).toBeTruthy();
  });

  it('an empty page with next says the newest part had nothing; Older stays', async () => {
    // The 8 MiB window held no via-AI entry: no items, but a next.
    const reads = serveAudit((_f, before) =>
      json(before ? page([entry({ target: 'older', via: 'ai', client: 'claude-desktop' })]) : page([], { next: 'c/9' }))
    );
    const r = renderWithSession(<AuditPage />);
    await waitFor(() => expect(reads).toHaveLength(1));
    fireEvent.click(screen.getByRole('radio', { name: 'Changes made via AI' }));
    const empty = await waitFor(() => {
      const n = document.querySelector<HTMLElement>('[data-audit-empty]');
      expect(n?.textContent).toBe('Nothing via AI in the newest part of the log.Older looks further back.');
      return n!;
    });
    expect(screen.queryByText('Nothing made via AI yet')).toBeNull();
    const older = screen.getByRole('button', { name: 'Older' });
    expect(empty.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // The empty words' heading follows the page's h1 (ruling R20).
    expect(within(empty).getByRole('heading', { level: 2 }).textContent).toBe('Nothing via AI in the newest part of the log.');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    fireEvent.click(older);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(document.querySelector('[data-audit-empty]')).toBeNull();
    cleanup();

    // The same with the access filter and the log unavailable.
    serveAudit((_f, before) =>
      json(before ? page([]) : page([], { next: 'c/9', access: { state: 'unavailable', why: 'w' } }))
    );
    renderWithSession(<AuditPage />);
    fireEvent.click(await screen.findByRole('radio', { name: 'Via AI, with the AI requests (access log)' }));
    await screen.findByText('Nothing via AI in the newest part of the log.');
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    // Nothing older either: the plain empty words.
    await screen.findByText('Nothing made via AI yet');
  });

  it('a failed load shows Try again', async () => {
    let fail = true;
    const reads = serveAudit(() =>
      fail ? new Response('open audit.jsonl: permission denied', { status: 500 }) : json(page(ENTRIES))
    );
    const r = renderWithSession(<AuditPage />);
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toBe('Failed to load the audit log: 500 open audit.jsonl: permission denied.Try again');
    expect(document.getElementById('pd-audit-h')!.textContent).toBe('Audit log (last 100 changes)');
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
    fail = false;
    fireEvent.click(within(alert).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(reads).toHaveLength(2);
    cleanup();

    // A failed Refresh after a read: the alert as drawn (no rows), Try again reads the first page again.
    fail = false;
    const reads2 = serveAudit((_f, before) =>
      fail
        ? new Response('open audit.jsonl: permission denied', { status: 500 })
        : json(before ? page([entry({ target: 'older' })]) : page(ENTRIES, { next: 'c/1' }))
    );
    renderWithSession(<AuditPage />);
    await waitFor(() => expect(rows()).toHaveLength(4));
    fireEvent.click(screen.getByRole('button', { name: 'Older' }));
    await waitFor(() => expect(rows()).toHaveLength(5));
    fail = true;
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-act="audit-reload"]')!);
    const again = await screen.findByRole('alert');
    expect(again.textContent).toBe('Failed to load the audit log: 500 open audit.jsonl: permission denied.Try again');
    expect(rows()).toHaveLength(0);
    expect(screen.queryByRole('button', { name: 'Older' })).toBeNull();
    fail = false;
    fireEvent.click(within(again).getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(rows()).toHaveLength(4));
    expect(screen.queryByRole('alert')).toBeNull();
    expect(reads2).toEqual([
      { filter: 'all', before: null },
      { filter: 'all', before: 'c/1' },
      { filter: 'all', before: null },
      { filter: 'all', before: null },
    ]);
  });
});
