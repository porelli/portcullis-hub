/**
 * Plan 5 Task 12: <UsageHead> (web/usage.js headerHtml; usage.html's
 * strip): the picked server's CPUs and memory, its apps' and (on the
 * primary) core's use, the containers not shown and over the limit; a
 * stale sample dimmed with its words; an unverified engine's warning.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../test/test-render';
import { GiB, pageView } from '../../test/fixtures/usage-page';
import { UsageHead } from './usage-head';

afterEach(cleanup);

const txt = (n: Element | null | undefined) => (n?.textContent || '').replace(/\s+/g, ' ').trim();
const parts = (c: HTMLElement) => [...c.querySelectorAll('[data-usage-head] [data-usage-strip] > span')].map(txt);

describe('<UsageHead>', () => {
  it('the strip for the primary, a worker, stale and an unverified engine', async () => {
    const { container, rerender } = render(<UsageHead view={pageView()} server="primary" />);
    expect(parts(container)).toEqual([
      'This server: 8 CPUs, 31.3 GiB',
      'Apps: 1.25 CPU, 10.5 GiB',
      'Core: 0.31 CPU, 3.4 GiB',
      '3 other containers on this engine are not shown',
    ]);
    expect(container.querySelector('[data-usage-stale]')).toBeNull();
    expect(container.querySelector('[data-usage-engine]')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // One not shown, some over the limit.
    rerender(<UsageHead view={pageView({ not_shown: 1, over_limit: 4 })} server="primary" />);
    expect(parts(container).slice(3)).toEqual(['1 other container on this engine is not shown', '4 not measured: over the 256-container limit']);

    // A worker: its name, its apps, no core; an unknown CPU count is "not measured".
    const v = pageView();
    v.hosts.w1 = { ...v.hosts.primary!, name: 'nas <garage>', cpus: null, memory_bytes: 8 * GiB };
    v.apps[2]!.server = 'w1';
    rerender(<UsageHead view={{ ...v, not_shown: 0 }} server="w1" />);
    expect(parts(container)).toEqual(['nas <garage>: not measured, 8.0 GiB', 'Apps: 0.09 CPU, 1.4 GiB']);

    // A stale sample: dimmed, with its words.
    rerender(<UsageHead view={pageView({ stale: true })} server="primary" />);
    const strip = container.querySelector('[data-usage-strip]')!;
    expect(strip.hasAttribute('data-usage-dim')).toBe(true);
    expect(txt(container.querySelector('[data-usage-stale]'))).toBe('stale: no new sample came when one was due, these are the last figures');

    // The engine isn't verified: the old warning.
    rerender(<UsageHead view={pageView({ engine: { runtime: 'docker', verified: false, why: 'the engine says it is <podman>' } })} server="primary" />);
    expect(txt(container.querySelector('[data-usage-engine]'))).toBe(
      'The container engine is not verified: the engine says it is <podman>. The figures below are the last ones measured.'
    );
    expect(container.querySelector('podman')).toBeNull();
    expect(container.querySelector('[style]')).toBeNull();
  });
});
