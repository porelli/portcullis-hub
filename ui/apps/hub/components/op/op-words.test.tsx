import { describe, it, expect } from 'vitest';
import { opPhase, opWords, stopQuestion } from './op-words';
import { failed, failedAfterSwitch, running, settingUp, stopped } from './test-fixtures';

describe('stopQuestion', () => {
  it("is the op's own question, never a prototype member", () => {
    expect(stopQuestion('usage_measure')?.yes).toBe('Stop');
    expect(stopQuestion('update')).toBeUndefined();
    for (const op of ['toString', 'constructor', '__proto__', 'hasOwnProperty', '']) {
      expect(stopQuestion(op)).toBeUndefined();
    }
  });
});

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

describe('words for every op', () => {
  it('words for every op', () => {
    // The old OP_WORDS table (web/index.html:1455–1469), verbatim.
    const old: [string, string, string, string, string | undefined][] = [
      ['enable', 'Enabling', 'enabled', 'Enabling', undefined],
      ['disable', 'Disabling', 'disabled', 'Disabling', undefined],
      ['restart', 'Restarting', 'restarted', 'Restarting', undefined],
      ['ai', 'Switching AI support for', 'switched', 'Switching AI', undefined],
      ['backup', 'Backing up', 'backed up', 'Backing up', 'the partial archive was deleted; the app is back as before'],
      ['restore', 'Restoring', 'restored', 'Restoring', 'rolled back: everything is back as before'],
      ['create', 'Creating', 'created', 'Creating', 'the new instance was removed'],
      ['delete', 'Deleting', 'deleted', 'Deleting', 'the delete was cancelled; the app is back as before'],
      ['usage_measure', 'Measuring storage', 'measured', 'Measuring', 'stopped: the figures measured so far are kept'],
      ['update', 'Updating', 'updated', 'Updating', 'the previous version is back'],
      ['db_upgrade', 'Upgrading the database of', 'upgraded', 'Upgrading the database', 'the previous database is back'],
      ['update_batch', 'Updating apps', 'updated', 'Updating apps', 'the batch stopped after the app it was updating'],
      ['db_upgrade_batch', 'Upgrading databases', 'upgraded', 'Upgrading databases', 'the batch stopped after the app it was upgrading'],
    ];
    for (const [op, ing, ed, short, stopped] of old) {
      const w = opWords(op);
      expect([op, w.ing, w.ed, w.short]).toEqual([op, ing, ed, short]);
      expect([op, w.stopped]).toEqual([op, stopped ?? 'everything is back as before']);
    }
    // The Hub's other instance op kinds (the Op* constants).
    const more: [string, string, string][] = [
      ['hosts', 'Changing the hostnames of', 'moved to its new hostnames'],
      ['move', 'Moving', 'moved'],
      ['move_undo', 'Undoing the move of', 'moved back'],
      ['apply', 'Applying the settings of', 'applied'],
      ['start', 'Starting', 'started'],
      ['stop', 'Stopping', 'stopped'],
      ['reload', 'Reloading', 'reloaded'],
      ['hook', 'Running a settings hook of', 'done'],
      ['credentials', 'Revoking AI credentials of', 'revoked'],
      ['mail_restart', 'Restarting the mail server', 'restarted'],
      ['mail_switch', 'Switching the mail server to', 'switched'],
      ['mail_unwire', 'Unwiring', 'unwired'],
    ];
    for (const [op, ing, ed] of more) {
      const w = opWords(op);
      expect([op, w.ing, w.ed]).toEqual([op, ing, ed]);
      expect(w.short).toBeTruthy();
      expect(w.title('gitea', 'running')).toBe(`${ing} gitea`);
      expect(w.title('gitea', 'ok')).toBe(`gitea is ${ed}`);
    }
    expect(opWords('hosts').short).toBe('Changing the hostnames');
    expect(opWords('frobnicate').short).toBe('Working');
  });

  it('a setup create reads Setting up; a plain create keeps Creating', () => {
    const setup = opWords('create', settingUp());
    expect(setup.title('Nextcloud · Family', 'running')).toBe('Setting up Nextcloud · Family');
    expect(setup.title('Nextcloud · Family', 'ok')).toBe('Nextcloud · Family is set up');
    expect(setup.title('Nextcloud · Family', 'failed')).toBe('Setting up Nextcloud · Family failed');
    expect(setup.short).toBe('Setting up');
    const plain = opWords('create', { ...settingUp(), steps: [{ key: 'instance', label: 'Creating the instance', state: 'running' }] });
    expect(plain.title('Nextcloud · Family', 'running')).toBe('Creating Nextcloud · Family');
    expect(opWords('create').ing).toBe('Creating');
  });

  it('ai and usage_measure keep their own titles', () => {
    expect(opWords('ai').title('gitea', 'ok')).toBe('AI support for gitea is switched');
    expect(opWords('ai').title('gitea', 'stopped')).toBe('AI support for gitea was not switched');
    expect(opWords('usage_measure').title('storage', 'ok')).toBe('Storage is measured');
    expect(opWords('usage_measure').title('storage', 'running')).toBe('Measuring storage');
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
