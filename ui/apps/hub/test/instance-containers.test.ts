import { describe, it, expect } from 'vitest';
import type { ContainerStatus } from '@portcullis/api';
import { containerState } from '../lib/instance/containers';

describe('containerState', () => {
  it('running container', () => {
    const s: ContainerStatus = { name: 'pc-nc-app-1', service: 'app', state: 'running', status: 'running (healthy)' };
    expect(containerState(s)).toEqual({ tone: 'success', words: 'app · running (healthy)' });
  });

  it('restarting container with count', () => {
    const s: ContainerStatus = { name: 'pc-nc-office-1', service: 'office', state: 'restarting', status: 'restarting (3 times)' };
    expect(containerState(s)).toEqual({ tone: 'warn', words: 'office · restarting (3 times)' });
  });

  it('stopped container', () => {
    const s: ContainerStatus = { name: 'pc-nc-app-1', service: 'app', state: 'exited', status: 'exited (1)' };
    expect(containerState(s)).toEqual({ tone: 'muted', words: 'app · exited (1)' });
  });

  it('missing container', () => {
    const s: ContainerStatus = { name: '', service: 'web', state: 'missing', status: '' };
    expect(containerState(s)).toEqual({ tone: 'danger', words: 'no container' });
  });

  it('job done', () => {
    const s: ContainerStatus = { name: 'pc-nc-setup-1', service: 'setup', state: 'exited', status: 'exited (0)', job: true, job_state: 'done' };
    expect(containerState(s)).toEqual({ tone: 'success', words: 'setup · setup job done' });
  });

  it('job failed', () => {
    const s: ContainerStatus = { name: 'pc-nc-setup-1', service: 'setup', state: 'exited', status: 'exited (1)', job: true, job_state: 'failed' };
    expect(containerState(s)).toEqual({ tone: 'danger', words: 'setup · setup job failed' });
  });

  it('job missing', () => {
    const s: ContainerStatus = { name: '', service: 'setup', state: 'missing', status: '', job: true, job_state: 'missing' };
    expect(containerState(s)).toEqual({ tone: 'danger', words: 'setup · setup job never ran' });
  });

  it('job running', () => {
    const s: ContainerStatus = { name: 'pc-nc-setup-1', service: 'setup', state: 'running', status: 'running', job: true, job_state: 'running' };
    expect(containerState(s)).toEqual({ tone: 'warn', words: 'setup · setup job running' });
  });

  it('job pending', () => {
    const s: ContainerStatus = { name: '', service: 'setup', state: 'created', status: 'created', job: true, job_state: 'pending' };
    expect(containerState(s)).toEqual({ tone: 'muted', words: 'setup · setup job pending' });
  });
});
