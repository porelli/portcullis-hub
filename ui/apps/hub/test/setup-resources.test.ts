import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import type { CatalogEntry, UsageView } from '@portcullis/api';
import { hostFree, setupNeedsUsage, setupWarnings } from '../lib/setup/resources';
import { MemoryHint } from '../components/settings/editors/memory-hint';

afterEach(cleanup);

const GiB = 2 ** 30;

function tpl(resources?: { min_memory_mib?: number; min_disk_gib?: number }, options: unknown[] = []): CatalogEntry {
  return {
    id: 'nextcloud',
    template: 'nextcloud',
    manifest: { name: 'Nextcloud', instances: 'multi', resources, settings: { options } },
  } as unknown as CatalogEntry;
}

function usage(memory: number | null, used: number | null, disk: number | null): UsageView {
  return {
    hosts: { primary: { name: 'primary', memory_bytes: memory, mem_used_bytes: used, disk_free_bytes: disk } },
  } as unknown as UsageView;
}

describe('setup resources', () => {
  it('resource warnings', () => {
    // TestSetupResourceWarningsNode: 2 GiB RAM, 12 GiB free disk against 4 GiB / 18 GiB.
    const t = tpl({ min_memory_mib: 4096, min_disk_gib: 18 });
    expect(setupWarnings(t, { freeMem: 2 * GiB, freeDisk: 12 * GiB })).toEqual([
      'This app needs about 4 GiB of RAM; this server has 2 GiB. It may not start or may slow other apps.',
      'This app needs about 18 GiB of free disk; this server has 12 GiB free.',
    ]);
    // Enough: nothing.
    expect(setupWarnings(t, { freeMem: 8 * GiB, freeDisk: 40 * GiB })).toEqual([]);
    // Unknown figures: no warning (never blocks).
    expect(setupWarnings(t, { freeMem: null, freeDisk: null })).toEqual([]);
    // Fractions: one decimal.
    expect(setupWarnings(tpl({ min_memory_mib: 1536 }), { freeMem: 1.25 * GiB, freeDisk: null })).toEqual([
      'This app needs about 1.5 GiB of RAM; this server has 1.3 GiB. It may not start or may slow other apps.',
    ]);
    // The mockup's: 4 GiB against 3 GiB.
    expect(setupWarnings(tpl({ min_memory_mib: 4096 }), { freeMem: 3 * GiB, freeDisk: null })[0]).toBe(
      'This app needs about 4 GiB of RAM; this server has 3 GiB. It may not start or may slow other apps.'
    );
    // The free figures: the primary's memory minus what is in use, and its free disk.
    expect(hostFree(usage(8 * GiB, 5 * GiB, 12 * GiB))).toEqual({ freeMem: 3 * GiB, freeDisk: 12 * GiB });
    expect(hostFree(usage(null, null, null))).toEqual({ freeMem: null, freeDisk: null });
    expect(hostFree(undefined)).toEqual({ freeMem: null, freeDisk: null });
    // GET /api/usage is read only when something needs it.
    expect(setupNeedsUsage(t)).toBe(true);
    expect(setupNeedsUsage(tpl())).toBe(false);
  });

  it('memory hint in the form', () => {
    // TestSetupFormMemoryHint: a setup choice with profile_memory makes the
    // form read the server's free memory, and its hint is said against it.
    const office = {
      key: 'office',
      label: 'Office suite',
      type: 'enum',
      setup: true,
      options: [
        { value: 'collabora', label: 'Collabora' },
        { value: 'none', label: 'None' },
      ],
      profile_memory: { collabora: { bytes: GiB, services: ['office'] } },
    };
    const t = tpl(undefined, [office]);
    expect(setupNeedsUsage(t)).toBe(true);
    // The mockup's line, with enough memory free.
    const ok = render(React.createElement(MemoryHint, { o: office, usage: usage(8 * GiB, 4 * GiB, null) }));
    expect(ok.container.querySelector('[data-mem-hint="collabora"]')!.textContent).toBe('Collabora adds up to 1 GiB of memory (office).');
    expect(ok.container.querySelector('[data-mem-hint="none"]')).toBeNull();
    cleanup();
    // Less free than it adds: the free figure is said.
    const low = render(React.createElement(MemoryHint, { o: office, usage: usage(8 * GiB, 7.5 * GiB, null) }));
    expect(low.container.querySelector('[data-mem-hint="collabora"]')!.textContent).toContain('more than this server has free (512 MiB)');
  });
});
