import { ConfirmPage } from '@portcullis/ui';

/**
 * /confirm/?id=<id>: an AI action's confirmation on the Hub listener
 * (contract §15.6; the Hub answers /confirm/<id> with a 303 here). The
 * shared page, in the focused layout (AppShell's FOCUSED_PATHS).
 */
export default function ConfirmRoute() {
  return <ConfirmPage />;
}
