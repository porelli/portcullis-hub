'use client';

/**
 * The leave-unsaved guard lives in @portcullis/ui (shell/leave-guard.tsx)
 * since Plan 9d, so people.<domain> shares it; the Hub's imports keep this
 * path.
 */
export {
  LeaveGuardProvider,
  useLeaveGuard,
  useGuardedNavigate,
  useLeaveAsk,
  useClearLeaveGuards,
  useClearLeaveGuardsOf,
} from '@portcullis/ui';
