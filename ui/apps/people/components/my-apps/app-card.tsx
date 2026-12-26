'use client';

/**
 * One app on My apps (web/myapps.js card(); the mockup's app_card): the
 * head (the icon, the name, a link only for an http(s) URL, opened in a new
 * tab), the tags in words, then the caller's own credentials, entries and
 * values. An app with nothing of its own is its head only.
 */
import * as React from 'react';
import { Bot, ExternalLink, Globe, Wifi } from 'lucide-react';
import type { MyApp } from '@portcullis/api';
import { safeURL, type FreshAuthInfo } from '@portcullis/ui';
import { CredRow } from './cred-row';
import { EntryRow } from './entry-row';
import { ValueRow } from './value-row';
import { Tag } from './parts';

export interface AppCardProps {
  app: MyApp;
  /** The view's fresh sign-in client (for the credential rows). */
  fa?: FreshAuthInfo | null;
}

export function AppCard({ app, fa }: AppCardProps) {
  const url = safeURL(app.url);
  const name = app.name || app.id;
  const creds = app.credentials || [];
  const entries = app.entries || [];
  const values = app.values || [];
  const hasAI = !!app.ai && (app.ai.companions || []).length > 0;
  const own = creds.length + entries.length + values.length > 0;
  const headingId = `ma-app-${app.id}`;
  return (
    <article
      className="ma-app rounded-lg border border-border bg-surface p-4"
      data-ma-app={app.id}
      aria-labelledby={headingId}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <span
          className="inline-flex h-8 w-8 shrink-0 items-center justify-center rounded bg-surface-2"
          aria-hidden="true"
        >
          {app.icon ? app.icon : <Globe className="h-4 w-4" />}
        </span>
        <h2 id={headingId} className="min-w-0 break-words text-base font-semibold">
          {url ? (
            <a
              href={url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-1 underline-offset-2 hover:underline"
            >
              {name}
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          ) : (
            name
          )}
        </h2>
        {app.no_access ? <Tag tone="warn">No access</Tag> : !url ? <Tag tone="off">No web page</Tag> : null}
        {app.vpn_only ? (
          <Tag tone="info" icon={Wifi}>
            VPN only
          </Tag>
        ) : null}
        {hasAI ? (
          <Tag tone="info" icon={Bot}>
            AI
          </Tag>
        ) : null}
      </div>
      {app.no_access ? (
        <p className="mt-2 text-sm text-text-muted">
          You can&apos;t open this app now; your own entries stay yours to change.
        </p>
      ) : null}
      {app.vpn_only ? (
        <p className="mt-2 text-sm text-text-muted">Reachable only while you are connected to the VPN.</p>
      ) : null}
      {!own && hasAI ? (
        <p className="mt-2 text-sm text-text-muted">
          No personal settings. You can use it from your AI assistant: see Connect your AI above.
        </p>
      ) : null}
      {own ? (
        <dl className="ma-values mt-2 divide-y divide-border">
          {creds.map((c) => (
            <CredRow key={'c:' + c.key} app={app} c={c} fa={fa} />
          ))}
          {entries.map((e) => (
            <EntryRow key={'e:' + e.key} appID={app.id} e={e} />
          ))}
          {values.map((v) => (
            <ValueRow key={'v:' + v.key} v={v} />
          ))}
        </dl>
      ) : null}
    </article>
  );
}
