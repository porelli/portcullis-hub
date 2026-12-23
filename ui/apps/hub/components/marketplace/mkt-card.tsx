'use client';

/**
 * <MktCard t runtime inUse onOpen>: one Marketplace card (marketplace.html,
 * web/marketplace.js card()). Everything it says is on the card, never in
 * a title tooltip: the badges' words (their meanings are in the drawer),
 * and for a template this server refuses, the reason as a red line that
 * the disabled Install… (or Add instance) points at.
 *
 * The footer: the compat badge (degraded or refused, for this runtime), then
 * an installed app's "in use · n instance(s)", Show in Apps and, when it is
 * multi-instance, Add instance; any other app's Install…; then Details.
 */
import * as React from 'react';
import type { CatalogEntry, RuntimeInfo } from '@portcullis/api';
import { Badge, Button, cn } from '@portcullis/ui';
import { initials } from '../../lib/apps/model';
import { plural } from '../../lib/updates/format';
import { cardBadges, compatLine } from '../../lib/marketplace/model';
import { AppLogo } from '../apps/app-logo';
import { AppsFilterLink } from '../apps/apps-page';
import { useSetupLauncher } from '../apps/launchers';
import { CompatBadge } from '../apps/status-badge';

/** compatWhere (web/index.html): where the verdict applies. */
function compatWhere(runtime: string): string {
  return runtime === 'kubernetes' ? 'on Kubernetes' : 'under rootless Podman';
}

/** A refused template's red line ("Can't run under rootless Podman: …"); '' otherwise. The card and the drawer share it. */
export function refusedWhy(t: CatalogEntry, compat: ReturnType<typeof compatLine>): string {
  if (compat.verdict !== 'refused' || !t.compat) return '';
  return "Can't run " + compatWhere(t.compat.runtime) + ': ' + compat.reasons.join('; ');
}

const BADGE = 'inline-flex items-center rounded border px-1.5 text-xs font-semibold leading-5 whitespace-nowrap';

function badgeTone(label: string): string {
  if (label === 'SSO' || label === 'SSO*') return 'border-success/50 text-text';
  if (label === 'Public') return 'border-warn/60 text-warn-text';
  return 'border-border text-text-muted';
}

/** The old hooks on the two kind badges (data-managed-by-portcullis, data-no-web-page). */
function badgeHook(t: CatalogEntry, label: string): Record<string, string> {
  if (label === 'Managed by Portcullis' && t.mail_provider) return { 'data-managed-by-portcullis': t.id };
  if (label === 'No web page' && t.routerless) return { 'data-no-web-page': t.id };
  return {};
}

export function MktCard({
  t,
  runtime,
  inUse,
  onOpen,
}: {
  t: CatalogEntry;
  runtime: RuntimeInfo | undefined;
  /** The template's installed instances. */
  inUse: number;
  onOpen: (id: string) => void;
}) {
  const setup = useSetupLauncher();
  const whyId = React.useId();
  const m = t.manifest;
  // Unknown runtime: the template's own verdict stands (compatLine fails closed).
  const compat = compatLine(t, runtime);
  const refused = compat.verdict === 'refused';
  const why = refusedWhy(t, compat);
  const blocked = refused ? { disabled: true, 'aria-describedby': whyId } : {};
  const community = t.source !== 'portcullis';
  const badges = cardBadges(t);

  return (
    <div
      data-mkt-card={t.id}
      data-id={t.id}
      className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-surface p-3.5"
    >
      <div className="flex min-w-0 items-center gap-2.5">
        <AppLogo template={t.id} initials={initials(m.name || t.id)} logo={!!t.logo_url} />
        <span className="min-w-0 flex-1 truncate font-semibold" title={m.name}>
          {m.name}
        </span>
        {t.mail_provider && (
          <Badge variant="outline" data-mail-badge="">
            mail server
          </Badge>
        )}
        <span
          data-source={t.source}
          className={cn(
            'rounded border px-1.5 font-mono text-xs',
            community ? 'border-border text-text-muted' : 'border-accent/50 text-accent'
          )}
        >
          {t.source}
        </span>
      </div>
      <p className="text-sm leading-snug text-text-muted">{m.description}</p>
      {badges.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {badges.map((b) => (
            <span key={b.label} className={cn(BADGE, badgeTone(b.label))} {...badgeHook(t, b.label)}>
              {b.label}
            </span>
          ))}
        </div>
      )}
      {(m.tags || []).length > 0 && (
        <div className="flex flex-wrap gap-1">
          {(m.tags || []).map((g) => (
            <span key={g} className="rounded bg-surface-2 px-1.5 font-mono text-xs text-text-muted">
              {g}
            </span>
          ))}
        </div>
      )}
      {why && (
        <p id={whyId} data-mkt-why="" className="text-sm text-danger-text">
          {why}
        </p>
      )}
      <div
        data-mkt-use={t.id}
        className="mt-auto flex flex-wrap items-center gap-2 border-t border-border/60 pt-2"
      >
        {compat.verdict !== 'ok' && <CompatBadge compat={t.compat} />}
        {inUse > 0 && (
          <span className="inline-flex items-center rounded-full border border-success/50 bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-text">
            in use · {plural(inUse, 'instance')}
          </span>
        )}
        <span className="flex-1" />
        {inUse > 0 ? (
          <>
            <Button asChild variant="outline" size="sm">
              <AppsFilterLink template={t.id}>Show in Apps</AppsFilterLink>
            </Button>
            {m.instances === 'multi' && (
              <Button
                write
                variant="outline"
                size="sm"
                data-add-instance={t.id}
                {...blocked}
                onClick={() => setup.open(t.id, { another: true })}
              >
                Add instance
              </Button>
            )}
          </>
        ) : (
          <Button write size="sm" data-install={t.id} {...blocked} onClick={() => setup.open(t.id)}>
            Install…
          </Button>
        )}
        <Button variant="ghost" size="sm" data-mkt-open={t.id} onClick={() => onOpen(t.id)}>
          Details
        </Button>
      </div>
    </div>
  );
}
