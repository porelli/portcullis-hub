import { describe, it, expect } from 'vitest';
import type { ContainerStatus } from '@portcullis/api';
import { containerState, containersSummary, pollsStatus } from '../lib/instance/containers';
import { familyInstance, familyStatus } from './fixtures/instance';

const row = (o: Partial<ContainerStatus>): ContainerStatus => ({ name: 'pc-x-app-1', service: 'app', state: 'running', status: 'running', ...o });
const job = (job_state: string): ContainerStatus => row({ service: 'setup', state: 'exited', status: 'exited (0)', job: true, job_state });

describe('containerState', () => {
  it('a container: the service and its status words, the tone from its state', () => {
    expect(containerState(row({ status: 'running (healthy)' }))).toEqual({ tone: 'success', words: 'app · running (healthy)' });
    expect(containerState(row({ service: 'office', state: 'restarting', status: 'restarting (3 times)' }))).toEqual({
      tone: 'warn',
      words: 'office · restarting (3 times)',
    });
    expect(containerState(row({ state: 'exited', status: 'exited (1)' }))).toEqual({ tone: 'danger', words: 'app · exited (1)' });
  });

  it('a service with no container says so', () => {
    expect(containerState(row({ name: '', service: 'web', state: 'missing', status: '' }))).toEqual({
      tone: 'danger',
      words: 'web · no container',
    });
  });

  it('a job: the mockup words (setup · job done), whatever its container state', () => {
    expect(containerState(job('done'))).toEqual({ tone: 'success', words: 'setup · job done' });
    expect(containerState(job('failed'))).toEqual({ tone: 'danger', words: 'setup · job failed' });
    expect(containerState(job('missing'))).toEqual({ tone: 'danger', words: 'setup · job never ran' });
    expect(containerState(job('running'))).toEqual({ tone: 'warn', words: 'setup · job running' });
    expect(containerState(job('pending'))).toEqual({ tone: 'muted', words: 'setup · job pending' });
    expect(containerState(job(''))).toEqual({ tone: 'muted', words: 'setup · job pending' });
  });
});

describe('containersSummary', () => {
  it('counts services: running, or a done job, is fine', () => {
    expect(containersSummary(familyStatus)).toEqual({ n: 4, m: 5 });
  });

  it('a service is fine only when all its containers are', () => {
    const rows = [
      row({ name: 'a-1', service: 'web' }),
      row({ name: 'a-2', service: 'web', state: 'exited', status: 'exited (1)' }),
      row({ name: 'b-1', service: 'db' }),
      row({ name: '', service: 'cache', state: 'missing', status: '' }),
    ];
    expect(containersSummary(rows)).toEqual({ n: 1, m: 3 });
    expect(containersSummary([])).toEqual({ n: 0, m: 0 });
  });
});

describe('pollsStatus', () => {
  it('reads containers of an enabled or failed instance only', () => {
    expect(pollsStatus(familyInstance)).toBe(true);
    expect(pollsStatus({ ...familyInstance, state: 'error' })).toBe(true);
    for (const state of ['created', 'disabled', 'deleting', 'restoring', 'moving'] as const) {
      expect(pollsStatus({ ...familyInstance, state })).toBe(false);
    }
  });
});
