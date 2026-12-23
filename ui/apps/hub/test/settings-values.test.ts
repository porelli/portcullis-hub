import { describe, it, expect } from 'vitest';
import {
  APPLIES,
  DEBOUNCE_MS,
  NO_RESTART_TEXT,
  RESOLVE_LABEL,
  SKIP_TEXT,
  UNRESOLVED,
  appliesText,
  canonical,
  choiceLabel,
  display,
  durSeconds,
  showDur,
  showSize,
  sizeBytes,
} from '../lib/settings/values';

const GiB = 2 ** 30;

describe('settings values', () => {
  it('canonical values', () => {
    // Sizes: bytes, "unlimited" kept, numbers as they are, junk refused.
    expect(sizeBytes('10GiB')).toBe(10 * GiB);
    expect(sizeBytes(' 1.5 MiB ')).toBe(Math.round(1.5 * 2 ** 20));
    expect(sizeBytes('512 B')).toBe(512);
    expect(sizeBytes('unlimited')).toBe('unlimited');
    expect(sizeBytes(4096)).toBe(4096);
    expect(sizeBytes('10GB')).toBeNull();
    expect(sizeBytes(null)).toBeNull();
    expect(showSize(10 * GiB)).toBe('10 GiB');
    expect(showSize(1536 * 2 ** 20)).toBe('1.5 GiB');
    expect(showSize(1000)).toBe('1000 B');
    expect(showSize('unlimited')).toBe('unlimited');
    expect(showSize(sizeBytes('200GiB') as number)).toBe('200 GiB');
    // Durations: seconds.
    expect(durSeconds('1d12h')).toBe(129600);
    expect(durSeconds('2w')).toBe(1209600);
    expect(durSeconds(90)).toBe(90);
    expect(durSeconds('1 day')).toBeNull();
    expect(durSeconds('')).toBeNull();
    expect(showDur(129600)).toBe('1d12h');
    expect(showDur(0)).toBe('0s');
    expect(showDur(3661)).toBe('1h1m1s');
    expect(showDur(durSeconds('30d') as number)).toBe('30d');
    // canonical: by the option's type.
    expect(canonical({ type: 'size' }, '16GiB')).toBe(16 * GiB);
    expect(canonical({ type: 'duration' }, '1h')).toBe(3600);
    expect(canonical({ type: 'int' }, '7')).toBe(7);
    expect(canonical({ type: 'string' }, 'x')).toBe('x');
    expect(canonical({ type: 'size' }, undefined)).toBeNull();
    expect(canonical({ type: 'bool' }, null)).toBeNull();
  });

  it('labels and display', () => {
    const o = { type: 'enum', options: [{ value: 'smb3', label: 'SMB 3 only' }, { value: 'x', label: '' }] };
    expect(choiceLabel(o, 'smb3')).toBe('SMB 3 only');
    expect(choiceLabel(o, 'x')).toBe('x');
    expect(choiceLabel(o, 'gone')).toBe('gone');
    expect(display({ type: 'size' }, 200 * GiB)).toBe('200 GiB');
    expect(display({ type: 'bool' }, true)).toBe('on');
    expect(display({ type: 'multi_enum', options: o.options }, [])).toBe('(none)');
    expect(display({ type: 'int', unit: 'MB' }, 5)).toBe('5 MB');
    expect(display({ type: 'secret' }, 'never')).toBe('[set]');
    expect(display({ type: 'string' }, null)).toBe('—');
  });

  it('the old words, verbatim', () => {
    expect(UNRESOLVED).toBe("unresolved: the app's own default applies");
    expect(DEBOUNCE_MS).toBe(400);
    // The mockup's words where it draws them (ruling R26), else the old ones.
    expect(RESOLVE_LABEL.priority).toBe('the first matching group (priority)');
    expect(RESOLVE_LABEL.max).toBe('the largest value');
    expect(RESOLVE_LABEL.min).toBe('smallest wins');
    expect(APPLIES.reload).toBe('applies: after a reload');
    expect(NO_RESTART_TEXT.account_creation).toBe(
      'Applies to accounts created from now on (existing accounts keep their value); no restart',
    );
    expect(SKIP_TEXT['directory unavailable']).toBe(
      'skipped: Users & Groups was unavailable, the last delivery is kept',
    );
    // The applies tag: effect restart/reload wins, else applies (restart by default).
    expect(appliesText({ effect: 'reload', applies: 'live' })).toBe('applies: after a reload');
    expect(appliesText({ effect: 'none', applies: 'next_sign_in' })).toBe('applies: at the next sign-in');
    expect(appliesText({ effect: 'none' })).toBe('applies: after a restart');
    expect(appliesText({ effect: 'none', applies: 'nonsense' })).toBe('');
  });
});
