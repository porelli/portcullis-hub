'use client';

/**
 * <OtherSites current>: the "Sites" group under the sidebar's sections, on
 * the Hub and on people.<domain> alike (the Plan 11 mockup; the old shared
 * bar's links, web/directory.js): Portal, Hub (administrators only),
 * People and Sign-in, each `[data-site]`, the current site marked
 * (aria-current="page", no arrow). The others open without an opener or
 * a referrer. `current` is the app: "people" is Sign-in on /signin/.
 * It reads only the session (no API call).
 */
import { usePathname } from 'next/navigation';
import { ExternalLink, Globe, KeyRound, Shield, Users } from 'lucide-react';
import { cn } from '../lib/utils';
import { useSession } from './session';
import { isCurrent } from './app-shell';
import { useRoles } from '../people/roles';
import { otherSites } from '../people/nav';

const ICONS = { portal: Globe, hub: Shield, people: Users, signin: KeyRound } as const;

export interface OtherSitesProps {
  current: 'hub' | 'people';
}

export function OtherSites({ current }: OtherSitesProps) {
  const pathname = usePathname() ?? '/';
  const here = current === 'people' && isCurrent(pathname, '/signin/') ? 'signin' : current;
  const sites = otherSites(useSession(), useRoles(), here);
  if (sites.length === 0) return null;
  return (
    <nav aria-label="Portcullis sites" className="mt-auto flex flex-col gap-1 border-t border-border pt-2">
      <p className="px-3 text-xs font-medium uppercase tracking-wide text-text-muted">Sites</p>
      <ul className="flex flex-col gap-1">
        {sites.map((s) => {
          const Icon = ICONS[s.key];
          return (
            <li key={s.key}>
              <a
                href={s.href}
                rel={s.current ? undefined : 'noopener noreferrer'}
                aria-current={s.current ? 'page' : undefined}
                data-site={s.key}
                className={cn(
                  'flex items-center gap-3 rounded px-3 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                  s.current ? 'bg-accent/10 text-accent' : 'text-text-muted hover:bg-surface-2 hover:text-text'
                )}
                style={{ minHeight: 'var(--pc-touch)' }}
              >
                <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                <span className="truncate">{s.label}</span>
                {!s.current && <ExternalLink className="ml-auto h-3.5 w-3.5 shrink-0" aria-hidden="true" />}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
