'use client';

/**
 * <MktDrawer id onClose>: a template's details (marketplace.html's drawer,
 * web/marketplace.js drawerBody). A 600 px right-hand sheet from md up, a
 * full-height bottom sheet below, with the create buttons in a sticky
 * footer. Esc and × (data-mkt-close) close it (the page removes ?id=) and
 * the focus returns to the card's Details. A create button closes it, then
 * opens the setup launcher.
 *
 * The Hub's sanitised HTML (the long description, the sign-in notes) goes
 * through <SafeHtml>; every other field is text.
 */
import * as React from 'react';
import type { CatalogEntry } from '@portcullis/api';
import {
  Button,
  Mono,
  SafeHtml,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetTitle,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import { initials } from '../../lib/apps/model';
import { useCatalog, useInstances, useRuntime, useUsage } from '../../lib/apps/queries';
import { plural } from '../../lib/updates/format';
import { cardBadges, compatLine, resourceWarnings } from '../../lib/marketplace/model';
import { AppLogo } from '../apps/app-logo';
import { AppsFilterLink } from '../apps/apps-page';
import { useSetupLauncher } from '../apps/launchers';
import { CompatBadge } from '../apps/status-badge';
import { refusedWhy } from './mkt-card';

/** The manifest's own links: https only (web/marketplace.js safeHref). */
function httpsHref(u: string | null | undefined): string | null {
  return typeof u === 'string' && u.slice(0, 8).toLowerCase() === 'https://' ? u : null;
}

/** capabilities (web/marketplace.js), word for word. */
function capabilities(t: CatalogEntry): string[] {
  const m = t.manifest;
  const a = m.auth;
  const out: string[] = [];
  if (a.sso === true) out.push('Single sign-on');
  else if (a.sso === 'partial') out.push('Partial single sign-on (through the proxy header)');
  const ai = m.ai?.mcp || [];
  if (ai.length) out.push('AI support: ' + ai.length + (ai.length === 1 ? ' companion' : ' companions'));
  if (m.vpn) out.push('Can be a VPN provider');
  if (t.mail_provider) out.push('Can be this server’s mail provider');
  if (m.instances === 'multi') out.push('Multi-instance');
  if (t.routerless) out.push('No web page (people use its own client)');
  const po = t.primary_only_reasons || [];
  if (po.length || m.placement === 'primary_only')
    out.push('Runs on the primary server only' + (po.length ? ' (' + po.join('; ') + ')' : ''));
  return out;
}

/** fmtMiB (web/marketplace.js). */
function fmtMiB(mib: number): string {
  if (mib < 1024) return mib + ' MiB';
  const g = mib / 1024;
  return (Number.isInteger(g) ? String(g) : g.toFixed(1)) + ' GiB';
}

/** Each resource need, with resourceWarnings' "more than this server has …" when the host falls short. */
function resources(t: CatalogEntry, warnings: string[]): Array<{ need: string; warn: string }> {
  const r = t.manifest.resources || {};
  const needs: string[] = [];
  if (typeof r.min_memory_mib === 'number') needs.push('needs ≥ ' + fmtMiB(r.min_memory_mib) + ' RAM');
  if (typeof r.min_disk_gib === 'number') needs.push('needs ≥ ' + r.min_disk_gib + ' GiB free disk');
  return needs.map((need) => {
    const w = warnings.find((x) => x.startsWith(need + ' '));
    return { need, warn: w ? w.slice(need.length + 1) : '' };
  });
}

/** Section headings: h3 under the sheet's h2 title (heading order). */
const H3 = 'mt-4 mb-1 text-sm font-semibold text-text';
const LIST = 'list-disc space-y-0.5 pl-5 text-sm';

/** The Marketplace's Details button for a template (the focus goes back to it). */
function detailsButton(id: string): HTMLElement | undefined {
  return Array.from(document.querySelectorAll<HTMLElement>('[data-mkt-open]')).find(
    (b) => b.getAttribute('data-mkt-open') === id
  );
}

export function MktDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { data: catalog } = useCatalog();
  const { data: runtime } = useRuntime();
  const { data: instances } = useInstances();
  const { data: usage } = useUsage();
  const setup = useSetupLauncher();
  const whyId = React.useId();
  const contentRef = React.useRef<HTMLDivElement>(null);
  // A create button hands the focus to the setup form, not back to Details.
  const toSetup = React.useRef(false);

  const t = catalog?.[id];
  if (!t) return null;
  const m = t.manifest;

  const inUse = instances ? instances.filter((i) => i.template === t.id).length : (t.instances || []).length;
  const compat = compatLine(t, runtime);
  const why = refusedWhy(t, compat);
  const blocked = compat.verdict === 'refused' ? { disabled: true, 'aria-describedby': whyId } : {};
  const create = (another: boolean) => () => {
    toSetup.current = true;
    onClose();
    if (another) setup.open(t.id, { another: true });
    else setup.open(t.id);
  };

  const home = httpsHref(m.links?.website);
  const src = httpsHref(m.links?.source);
  const srcNote = m.links?.source_note || '';
  const opts = m.settings?.options || [];
  const req = opts.filter((o) => o.required).map((o) => o.label || o.key);
  const caps = capabilities(t);
  const badges = cardBadges(t);
  const res = resources(t, usage ? resourceWarnings(t, usage) : []);
  const reasons = t.compat?.reasons || [];
  const shots = (t.screenshot_urls || []).map((_, i) => ({
    src: `/api/catalog/${encodeURIComponent(t.id)}/screenshots/${i}`,
    caption: m.screenshots?.[i]?.caption || '',
  }));

  const linkClass = 'text-accent hover:underline';
  const meta: React.ReactNode[] = [];
  if (home)
    meta.push(
      <a key="home" href={home} target="_blank" rel="noopener noreferrer" className={linkClass}>
        Homepage ↗
      </a>
    );
  if (src)
    meta.push(
      <a key="src" href={src} target="_blank" rel="noopener noreferrer" className={linkClass}>
        Source ↗
      </a>
    );
  else if (srcNote) meta.push(<span key="src">{srcNote}</span>);
  meta.push(<span key="cat">{t.category_label || 'Other'}</span>);
  meta.push(
    <span key="from">
      from <Mono>{t.source}</Mono>
    </span>
  );

  const footerButton = 'w-full md:w-auto';

  return (
    <Sheet open onOpenChange={(open) => !open && onClose()}>
      <SheetContent
        ref={contentRef}
        id="mkt-drawer"
        data-mkt-for={t.id}
        side={wide ? 'right' : 'bottom'}
        closeProps={{ 'data-mkt-close': '' }}
        className={cn('flex flex-col gap-0 p-0', wide ? 'w-full! sm:max-w-[600px]!' : 'h-dvh max-h-dvh')}
        onOpenAutoFocus={(e) => {
          // The × first (the old drawer's initial focus); the title names the dialog.
          e.preventDefault();
          contentRef.current?.querySelector<HTMLElement>('[data-mkt-close]')?.focus();
        }}
        onCloseAutoFocus={(e) => {
          e.preventDefault();
          if (toSetup.current) return;
          detailsButton(t.id)?.focus();
        }}
      >
        <div className="border-b border-border p-4 pr-14">
          <SheetTitle className="flex min-w-0 items-center gap-2.5">
            <AppLogo template={t.id} initials={initials(m.name || t.id)} logo={!!t.logo_url} className="h-10 w-10" />
            <span className="min-w-0 break-words">{m.name}</span>
          </SheetTitle>
          <SheetDescription className="mt-1">{m.description}</SheetDescription>
          <p data-mkt-meta="" className="mt-2 text-sm text-text-muted">
            {meta.map((x, i) => (
              <React.Fragment key={i}>
                {i > 0 && ' · '}
                {x}
              </React.Fragment>
            ))}
          </p>
        </div>

        {/* Scrolls on its own: a named region in the tab order (axe scrollable-region-focusable). */}
        <div
          role="region"
          aria-label="Details"
          tabIndex={0}
          data-mkt-body=""
          className="min-h-0 flex-1 overflow-y-auto p-4 focus:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <section data-mkt-about="">
            {m.long_description_html ? (
              <SafeHtml html={m.long_description_html} />
            ) : (
              <p className="text-sm">{m.description}</p>
            )}
          </section>

          {m.auth.notes_html && (
            <section data-mkt-notes="">
              <h3 className={H3}>Sign-in notes</h3>
              <SafeHtml html={m.auth.notes_html} />
            </section>
          )}

          <h3 className={H3}>Settings</h3>
          <p className="text-sm">
            {opts.length
              ? plural(opts.length, 'setting') + (req.length ? ' · Required: ' + req.join(', ') : '')
              : 'Nothing to fill in.'}
          </p>

          <h3 className={H3}>Capabilities</h3>
          {caps.length > 0 && (
            <ul className={LIST} data-mkt-caps="">
              {caps.map((c) => (
                <li key={c}>{c}</li>
              ))}
            </ul>
          )}
          {badges.length > 0 && (
            <dl className="mt-2 space-y-1 text-sm" data-mkt-badges="">
              {badges.map((b) => (
                <div key={b.label} className="flex flex-wrap gap-x-2">
                  <dt className="font-semibold">{b.label}</dt>
                  {b.meaning && <dd className="text-text-muted">{b.meaning}</dd>}
                </div>
              ))}
            </dl>
          )}
          {!caps.length && !badges.length && <p className="text-sm text-text-muted">None of note.</p>}

          {res.length > 0 && (
            <section data-mkt-resources="">
              <h3 className={H3}>Resources</h3>
              <ul className={LIST}>
                {res.map((r) => (
                  <li key={r.need}>
                    {r.need}
                    {r.warn && (
                      <>
                        {' '}
                        <span data-mkt-res-warn="" className="font-medium text-warn-text">
                          {r.warn}
                        </span>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          )}

          {compat.words && (
            <section data-mkt-compat="">
              <h3 className={H3}>On this server</h3>
              {compat.verdict === 'ok' ? <p className="text-sm">{compat.words}</p> : <CompatBadge compat={t.compat} />}
              {reasons.length > 0 && (
                <ul className={cn(LIST, 'mt-1')}>
                  {reasons.map((r) => (
                    <li key={r}>{r}</li>
                  ))}
                </ul>
              )}
            </section>
          )}

          {shots.length > 0 && (
            <section data-mkt-shots="">
              <h3 className={H3}>Screenshots</h3>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {shots.map((s) => (
                  <figure key={s.src} className="space-y-1">
                    {/* eslint-disable-next-line @next/next/no-img-element -- a static export has no image optimizer; the catalog route */}
                    <img src={s.src} alt={s.caption} className="w-full rounded border border-border" />
                    {s.caption && <figcaption className="text-xs text-text-muted">{s.caption}</figcaption>}
                  </figure>
                ))}
              </div>
            </section>
          )}
        </div>

        <div
          data-mkt-use={t.id}
          className="sticky bottom-0 flex flex-col gap-2 border-t border-border bg-surface p-4 md:flex-row md:flex-wrap md:items-center"
        >
          {why && (
            <p id={whyId} data-mkt-why="" className="w-full text-sm text-danger-text">
              {why}
            </p>
          )}
          {inUse > 0 && (
            <span className="inline-flex items-center self-start rounded-full border border-success/50 bg-surface-2 px-2.5 py-0.5 text-xs font-medium text-text md:self-auto">
              in use · {plural(inUse, 'instance')}
            </span>
          )}
          <span className="hidden flex-1 md:block" />
          {inUse > 0 ? (
            <>
              <Button asChild variant="outline" size="lg" className={footerButton}>
                <AppsFilterLink template={t.id}>Show in Apps</AppsFilterLink>
              </Button>
              {m.instances === 'multi' && (
                <Button write size="lg" className={footerButton} data-add-instance={t.id} {...blocked} onClick={create(true)}>
                  Add instance
                </Button>
              )}
            </>
          ) : (
            <Button write size="lg" className={footerButton} data-install={t.id} {...blocked} onClick={create(false)}>
              Install…
            </Button>
          )}
        </div>
      </SheetContent>
    </Sheet>
  );
}
