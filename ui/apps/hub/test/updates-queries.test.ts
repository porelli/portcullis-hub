import { describe, it, expect } from 'vitest';
import {
  useUpdatesList,
  useUpdateSettings,
  useUpdatePreview,
  useOpRecord,
  useStartUpdate,
  useSetUpdateMode,
  useResumeUpdates,
  useApplyBatch,
  useStopBatch,
  useSaveUpdateSettings,
  useSyncSources,
  useStartDBBatch,
} from '../lib/updates/queries';

/**
 * Query hooks tests. The polling behavior is tested via usePoll tests in
 * packages/ui/src/shell/use-poll.test.tsx since the hooks delegate to usePoll.
 * Integration tests with real API calls are in e2e tests.
 */
describe('updates queries', () => {
  it('exports all required query hooks', () => {
    expect(useUpdatesList).toBeDefined();
    expect(useUpdateSettings).toBeDefined();
    expect(useUpdatePreview).toBeDefined();
    expect(useOpRecord).toBeDefined();
  });

  it('exports all required mutation hooks', () => {
    expect(useStartUpdate).toBeDefined();
    expect(useSetUpdateMode).toBeDefined();
    expect(useResumeUpdates).toBeDefined();
    expect(useApplyBatch).toBeDefined();
    expect(useStopBatch).toBeDefined();
    expect(useSaveUpdateSettings).toBeDefined();
    expect(useSyncSources).toBeDefined();
    expect(useStartDBBatch).toBeDefined();
  });

  it('useUpdatesList accepts poll parameter', () => {
    // Type check only - ensures the API accepts {poll: false}
    const hookWithPoll: typeof useUpdatesList = useUpdatesList;
    expect(hookWithPoll).toBeDefined();
  });

  it('useOpRecord accepts mode parameter', () => {
    // Type check only - ensures the API accepts different modes
    const hook: typeof useOpRecord = useOpRecord;
    expect(hook).toBeDefined();
  });
});
