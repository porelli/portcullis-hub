'use client';

/**
 * The leave-unsaved guard lives in @portcullis/ui (packages/ui/src/shell/
 * leave-guard.tsx) since Plan 9a: people.<domain>'s import review uses it
 * too. Re-exported here, so the Hub's imports stay as they were.
 */
export {
  LeaveGuardProvider,
  useLeaveGuard,
  useGuardedNavigate,
  useLeaveAsk,
  useClearLeaveGuards,
  useClearLeaveGuardsOf,
} from '@portcullis/ui';
