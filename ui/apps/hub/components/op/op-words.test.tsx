import { describe, it, expect } from 'vitest';
import { opPhase, opWords } from './op-words';
import { failed, failedAfterSwitch, running, stopped } from './test-fixtures';

describe('opWords', () => {
  it('update: Updating, failed, was not updated', () => {
    const w = opWords('update');
    expect(w.ing).toBe('Updating');
    expect(w.title('firefly-iii', 'running')).toBe('Updating firefly-iii');
    expect(w.title('gitea', 'failed')).toBe('Updating gitea failed');
    expect(w.title('firefly-iii', 'stopped')).toBe('firefly-iii was not updated');
    expect(w.title('gitea', 'ok')).toBe('gitea is updated');
    expect(w.stopped).toBe('the previous version is back');
    expect(w.nobody).toBe('the maintenance window');
  });

  it('db_upgrade: Upgrading the database of', () => {
    const w = opWords('db_upgrade');
    expect(w.ing).toBe('Upgrading the database of');
    expect(w.title('gitea', 'running')).toBe('Upgrading the database of gitea');
    expect(w.title('gitea', 'failed')).toBe('Upgrading the database of gitea failed');
  });

  it('an unknown op still gets words', () => {
    expect(opWords('frobnicate').title('x', 'running')).toBe('Running frobnicate on x');
  });
});

describe('opPhase', () => {
  it('reads the phase from the record', () => {
    expect(opPhase(running())).toBe('running');
    expect(opPhase(running({ stopping: true }))).toBe('stopping');
    expect(opPhase(failed())).toBe('failed');
    expect(opPhase(failedAfterSwitch())).toBe('failed');
    expect(opPhase(stopped())).toBe('stopped');
    expect(opPhase({ ...stopped(), error: 'undo: restore failed' })).toBe('undo_failed');
    expect(opPhase({ ...failed(), interrupted: true })).toBe('interrupted');
    expect(opPhase({ ...failed(), ok: true, error: undefined })).toBe('ok');
  });
});
