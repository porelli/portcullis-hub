'use client';

/**
 * "Connect your AI" (web/myai.js cardHtml; the mockup's ai_card), drawn
 * from GET /api/me/apps' top-level ai and each app's ai.companions:
 *
 *   - the intro and "What's this?";
 *   - no client offered: one line, nothing else;
 *   - All my apps: the aggregate URL, what it covers, then the steps tabs;
 *   - One app only: every companion with its own URL (as the old card:
 *     one in "all my apps" can be added alone too), with its access
 *     words, the community tag, Copy and its Steps;
 *   - Portcullis (administrators): only with an https admin_url;
 *   - Your AI connections (<AIConnections>).
 *
 * Only https URLs are shown (httpsURL); server text is text.
 */
import * as React from 'react';
import { Bot } from 'lucide-react';
import type { MyAITop, MyAppsView } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import {
  AGGREGATE_SERVER,
  MODES,
  aiApps,
  companionKey,
  coverage,
  domainOf,
  httpsURL,
  joinNames,
  serverNames,
} from '../../lib/my-apps/ai';
import { AIConnections } from './ai-connections';
import { AITabs, NO_CLIENT, offeredTabs } from './ai-tabs';
import { CopyButton } from './copy-button';
import { Tag } from './parts';

const SUMMARY = 'inline-flex cursor-pointer items-center text-sm underline';
const TOUCH = { minHeight: 'var(--pc-touch)' } as const;
const NO_TOP: MyAITop = { aggregate_url: '', clients: {} };

function H3({ children }: { children: React.ReactNode }) {
  return <h3 className="mt-5 text-sm font-semibold">{children}</h3>;
}

function URLLine({ url }: { url: string }) {
  return (
    <div className="mai-url mt-1 flex min-w-0 flex-wrap items-center gap-2">
      <Mono className="min-w-0 break-all">{url}</Mono>
      <CopyButton value={url} />
    </div>
  );
}

/** An app_oauth companion's steps (the app signs people in itself). */
function OAuthSteps({ label, url, name }: { label: string; url: string; name: string }) {
  const cmd = `claude mcp add --transport http --scope user ${name} ${url}`;
  return (
    <div className="mt-2 space-y-2 text-sm">
      <p className="flex min-w-0 flex-wrap items-center gap-2">
        Claude Code: <Mono className="break-all">{cmd}</Mono> <CopyButton value={cmd} what="the command" />
      </p>
      <p className="flex min-w-0 flex-wrap items-center gap-2">
        Other MCP clients: server URL <Mono className="break-all">{url}</Mono> <CopyButton value={url} /> · {label}{' '}
        handles the sign-in.
      </p>
    </div>
  );
}

export function ConnectAICard({ view }: { view: MyAppsView }) {
  const top = view.ai || null;
  const apps = aiApps(view.apps);
  const agg = top ? httpsURL(top.aggregate_url) : '';
  const domain = domainOf(agg);
  const names = serverNames(apps);
  const admin = top ? httpsURL(top.admin_url) : '';
  const noClient = !!top && offeredTabs(top).length === 0;
  const { covered, separate } = coverage(apps);

  const rows = apps.flatMap((a) => a.ai.companions.map((c) => ({ a, c, url: httpsURL(c.url) })).filter((r) => !!r.url));

  return (
    <section className="mai-card rounded-lg border border-border bg-surface p-4" aria-labelledby="mai-title">
      <h2 id="mai-title" className="flex items-center gap-2 text-base font-semibold">
        <Bot className="h-5 w-5" aria-hidden="true" />
        Connect your AI
      </h2>
      <p className="mt-1 text-sm">
        Use your apps from Claude or another AI assistant, as yourself. The AI can see and change only what you can.
        What it reads is sent to the AI provider you use. Deleting things always asks for your passkey in this browser.
      </p>
      <details className="mai-what">
        <summary className={SUMMARY} style={TOUCH}>
          What’s this?
        </summary>
        <p className="text-sm text-text-muted">
          An AI assistant such as Claude can use your apps through Portcullis. It signs in as you, with your passkey, so
          it gets exactly your access; you can disconnect it here at any time.
        </p>
      </details>
      {noClient ? (
        <p className="mt-2 text-sm text-text-muted">{NO_CLIENT}</p>
      ) : (
        <>
          {agg && top ? (
            <>
              <H3>All my apps</H3>
              <URLLine url={agg} />
              <p className="mt-1 text-sm text-text-muted">
                {covered.length
                  ? `Covers ${joinNames(covered)} (and anything added later).`
                  : 'Covers your Portcullis account (and any app added later).'}
                {separate.length
                  ? ` ${joinNames(separate)} ${separate.length > 1 ? 'are' : 'is'} connected separately (below).`
                  : ''}
              </p>
              <AITabs
                top={top}
                r={{ url: agg, name: AGGREGATE_SERVER, title: 'Portcullis apps', scope: 'mcp:all' }}
                domain={domain}
              />
            </>
          ) : null}
          {rows.length ? (
            <>
              <H3>One app only</H3>
              <ul className="mai-apps divide-y divide-border">
                {rows.map(({ a, c, url }) => {
                  const key = companionKey(a.id, c.name);
                  const name = names.get(key) || AGGREGATE_SERVER;
                  const oauth = c.identity_mode === 'app_oauth';
                  return (
                    <li key={key} className="mai-app py-2" data-mai-app={a.id} data-mai-companion={c.name}>
                      <div className="flex min-w-0 flex-wrap items-center gap-2">
                        <b className="break-words">{c.label}</b>
                        <Mono className="min-w-0 break-all">{url}</Mono>
                        <span className="text-sm text-text-muted">
                          {oauth ? 'signs in with ' + c.label : MODES[c.mode] || c.mode}
                        </span>
                        {c.official ? null : <Tag tone="off">community</Tag>}
                        <CopyButton value={url} />
                      </div>
                      {oauth ? (
                        <p className="mt-1 text-sm text-text-muted">
                          Claude: add it as a custom connector with “Use Claude’s published identity”; {c.label} asks
                          you to sign in (passkey). {c.label} applies its own rules; Portcullis doesn’t log or confirm
                          its AI actions.
                        </p>
                      ) : null}
                      <details className="mai-steps-box">
                        <summary className={SUMMARY} style={TOUCH}>
                          Steps
                        </summary>
                        {oauth ? (
                          <OAuthSteps label={c.label} url={url} name={name} />
                        ) : (
                          <AITabs
                            top={top || NO_TOP}
                            r={{ url, name, title: c.label, scope: `mcp:${a.id}.${c.name}` }}
                            domain={domain}
                          />
                        )}
                      </details>
                    </li>
                  );
                })}
              </ul>
            </>
          ) : null}
          {admin ? (
            <>
              <H3>Portcullis (administrators)</H3>
              <URLLine url={admin} />
              <p className="mt-1 text-sm text-text-muted">
                Manage Portcullis from Claude Code or another client your administrator enabled it for.
              </p>
            </>
          ) : null}
          <H3>Your AI connections</H3>
          <AIConnections />
        </>
      )}
    </section>
  );
}
