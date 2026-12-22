import { describe, it, expect } from 'vitest';
import type { ImagePull } from '@portcullis/api';
import { imageLine } from '../lib/updates/images';

describe('imageLine', () => {
  it('formats pulling with sized progress', () => {
    const image: ImagePull = {
      ref: 'docker.io/fireflyiii/core:version-6.7.18',
      state: 'pulling',
      done: 312_000_000,
      total: 690_000_000,
      sized: true,
    };

    const line = imageLine(image);
    expect(line.ref).toBe('docker.io/fireflyiii/core:version-6.7.18');
    expect(line.text).toBe('312 of 690 MB');
    expect(line.tone).toBe('default');
    expect(line.percent).toBeCloseTo(45.22, 1);
  });

  it('formats pulling with unsized progress', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/mariadb:11.8.2',
      state: 'pulling',
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('starting');
    expect(line.tone).toBe('muted');
    expect(line.percent).toBeUndefined();
  });

  it('formats done state', () => {
    const image: ImagePull = {
      ref: 'docker.io/fireflyiii/data-importer:version-1.8.2',
      state: 'done',
      done: 150_000_000,
      total: 150_000_000,
      sized: true,
    };

    const line = imageLine(image);
    expect(line.text).toBe('done');
    expect(line.tone).toBe('default');
  });

  it('formats waiting state', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/mariadb:11.8.2',
      state: 'waiting',
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('waiting');
    expect(line.tone).toBe('muted');
  });

  it('formats backoff state', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/postgres:18',
      state: 'backoff',
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('waiting for the worker');
    expect(line.tone).toBe('warn');
  });

  it('formats failed state', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/redis:8.0',
      state: 'failed',
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('failed');
    expect(line.tone).toBe('danger');
  });

  it('formats cancelled state', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/nginx:latest',
      state: 'cancelled',
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('cancelled');
    expect(line.tone).toBe('muted');
  });

  it('formats left state', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/alpine:3.19',
      state: 'left',
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('left to compose');
    expect(line.tone).toBe('muted');
  });

  it('formats unknown state as raw value', () => {
    const image: ImagePull = {
      ref: 'docker.io/library/unknown:latest',
      state: 'unknown' as any,
      done: 0,
      total: 0,
      sized: false,
    };

    const line = imageLine(image);
    expect(line.text).toBe('unknown');
    expect(line.tone).toBe('muted');
  });

  it('uses one decimal place for sizes under 10 MB', () => {
    const image: ImagePull = {
      ref: 'small:image',
      state: 'pulling',
      done: 2_500_000,
      total: 8_000_000,
      sized: true,
    };

    const line = imageLine(image);
    expect(line.text).toBe('2.5 of 8.0 MB');
    expect(line.tone).toBe('default');
  });

  it('rounds to nearest MB for sizes 10 MB and above', () => {
    const image: ImagePull = {
      ref: 'large:image',
      state: 'pulling',
      done: 45_600_000,
      total: 120_300_000,
      sized: true,
    };

    const line = imageLine(image);
    expect(line.text).toBe('46 of 120 MB');
    expect(line.tone).toBe('default');
  });
});
