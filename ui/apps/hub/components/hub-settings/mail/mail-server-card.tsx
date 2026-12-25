'use client';

/**
 * <MailServerCard v status servers freshAuth?>: Settings → Mail's
 * "Mail server" card (the old stateHtml, fillState and settingsHtml's
 * problem note; the mockup's provider_card and state_frames). Its body is
 * the slot's state (slotState), by data-mail-state:
 *
 *   - kube: only the Kubernetes note (data-mail-kube), no state, facts or
 *     actions;
 *   - closed: "Mail is off" (data-mail-off);
 *   - none: the installed mail servers' Mail tabs (data-mail-instances)
 *     or "No mail server app is installed.", and the Marketplace;
 *   - wired: the provider's row (logo, label, version, instance link,
 *     mode, reachability), Switch… and Unwire… (full width under the row
 *     below md), the owed void with Retry, and 3f's admin view card when
 *     it is routed.
 *
 * Then, but on Kubernetes, the Hub's problem with Retry, <MailFacts> and
 * the mass removal (<MassRemoval pr freshAuth>, while v.pending_removal
 * is set).
 *
 * Retry POSTs /api/mail/provider/retry-void and opens the op sheet on the
 * answer's op (as 3f's Mail tab); a refusal is said in its note. Every
 * write ends with invalidateMail. Switch…, Unwire…, Retry and the admin
 * view's button are <Button write>: read-only while impersonating.
 * Provider and Hub texts are rendered as text only.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { AlertTriangle } from 'lucide-react';
import type { MailProviderSummary, MailSettingsView, MailStatusView } from '@portcullis/api';
import { Badge, Button, EmptyState, Mono, toast, type FreshAuthInfo } from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { useOpProgress } from '../../op/op-progress-context';
import { AdminViewCard } from '../../mail/admin-view-card';
import { MailSwitchDialog } from '../../mail/mail-switch-dialog';
import { AppLogo } from '../../apps/app-logo';
import { MailFacts, Reachability } from './mail-facts';
import { UnwireDialog } from './unwire-dialog';
import { MassRemoval } from './mass-removal';
import { failureText, retryMailVoid } from '../../../lib/mail/provider';
import { modeWord, slotState, voidText } from '../../../lib/hub-settings/mail/model';
import { invalidateMail, type MailServer } from '../../../lib/hub-settings/mail/queries';
import { useCatalog } from '../../../lib/apps/queries';
import { initials } from '../../../lib/apps/model';

export const MAIL_SERVER_SUB =
  'One mail server app at a time is wired to Portcullis. Its Mail tab has the details; switching and unwiring happen here.';
export const MARKETPLACE_MAIL = '/apps/?view=marketplace&filter=mail';
export const PROBLEM_AFTER =
  ' voids every mail password and writes a fresh secret for the wired provider (or unwire it and wire it again).';

export const mailTabHref = (id: string) => `/apps/instance/?id=${encodeURIComponent(id)}&tab=mail`;

const WARN = 'flex flex-wrap items-start gap-2 rounded-md border border-warn/60 p-3 text-sm text-warn-text';

export interface MailServerCardProps {
  /** GET /api/mail/settings. */
  v: MailSettingsView;
  /** GET /api/mail/status (null: unreadable). */
  status: MailStatusView | null | undefined;
  /** The installed mail servers (useMailServers). */
  servers: readonly MailServer[];
  /** GET /api/mail/settings' fresh_auth, for <MassRemoval> (null: no fresh sign-in, fail closed). */
  freshAuth?: FreshAuthInfo | null;
}

/** Retry the owed void: POST, then the op sheet; a refusal comes back as text. */
function useRetryVoid(instance: string | undefined) {
  const qc = useQueryClient();
  const progress = useOpProgress();
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState('');
  const retry = async () => {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      const op = await retryMailVoid();
      toast.success('Retrying the void…');
      const on = op.instance || instance;
      if (on) progress.open(on, op.op_id);
    } catch (err) {
      setError(failureText(err));
    } finally {
      setBusy(false);
      void invalidateMail(qc);
    }
  };
  return { busy, error, retry };
}

function RetryButton({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <Button write variant="outline" size="sm" data-mail-act="retry-void" disabled={busy} onClick={onClick}>
      Retry
    </Button>
  );
}

function RetryError({ text }: { text: string }) {
  if (!text) return null;
  return (
    <p role="alert" className="basis-full text-danger-text" data-mail-retry-error="">
      {text}
    </p>
  );
}

function NoneState({ servers }: { servers: readonly MailServer[] }) {
  return (
    <div data-mail-state="none">
      <EmptyState title="No mail server is wired" className="p-4">
        {servers.length > 0 ? (
          <>
            <p className="mb-2 text-sm text-text-muted">
              Installed mail servers (open one&apos;s Mail tab to wire it):
            </p>
            <ul className="mb-3 space-y-1" data-mail-instances="">
              {servers.map((s) => (
                <li key={s.id}>
                  <a className="text-accent underline-offset-2 hover:underline" href={mailTabHref(s.id)}>
                    {s.label || s.id}
                  </a>
                </li>
              ))}
            </ul>
          </>
        ) : (
          <p className="mb-3 text-sm text-text-muted">No mail server app is installed.</p>
        )}
        <Button asChild variant="outline">
          <a href={MARKETPLACE_MAIL} data-mail-marketplace="">
            Find a mail server in the Marketplace
          </a>
        </Button>
      </EmptyState>
    </div>
  );
}

function WiredState({
  p,
  status,
  servers,
}: {
  p: MailProviderSummary;
  status: MailStatusView | null | undefined;
  servers: readonly MailServer[];
}) {
  const catalog = useCatalog();
  const [open, setOpen] = React.useState<'switch' | 'unwire' | null>(null);
  const { busy, error, retry } = useRetryVoid(p.instance);
  const label = p.label || p.template;
  const tpl = catalog.data?.[p.template];
  const candidates = servers.map((s) => s.id).filter((id) => id !== p.instance);

  return (
    <div data-mail-state="wired" className="space-y-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <AppLogo template={p.template} initials={initials(label)} logo={!!tpl?.logo_url} />
        <strong data-mail-label="">{label}</strong>
        <Mono data-mail-version="">{p.version}</Mono>
        <a
          className="text-accent underline-offset-2 hover:underline"
          href={mailTabHref(p.instance)}
          data-mail-instance=""
        >
          <Mono>{p.instance}</Mono>
        </a>
        <Badge variant="outline" data-mail-mode="">
          {modeWord(p)}
        </Badge>
        <Reachability status={status} />
        <div className="flex w-full gap-2 md:ml-auto md:w-auto [&>*]:flex-1 md:[&>*]:flex-none" data-mail-acts="">
          <Button
            write
            variant="outline"
            size="sm"
            data-mail-act="switch"
            data-mail-from={p.instance}
            onClick={() => setOpen('switch')}
          >
            Switch…
          </Button>
          <Button
            write
            variant="outline"
            size="sm"
            className="text-danger-text"
            data-mail-act="unwire"
            data-mail-from={p.instance}
            onClick={() => setOpen('unwire')}
          >
            Unwire…
          </Button>
        </div>
      </div>
      {p.void && (
        <div className={WARN} data-mail-void="">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 flex-1 break-words" data-mail-void-text="">
            {voidText(p)}
          </span>
          <RetryButton busy={busy} onClick={() => void retry()} />
          <RetryError text={error} />
        </div>
      )}
      {p.admin_view && <AdminViewCard label={label} />}
      {open === 'switch' && (
        <MailSwitchDialog from={p.instance} fromLabel={label} candidates={candidates} onClose={() => setOpen(null)} />
      )}
      {open === 'unwire' && <UnwireDialog from={p.instance} label={label} onClose={() => setOpen(null)} />}
    </div>
  );
}

function ProblemNote({ problem, instance }: { problem: string; instance: string | undefined }) {
  const { busy, error, retry } = useRetryVoid(instance);
  return (
    <div className={WARN} data-mail-problem="">
      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 break-words">
        {problem + '. '}
        <strong>Retry</strong>
        {PROBLEM_AFTER + ' '}
      </span>
      <RetryButton busy={busy} onClick={() => void retry()} />
      <RetryError text={error} />
    </div>
  );
}

export function MailServerCard({ v, status, servers, freshAuth }: MailServerCardProps) {
  const state = slotState(v, status);
  if (state === 'kube') {
    return (
      <SettingsCard id="mail-server" title="Mail server">
        <EmptyState
          data-mail-kube=""
          className="p-4"
          title="Mail isn't available on Kubernetes yet"
          description="Docker or rootless Podman only."
        />
      </SettingsCard>
    );
  }
  const p = status?.provider ?? null;
  return (
    <SettingsCard id="mail-server" title="Mail server" sub={state === 'closed' ? undefined : MAIL_SERVER_SUB}>
      <div className="space-y-3">
        {state === 'closed' && (
          <div data-mail-state="closed">
            <EmptyState data-mail-off="" className="p-4" title="Mail is off">
              <p className="text-sm text-text-muted">
                Turn it on on the server: <Mono>./portcullis mail enable</Mono>.
              </p>
            </EmptyState>
          </div>
        )}
        {state === 'none' && <NoneState servers={servers} />}
        {state === 'wired' && p && <WiredState p={p} status={status} servers={servers} />}
        {v.problem && <ProblemNote problem={v.problem} instance={p?.instance} />}
        <MailFacts v={v} status={status} />
        {v.pending_removal ? <MassRemoval pr={v.pending_removal} freshAuth={freshAuth} /> : null}
      </div>
    </SettingsCard>
  );
}
