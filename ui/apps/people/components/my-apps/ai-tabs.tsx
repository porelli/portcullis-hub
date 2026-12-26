'use client';

/**
 * The steps per AI client for one MCP resource (web/myai.js steps() and
 * selectTab; the mockup's ai_tabs): "Claude desktop / claude.ai", "Claude
 * Code" and "Other MCP clients", only those the administrator offers.
 * WAI-ARIA tabs: unique ids (useId), aria-controls / aria-labelledby, only
 * the selected tab in the tab order, ArrowLeft / ArrowRight wrap, Home and
 * End jump. Every panel stays in the DOM (hidden), so its hooks are there.
 * Each id, command and URL has a Copy button.
 */
import * as React from 'react';
import type { MyAITop } from '@portcullis/api';
import { Mono, cn } from '@portcullis/ui';
import { CopyButton } from './copy-button';

/** The resource the steps add: its URL, Claude Code name, connector title and OAuth scope. */
export interface AIResource {
  url: string;
  name: string;
  title: string;
  scope: string;
}

export const NO_CLIENT = 'No AI client is offered right now; ask an administrator.';

type TabKey = 'claude' | 'claude_code' | 'generic';

const LABELS: Record<TabKey, string> = {
  claude: 'Claude desktop / claude.ai',
  claude_code: 'Claude Code',
  generic: 'Other MCP clients',
};

/** The tabs top offers, in order. */
export function offeredTabs(top: Pick<MyAITop, 'clients'> | null | undefined): TabKey[] {
  const c = top?.clients || {};
  return (['claude', 'claude_code', 'generic'] as const).filter((k) => !!c[k]);
}

/** The Claude Code command for r (with the client's id and callback port). */
export function claudeCodeCommand(clientID: string, port: number, r: Pick<AIResource, 'name' | 'url'>): string {
  return `claude mcp add --transport http --scope user --client-id ${clientID} --callback-port ${port} ${r.name} ${r.url}`;
}

function Code({ children }: { children: string }) {
  return <Mono className="break-all">{children}</Mono>;
}

function Panel({ k, top, r, domain }: { k: TabKey; top: MyAITop; r: AIResource; domain: string }) {
  const c = top.clients;
  if (k === 'claude' && c.claude) {
    return (
      <>
        <ol className="list-decimal space-y-2 pl-5 text-sm">
          <li>
            Open Claude → Customize → Connectors → Add custom connector.
            <div className="text-text-muted">
              (Team or Enterprise plan: ask an Owner to add it in Organization settings → Connectors → Add → Custom →
              Web, then click Connect.)
            </div>
          </li>
          <li>
            Name: <b>{r.title}</b> · URL: <Code>{r.url}</Code> <CopyButton value={r.url} />
          </li>
          <li>
            Open Advanced settings (or choose “Use your own OAuth client”): OAuth Client ID{' '}
            <Code>{c.claude.client_id}</Code> <CopyButton value={c.claude.client_id} />. Leave the client secret empty.
          </li>
          <li>Click Add, then Connect. Sign in with your passkey and allow access.</li>
        </ol>
        <p className="mt-2 text-sm text-text-muted">
          Claude connects from Anthropic’s servers, so this works only while {domain} is reachable from the internet.
        </p>
      </>
    );
  }
  if (k === 'claude_code' && c.claude_code) {
    const cmd = claudeCodeCommand(c.claude_code.client_id, c.claude_code.callback_port, r);
    return (
      <>
        <p className="text-sm">Paste in a terminal:</p>
        <div className="mt-1 flex min-w-0 flex-wrap items-center gap-2">
          <Code>{cmd}</Code>
          <CopyButton value={cmd} what="the command" />
        </div>
        <p className="mt-2 text-sm">
          Then start Claude Code, type <Code>/mcp</Code>, choose <Code>{r.name}</Code> and sign in with your passkey in
          the browser that opens.
        </p>
      </>
    );
  }
  if (k === 'generic' && c.generic) {
    const redirect = (c.generic.redirect_uris || [])[0] || '';
    return (
      <>
        <p className="text-sm">
          Server URL: <Code>{r.url}</Code> <CopyButton value={r.url} /> · Transport: Streamable HTTP
        </p>
        <p className="mt-2 text-sm">
          OAuth: authorization server discovered automatically (Keycloak at {'auth.' + domain}) · Client ID{' '}
          <Code>{c.generic.client_id}</Code> <CopyButton value={c.generic.client_id} /> · no secret · PKCE S256 ·
          redirect <Code>{redirect}</Code> · scope <Code>{r.scope}</Code>
        </p>
      </>
    );
  }
  return null;
}

export interface AITabsProps {
  top: MyAITop;
  r: AIResource;
  /** The main domain (the aggregate URL's, without mcp.). */
  domain: string;
}

export function AITabs({ top, r, domain }: AITabsProps) {
  const base = React.useId();
  const tabs = offeredTabs(top);
  const [cur, setCur] = React.useState<TabKey | undefined>(tabs[0]);
  const refs = React.useRef<Partial<Record<TabKey, HTMLButtonElement | null>>>({});
  if (!tabs.length) return <p className="text-sm text-text-muted">{NO_CLIENT}</p>;
  const sel = cur && tabs.includes(cur) ? cur : tabs[0]!;
  const tabID = (k: TabKey) => `${base}-tab-${k}`;
  const panelID = (k: TabKey) => `${base}-panel-${k}`;

  const onKey = (ev: React.KeyboardEvent) => {
    const i = tabs.indexOf(sel);
    let j: number;
    switch (ev.key) {
      case 'ArrowRight':
        j = (i + 1) % tabs.length;
        break;
      case 'ArrowLeft':
        j = (i - 1 + tabs.length) % tabs.length;
        break;
      case 'Home':
        j = 0;
        break;
      case 'End':
        j = tabs.length - 1;
        break;
      default:
        return;
    }
    ev.preventDefault();
    const k = tabs[j]!;
    setCur(k);
    refs.current[k]?.focus();
  };

  return (
    <div className="mt-3" data-mai-tabs="">
      <div
        role="tablist"
        aria-label="AI clients"
        className="flex flex-wrap gap-1 border-b border-border"
        onKeyDown={onKey}
      >
        {tabs.map((k) => {
          const on = k === sel;
          return (
            <button
              key={k}
              ref={(el) => {
                refs.current[k] = el;
              }}
              type="button"
              role="tab"
              id={tabID(k)}
              aria-controls={panelID(k)}
              aria-selected={on}
              tabIndex={on ? 0 : -1}
              data-mai-tab={k}
              onClick={() => setCur(k)}
              className={cn(
                '-mb-px border-b-2 px-3 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus',
                on ? 'border-accent font-semibold text-text' : 'border-transparent text-text-muted hover:text-text'
              )}
              style={{ minHeight: 'var(--pc-touch)' }}
            >
              {LABELS[k]}
            </button>
          );
        })}
      </div>
      {tabs.map((k) => (
        <div
          key={k}
          role="tabpanel"
          id={panelID(k)}
          aria-labelledby={tabID(k)}
          tabIndex={0}
          data-mai-panel={k}
          hidden={k !== sel}
          className="min-w-0 pt-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        >
          <Panel k={k} top={top} r={r} domain={domain} />
        </div>
      ))}
    </div>
  );
}
