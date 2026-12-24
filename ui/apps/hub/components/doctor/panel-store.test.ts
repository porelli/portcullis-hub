import { describe, it, expect } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { keptFindings, useDoctorPanels } from './panel-store';
import { diskFull, folderDrift, hostNet } from './test-fixtures';

describe('useDoctorPanels', () => {
  it('one panel per card, by fp; a busy one is never closed or replaced', () => {
    const { result } = renderHook(() => useDoctorPanels());
    act(() => result.current.open({ fp: 'fp-hostnet', kind: 'fix', fix: 'rebind_port' }, hostNet));
    act(() => result.current.open({ fp: 'fp-drift', kind: 'mute' }, folderDrift));
    expect(result.current.get('fp-hostnet')).toMatchObject({ kind: 'fix', fix: 'rebind_port', params: {}, busy: false });
    expect(result.current.get('fp-drift')).toEqual({ kind: 'mute' });
    // Another fix of the same card replaces it; Mute too.
    act(() => result.current.open({ fp: 'fp-drift', kind: 'fix', fix: 'undo_folder' }, folderDrift));
    expect(result.current.get('fp-drift')).toMatchObject({ kind: 'fix', fix: 'undo_folder' });
    // An update names its fix: a reply for a fix no longer open is dropped.
    act(() => result.current.update('fp-drift', 'reapply_folder', { busy: true }));
    expect(result.current.get('fp-drift')).toMatchObject({ busy: false });
    act(() => result.current.update('fp-hostnet', 'rebind_port', { busy: true, params: { address: '1' } }));
    expect(result.current.get('fp-hostnet')).toMatchObject({ busy: true, params: { address: '1' } });
    // Busy: close, Mute and another fix leave it alone.
    act(() => result.current.close('fp-hostnet'));
    act(() => result.current.open({ fp: 'fp-hostnet', kind: 'mute' }, hostNet));
    expect(result.current.get('fp-hostnet')).toMatchObject({ kind: 'fix', busy: true });
    // Once it ends it closes.
    act(() => result.current.update('fp-hostnet', 'rebind_port', { busy: false }));
    act(() => result.current.close('fp-hostnet'));
    expect(result.current.get('fp-hostnet')).toBeUndefined();
  });

  it('keptFindings: a fix applying or with an op whose finding left the report; prune drops the rest', () => {
    const { result } = renderHook(() => useDoctorPanels());
    act(() => result.current.open({ fp: 'fp-hostnet', kind: 'fix', fix: 'rebind_port' }, hostNet));
    act(() => result.current.open({ fp: 'fp-drift', kind: 'fix', fix: 'reapply_folder' }, folderDrift));
    act(() => result.current.open({ fp: 'fp-disk', kind: 'mute' }, diskFull));
    // An open panel alone keeps nothing; one applying (before its 202) is kept.
    expect(keptFindings(result.current.all, [diskFull])).toEqual([]);
    act(() => result.current.update('fp-drift', 'reapply_folder', { busy: true }));
    expect(keptFindings(result.current.all, [diskFull]).map((f) => f.fp)).toEqual(['fp-drift']);
    act(() =>
      result.current.update('fp-hostnet', 'rebind_port', { busy: true, op: { poll: '/api/x/op', opId: '1' } })
    );
    expect(keptFindings(result.current.all, [diskFull]).map((f) => f.fp)).toEqual(['fp-hostnet', 'fp-drift']);
    act(() => result.current.update('fp-drift', 'reapply_folder', { busy: false }));
    // prune: the report has neither drift nor disk; drift (not busy, no op) and disk's mute go, hostnet stays.
    act(() => result.current.prune(new Set(['fp-backup'])));
    expect([...result.current.all.keys()]).toEqual(['fp-hostnet']);
    // Still in the report: nothing kept (the report's own card shows).
    expect(keptFindings(result.current.all, [diskFull, hostNet])).toEqual([]);
    // Ended, not closed yet: still kept (its result shows); closed: gone.
    act(() => result.current.update('fp-hostnet', 'rebind_port', { busy: false }));
    expect(keptFindings(result.current.all, [diskFull]).map((f) => f.fp)).toEqual(['fp-hostnet']);
    act(() => result.current.close('fp-hostnet'));
    expect(keptFindings(result.current.all, [diskFull])).toEqual([]);
  });
});
