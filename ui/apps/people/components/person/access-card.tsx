'use client';

/**
 * <AccessCard>: "VPN devices and SSH" on a person's page: their VPN
 * devices (<VPNCard>, Remove… only with the Sign-in view's
 * can.vpn_remove) and, under SSH access, Plan 6's <PersonSSHCard> in
 * <div data-pp-ssh> (its Revoke all asks with the old text). The routes
 * check the caller again.
 */
import * as React from 'react';
import { ShieldCheck } from 'lucide-react';
import { VPNCard } from '../signin/vpn-card';
import { PersonSSHCard } from '../ssh/ssh-card';
import { usePersonSignIn } from './signin-card';

export function AccessCard({ user }: { user: string }) {
  const can = usePersonSignIn(user).data?.can;
  const base = `/api/people/${encodeURIComponent(user)}/vpn-devices`;
  const source = React.useMemo(
    () =>
      can?.vpn_remove === true
        ? { list: base, remove: (id: string) => `${base}/${encodeURIComponent(id)}` }
        : { list: base },
    [base, can?.vpn_remove]
  );
  return (
    <section
      id="pp-access"
      aria-labelledby="pd-pp-access-h"
      className="min-w-0 space-y-4 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pd-pp-access-h" className="flex items-center gap-2 text-lg font-semibold">
        <ShieldCheck className="size-4" aria-hidden="true" />
        VPN devices and SSH
      </h2>
      <VPNCard source={source} headingId="pd-pp-vpn-h" />
      <div data-pp-ssh={user}>
        <PersonSSHCard user={user} />
      </div>
    </section>
  );
}
