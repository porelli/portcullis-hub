/**
 * Plan 7g Task 4: the last sync under Sync all (was loadSourceSync): the
 * summary in words with its state as a badge word, then the apps without a
 * valid template as a red note. No sync yet: "No sync since the Hub started.".
 */
import { describe, it, expect, afterEach, beforeEach, vi } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { SyncStatus } from './sync-status';
import { axeClean, freezeDate, mockLast, renderSources, serveSources } from './test-helpers';

beforeEach(freezeDate);
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const box = () => document.querySelector<HTMLElement>('#source-sync-status')!;

describe('<SyncStatus>', () => {
  it('summary, badge word and missing apps', async () => {
    serveSources();
    const { container } = renderSources(<SyncStatus last={mockLast()} />);
    await waitFor(() =>
      expect(box().querySelector('[data-src-summary]')?.textContent).toBe(
        'Last sync (start-up): incomplete · 22 Dec, 06:00 · portcullis updated to 3f4edb3e1a2c; my-templates kept the previous version.'
      )
    );
    const badge = box().querySelector('[data-src-state]')!;
    expect(badge.textContent).toBe('incomplete');
    expect(badge.getAttribute('data-src-state')).toBe('incomplete');
    expect(badge.className).toContain('bg-warn');
    const missing = box().querySelector('[data-src-missing]')!;
    expect(missing.textContent).toBe('Enabled apps without a valid template (denied until fixed): recipes.');
    expect(missing.className).toContain('text-danger-text');
    await axeClean(container);
  });

  it('ok is a success badge, running… a secondary one; no missing note', async () => {
    serveSources();
    const r = renderSources(<SyncStatus last={mockLast({ ok: true, trigger: 'api', missing_templates: [] })} />);
    await waitFor(() => expect(box().querySelector('[data-src-state]')?.textContent).toBe('ok'));
    expect(box().querySelector('[data-src-state]')!.className).toContain('bg-success');
    expect(box().textContent).toContain('Last sync (Sync all): ok');
    expect(box().querySelector('[data-src-missing]')).toBeNull();
    r.unmount();
    renderSources(<SyncStatus last={mockLast({ running: true, finished_at: '0001-01-01T00:00:00Z', sources: [] })} />);
    await waitFor(() => expect(box().querySelector('[data-src-state]')?.textContent).toBe('running…'));
    expect(box().querySelector('[data-src-state]')!.className).toContain('bg-surface-2');
    expect(box().querySelector('[data-src-summary]')!.textContent).toBe('Last sync (start-up): running… · 22 Dec, 05:59.');
  });

  it('no sync since the Hub started', async () => {
    serveSources({ last: null });
    renderSources(<SyncStatus last={null} />);
    await waitFor(() => expect(box().textContent).toBe('No sync since the Hub started.'));
    expect(box().querySelector('[data-src-state]')).toBeNull();
  });
});
