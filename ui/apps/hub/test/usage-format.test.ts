/**
 * Plan 5 Task 9: Usage formats (ported from web/usage.js, web/donut.js).
 * Binary units, job words, status words, stop/kind/other/reclaim words.
 */
import { describe, it, expect } from 'vitest';
import {
  fmtBytes,
  fmtRate,
  fmtCores,
  fmtPct,
  fmtNum,
  ge,
  STATUS_WORDS,
  JOB_WORDS,
  jobsDoneText,
  STOP_WORDS,
  KIND_WORDS,
  OTHER_WORDS,
  RECLAIM_WORDS,
} from '../lib/usage/format';

const GiB = 1024 ** 3;

describe('lib/usage/format', () => {
  it('binary units (TestUsageJSBinaryUnits)', () => {
    expect(fmtBytes(1536)).toEqual({ text: '1.5 KiB', nm: false });
    expect(fmtBytes(1073741824)).toEqual({ text: '1.0 GiB', nm: false });
    expect(fmtBytes(150 * GiB)).toEqual({ text: '150 GiB', nm: false });
    expect(fmtBytes(null)).toEqual({ text: 'not measured', nm: true });
    expect(fmtBytes(undefined)).toEqual({ text: 'not measured', nm: true });
  });

  it('rates, cores, percent, numbers', () => {
    expect(fmtRate(1024)).toEqual({ text: '1.0 KiB/s', nm: false });
    expect(fmtRate(null)).toEqual({ text: 'not measured', nm: true });
    expect(fmtCores(2.5)).toEqual({ text: '2.50 CPU', nm: false });
    expect(fmtCores(null)).toEqual({ text: 'not measured', nm: true });
    expect(fmtPct(85.7)).toEqual({ text: '86 %', nm: false });
    expect(fmtPct(null)).toEqual({ text: '', nm: false });
    expect(fmtNum(42)).toEqual({ text: '42', nm: false });
    expect(fmtNum(null)).toEqual({ text: 'not measured', nm: true });
  });

  it('ge adds ≥ for partials', () => {
    expect(ge(true, { text: '1.5 GiB', nm: false })).toEqual({ text: '≥ 1.5 GiB', nm: false });
    expect(ge(false, { text: '1.5 GiB', nm: false })).toEqual({ text: '1.5 GiB', nm: false });
    expect(ge(true, { text: 'not measured', nm: true })).toEqual({ text: 'not measured', nm: true });
  });

  it('job words (TestUsageJSJobWords)', () => {
    expect(JOB_WORDS).toEqual({
      done: 'setup job done',
      failed: 'setup job failed',
      running: 'setup job running',
      pending: 'setup job pending',
    });
    expect(jobsDoneText(0)).toBe('');
    expect(jobsDoneText(1)).toBe('setup job done');
    expect(jobsDoneText(3)).toBe('3 setup jobs done');
  });

  it('status words', () => {
    expect(STATUS_WORDS).toEqual({
      job_failed: 'setup job failed',
      not_measured: 'not measured',
    });
  });

  it('stop words', () => {
    expect(STOP_WORDS.time).toBe('stopped after 2 min');
    expect(STOP_WORDS.entries).toBe('stopped after 2,000,000 entries');
    expect(STOP_WORDS.hard_links).toBe('too many hard links');
    expect(STOP_WORDS.failed).toBe("some entries couldn't be read");
    expect(STOP_WORDS.names).toBe('a directory with too many names');
    expect(STOP_WORDS.depth).toBe('too deep');
  });

  it('kind words', () => {
    expect(KIND_WORDS).toEqual({
      volume: 'volume',
      bind: 'host path',
      folder: 'shared folder',
      layer: 'writable layer',
      image: 'image',
      hub_files: 'Hub-managed files',
    });
  });

  it('other words', () => {
    expect(OTHER_WORDS).toHaveProperty('system');
    expect(OTHER_WORDS.system).toContain('the system and files outside Portcullis');
    // The keys are DiskView.other_includes' enum (the server's words).
    expect(OTHER_WORDS).toHaveProperty('container_logs');
    expect(OTHER_WORDS.container_logs).toContain('container logs');
    expect(OTHER_WORDS).toHaveProperty('writable_layers');
    expect(OTHER_WORDS.writable_layers).toContain('the writable layers of containers Portcullis doesn');
    expect(OTHER_WORDS).toHaveProperty('build_cache');
    expect(OTHER_WORDS.build_cache).toContain('the engine');
    expect(OTHER_WORDS).toHaveProperty('core_backups');
  });

  it('reclaim words', () => {
    expect(RECLAIM_WORDS.unused_images).toContain('Unused images');
    expect(RECLAIM_WORDS.unused_images).toContain('An app you turn on again pulls its own back');
    expect(RECLAIM_WORDS.build_cache).toContain('The build cache');
    expect(RECLAIM_WORDS.build_cache).toContain('part of "Other used"');
  });
});
