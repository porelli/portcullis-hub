'use client';

/**
 * <MasterSwitch enabled>: AI support's master switch (the old
 * name="enabled" checkbox, now applied at once instead of with the
 * form's save). 7.0's <ApplySwitch> "AI support (master switch)", with
 * the drawn description under it (aria-describedby).
 *
 * A click asks first: confirm() "Switch AI support on?" / "… off?" with
 * the old enabled warning (masterWarning), "Switch on" or a red "Switch
 * off", Cancel focused. Approve PUTs exactly {enabled} (useSetMaster:
 * the settings and the Settings counts are read again), and the toast
 * says "AI support is switched on." / "… off.". Cancel leaves the switch
 * as it was and sends nothing; a refusal shows under it. While
 * impersonating the switch is off with READ_ONLY_REASON (<Button write>)
 * and nothing is asked or sent.
 */
import * as React from 'react';
import { confirm } from '@portcullis/ui';
import { ApplySwitch, type ApplyResult } from '../apply-switch';
import { masterWarning } from '../../../lib/hub-settings/ai/model';
import { useSetMaster } from '../../../lib/hub-settings/ai/queries';

export const MASTER_LABEL = 'AI support (master switch)';

export const MASTER_DESCRIPTION =
  'Off: the gate refuses every AI request (“AI support is off on this Portcullis”), the apps’ AI switches are greyed out and people’s “Connect your AI” cards are hidden; the clients and scopes are kept. Switching it on or off restarts every enabled app whose AI support is on.';

export function MasterSwitch({ enabled }: { enabled: boolean }) {
  const { mutateAsync } = useSetMaster();
  const descId = React.useId();
  const onApply = React.useCallback(
    async (next: boolean): Promise<ApplyResult> => {
      const ok = await confirm({
        title: next ? 'Switch AI support on?' : 'Switch AI support off?',
        body: masterWarning(next),
        confirmLabel: next ? 'Switch on' : 'Switch off',
        danger: !next,
        hooks: { dialog: 'ai-master-dialog' },
      });
      if (!ok) return false;
      await mutateAsync(next);
      return `AI support is switched ${next ? 'on' : 'off'}.`;
    },
    [mutateAsync]
  );
  return (
    <div data-ai-master="" className="space-y-1 pb-3">
      <div className="flex flex-wrap items-center gap-2">
        <span aria-hidden="true" className="text-sm font-medium">
          {MASTER_LABEL}
        </span>
        <ApplySwitch checked={enabled} label={MASTER_LABEL} onApply={onApply} describedBy={descId} />
      </div>
      <p id={descId} className="text-sm text-text-muted">
        {MASTER_DESCRIPTION}
      </p>
    </div>
  );
}
