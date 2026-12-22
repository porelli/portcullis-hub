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
 * Basic smoke tests for the query hooks. Full integration testing with mocked
 * API responses would require a more complex test setup and is better suited
 * for end-to-end tests.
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
});
