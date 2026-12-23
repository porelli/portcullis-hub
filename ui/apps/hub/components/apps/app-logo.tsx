'use client';

/**
 * <AppLogo template initials logo>: a template's logo (GET
 * /api/catalog/<id>/logo.svg) when the catalog has one, else, or when it
 * fails to load, its initials. Decorative: the app's name is next to it.
 */
import * as React from 'react';
import { cn } from '@portcullis/ui';

export function logoSrc(template: string): string {
  return `/api/catalog/${encodeURIComponent(template)}/logo.svg`;
}

export function AppLogo({
  template,
  initials,
  logo,
  className,
}: {
  template: string;
  initials: string;
  /** The catalog entry has a logo (CatalogEntry.logo_url). */
  logo?: boolean;
  className?: string;
}) {
  const [failed, setFailed] = React.useState(false);
  const box = cn(
    'inline-flex h-8 w-8 shrink-0 items-center justify-center overflow-hidden rounded-md border border-border bg-surface-2 text-xs font-semibold text-text',
    className
  );
  if (logo && !failed) {
    return (
      <span className={box} data-app-logo={template}>
        {/* eslint-disable-next-line @next/next/no-img-element -- a static export has no image optimizer; a same-origin SVG */}
        <img src={logoSrc(template)} alt="" className="h-full w-full object-contain" onError={() => setFailed(true)} />
      </span>
    );
  }
  return (
    <span className={box} aria-hidden="true" data-app-logo={template} data-initials="">
      {initials}
    </span>
  );
}
