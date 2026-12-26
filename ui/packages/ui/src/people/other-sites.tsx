'use client';

/**
 * <OtherSites>: the people sidebar's footer, as the mockup's pnav: "Other
 * sites", the Portal for everyone and the Hub for admins (otherSites: an
 * unsafe URL drops its link). Each opens without an opener or a referrer.
 * It reads only the session (no API call): 9g mounts it off the VPN too.
 */
import { ExternalLink, Globe, Shield } from 'lucide-react';
import { useSession } from '../shell/session';
import { useRoles } from './roles';
import { otherSites } from './nav';

const ICONS = { portal: Globe, hub: Shield } as const;

export function OtherSites() {
  const sites = otherSites(useSession(), useRoles());
  if (sites.length === 0) return null;
  return (
    <div className="mt-auto flex flex-col gap-1 border-t border-border pt-2">
      <p className="px-3 text-xs font-medium uppercase tracking-wide text-text-muted">Other sites</p>
      <ul aria-label="Portcullis sites" className="flex flex-col gap-1">
        {sites.map((s) => {
          const Icon = ICONS[s.key];
          return (
            <li key={s.key}>
              <a
                href={s.href}
                rel="noopener noreferrer"
                data-site={s.key}
                className="flex items-center gap-3 rounded px-3 text-sm font-medium text-text-muted hover:bg-surface-2 hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                style={{ minHeight: 'var(--pc-touch)' }}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{s.label}</span>
                <ExternalLink className="ml-auto h-3.5 w-3.5 shrink-0" aria-hidden="true" />
              </a>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
