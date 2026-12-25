'use client';

/**
 * The Network section (Plan 7b; the contract is in ../sections.tsx): the
 * jump links, then the old mount roots in order, each holding its card:
 * #domains-root (<DomainsCard>), #localnets-root (<LocalNetsCard>),
 * #vpn-settings-root (<NetworkVpnCard>). Each card loads and fails on its
 * own. The header's status line is networkStatus() of the three reads.
 *
 * The Portcullis MCP's deep links (useSectionQuery: read once, then the
 * URL is /settings/?section=network): ?add=<name>[&provider=<p>] opens Add
 * a domain filled in; ?token=<name> opens Replace token for that domain.
 *
 * Without a QueryClientProvider (only the shell's registry test) it draws
 * the three empty roots.
 */
import * as React from 'react';
import { QueryClientContext } from '@tanstack/react-query';
import { useSession } from '@portcullis/ui';
import type { SectionProps } from '../sections';
import { JumpLinks } from '../jump-links';
import { useSectionQuery } from '../section-query';
import { useSectionStatus } from '../section-status';
import { DomainsCard, type DomainsLink } from '../network/domains-card';
import { LocalNetsCard } from '../network/localnets-card';
import { NetworkVpnCard } from '../network/vpn-card';
import { JUMP, networkStatus } from '../../../lib/hub-settings/network/model';
import { useDomains, useLocalNetworks } from '../../../lib/hub-settings/network/queries';
import { useVPNView } from '../../../lib/instance/queries';

const ITEMS = JUMP.map(([id, label]) => ({ id, label }));

/** The deep link in the section's first parameters, or null. */
export function networkLink(q: URLSearchParams): DomainsLink | null {
  const add = (q.get('add') ?? '').trim();
  if (add) return { add: { name: add, provider: q.get('provider') || null } };
  const token = (q.get('token') ?? '').trim();
  if (token) return { token };
  return null;
}

export function NetworkSection(props: SectionProps) {
  // The app always has the provider; the shell's registry test renders without one (roots only).
  const qc = React.useContext(QueryClientContext);
  if (!qc) {
    return (
      <>
        <div id="domains-root" />
        <div id="localnets-root" />
        <div id="vpn-settings-root" />
      </>
    );
  }
  return <NetworkBody {...props} />;
}

function NetworkBody({ query }: SectionProps) {
  const first = useSectionQuery('network', query);
  const link = React.useMemo(() => networkLink(first), [first]);
  const { domain } = useSession();
  const domains = useDomains();
  const nets = useLocalNetworks();
  const vpn = useVPNView();
  useSectionStatus(networkStatus(domain, domains.data?.list, nets.data, vpn.data));

  return (
    <div className="min-w-0 space-y-4">
      <JumpLinks items={ITEMS} />
      <div id="domains-root">
        <DomainsCard link={link} />
      </div>
      <div id="localnets-root">
        <LocalNetsCard />
      </div>
      <div id="vpn-settings-root">
        <NetworkVpnCard />
      </div>
    </div>
  );
}
