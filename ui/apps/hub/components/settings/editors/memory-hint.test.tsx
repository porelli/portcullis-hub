import { describe, it, expect, afterEach } from 'vitest';
import * as React from 'react';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { UsageView } from '@portcullis/api';
import { MemoryHint, fmtMem, freeMemory } from './memory-hint';
import { opt } from '../../../test/editor-render';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

const GiB = 2 ** 30;
const usage = (memory_bytes: number | null, mem_used_bytes: number | null) =>
  ({ hosts: { primary: { memory_bytes, mem_used_bytes } } }) as unknown as UsageView;

// TestSettingsMemoryHint's options.
const fts = opt('enum', {
  key: 'fulltext_search',
  options: [
    { value: 'off', label: 'Off' },
    { value: 'on', label: 'On' },
  ],
  profile_memory: { on: { bytes: 2 * GiB, services: ['nextcloud-search', 'nextcloud-search-indexer'] } },
});
const db = opt('enum', {
  key: 'database',
  options: [{ value: 'postgres', label: 'PostgreSQL <x>' }],
  profile_memory: { postgres: { bytes: 512 * 2 ** 20, services: ['nextcloud-postgres'], unlimited: ['helper'] } },
});
// The mockup's memory profile.
const profile = opt('enum', {
  key: 'profile',
  options: [
    { value: 'small', label: 'Small' },
    { value: 'large', label: 'Large' },
  ],
  profile_memory: {
    small: { bytes: 256 * 2 ** 20, services: ['samba'] },
    large: { bytes: 2 * GiB, services: ['samba', 'wsdd'] },
  },
});

describe('<MemoryHint>', () => {
  it('memory hint words and warn', async () => {
    // No figure: no warning.
    let r = render(<MemoryHint o={fts} usage={null} />);
    let lines = r.container.querySelectorAll('[data-mem-hint]');
    expect(lines).toHaveLength(1);
    expect(lines[0]).toHaveAttribute('data-mem-hint', 'on');
    expect(lines[0]!.textContent).toBe('On adds up to 2 GiB of memory (nextcloud-search, nextcloud-search-indexer).');
    expect(lines[0]!.className).not.toMatch(/warn/);
    cleanup();

    // Less free than it takes: the warn colour, the sign and the words.
    r = render(<MemoryHint o={fts} usage={usage(8 * GiB, 8 * GiB - 1.5 * GiB)} />);
    lines = r.container.querySelectorAll('[data-mem-hint]');
    expect(lines[0]!.className).toMatch(/text-warn-text/);
    expect(lines[0]!.textContent).toBe(
      '⚠ On adds up to 2 GiB of memory (nextcloud-search, nextcloud-search-indexer): more than this server has free (1.5 GiB).'
    );
    cleanup();

    r = render(<MemoryHint o={fts} usage={usage(8 * GiB, 4 * GiB)} />);
    expect(r.container.querySelector('[data-mem-hint]')!.className).not.toMatch(/warn/);
    cleanup();

    // Text, never markup; services without a limit.
    r = render(<MemoryHint o={db} usage={undefined} />);
    expect(r.container.querySelector('[data-mem-hint="postgres"]')!.textContent).toBe(
      'PostgreSQL <x> adds up to 512 MiB of memory (nextcloud-postgres), plus helper without a memory limit.'
    );
    cleanup();

    r = render(<MemoryHint o={opt('enum', { options: [] })} usage={usage(0, 0)} />);
    expect(r.container.innerHTML).toBe('');
    cleanup();

    // The mockup: one line per choice, the one that doesn't fit warned.
    r = render(<MemoryHint o={profile} usage={usage(8 * GiB, 8 * GiB - 1.4 * GiB)} />);
    lines = r.container.querySelectorAll('[data-mem-hint]');
    expect([...lines].map((l) => l.textContent)).toEqual([
      'Small adds up to 256 MiB of memory (samba).',
      '⚠ Large adds up to 2 GiB of memory (samba, wsdd): more than this server has free (1.4 GiB).',
    ]);
    expect((await axe(r.container, AXE_RULES)).violations).toEqual([]);
  });

  it('freeMemory and fmtMem', () => {
    expect(freeMemory(usage(8 * GiB, 2 * GiB))).toBe(6 * GiB);
    expect(freeMemory(usage(null, 2))).toBeNull();
    expect(freeMemory(null)).toBeNull();
    expect(freeMemory({ hosts: {} } as unknown as UsageView)).toBeNull();
    expect(fmtMem(2 * GiB)).toBe('2 GiB');
    expect(fmtMem(1.5 * GiB)).toBe('1.5 GiB');
    expect(fmtMem(300 * 2 ** 20)).toBe('300 MiB');
    expect(fmtMem(0)).toBe('0 MiB');
  });
});
