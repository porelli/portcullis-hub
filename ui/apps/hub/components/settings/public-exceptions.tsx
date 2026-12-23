'use client';

/**
 * <PublicExceptions draft dispatch error onInvalid>: an app's public
 * exceptions (auth.public_access), the old index.html renderPublicBlock
 * and collectPublic, inside data-public-id="<instance id>":
 *
 * - the description, the "skip Portcullis entirely" warning, what the
 *   Hub strips, the paths and the protected-tier warning, the old words;
 * - "Allow public exceptions" and "Use the template default (on|off)";
 * - with listed shares possible: Only listed shares / All shares, the
 *   "Listed shares (<n>/<max>):" list (each token <Mono> with Remove,
 *   data-pub-token-remove) and the add field (share URLs or tokens, one
 *   per line, as the old textarea). A line without "/" is a bare token
 *   and must match the template's token_pattern: else "Line <n>: tokens
 *   must match <pattern>." inline (never the token: tokens are secrets in
 *   the state) and onInvalid(PUBLIC_KEY, msg), so the tab blocks Save. A
 *   URL is the Hub's to read; the Hub checks every line again;
 * - "Active: …" or "No public router is generated.", the blocked, invalid
 *   token and error notes, and the refusal slot data-public-err (field
 *   public_access, lib/settings/errors PUBLIC_KEY).
 *
 * The draft's access.pub is what's sent (body(d)).
 */
import * as React from 'react';
import { Button, Mono, READ_ONLY_REASON, useCanWrite } from '@portcullis/ui';
import { type Draft, setPublic } from '../../lib/settings/draft';
import { PUBLIC_KEY } from '../../lib/settings/errors';
import { appliesText } from '../../lib/settings/values';
import { useEditorOff } from './editors/option-field';

export interface PublicExceptionsProps {
  draft: Draft;
  /** Applies a change to the newest draft. */
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The refusal shown here ('' / undefined for none). */
  error?: string;
  /** The add field's lines are no tokens (msg) or are fine again (null). */
  onInvalid?: (key: string, msg: string | null) => void;
}

/** The pattern as shown: the template's, without its anchors (the mockup's). */
export const shownPattern = (p: string): string => p.replace(/^\^/, '').replace(/\$$/, '');

/** Why the add field's text is refused ('' if it isn't): a bare token not matching pattern. */
export function newTokensError(text: string, pattern: string | undefined): string {
  if (!pattern) return '';
  let re: RegExp;
  try {
    re = new RegExp(pattern);
  } catch {
    return ''; // not a JavaScript pattern: the Hub decides
  }
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const t = lines[i]!.trim();
    if (t && !t.includes('/') && !re.test(t)) return 'Line ' + (i + 1) + ': tokens must match ' + shownPattern(pattern) + '.';
  }
  return '';
}

const CHK = 'flex items-center gap-2';
const NOTE_BAD = 'rounded border border-danger px-3 py-2 text-sm text-danger-text';
const NOTE_WARN = 'rounded border border-warn px-3 py-2 text-sm text-warn-text';

function joinMono(xs: string[]) {
  return xs.map((x, i) => (
    <React.Fragment key={x + i}>
      {i > 0 && ', '}
      <Mono>{x}</Mono>
    </React.Fragment>
  ));
}

export function PublicExceptions({ draft, dispatch, error, onInvalid }: PublicExceptionsProps) {
  const pa = draft.panel.public_access;
  const pub = draft.access.pub;
  const off = useEditorOff();
  const canWrite = useCanWrite();
  const ids = React.useId();
  const newText = pub?.newText || '';
  const newErr = pa && pub && pub.tokens !== undefined ? newTokensError(newText, pa.token_pattern) : '';
  const report = React.useRef(onInvalid);
  React.useEffect(() => {
    report.current = onInvalid;
  });
  React.useEffect(() => {
    report.current?.(PUBLIC_KEY, newErr || null);
  }, [newErr]);
  if (!pa || !pub) return null;
  const set = (patch: Parameters<typeof setPublic>[1]) => dispatch((d) => setPublic(d, patch));
  const cookies = pa.credential_cookies || [];
  const query = pa.credential_query || [];
  const certKind = pa.policy_tier === 'protected-any@file' ? 'a YubiKey or browser certificate' : 'a YubiKey certificate';
  const tokens = pub.tokens;

  return (
    <div data-public-id={draft.id || ''} className="flex min-w-0 flex-col gap-2 py-3">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="font-medium">Public exceptions</span>
        <span className="text-xs text-text-muted sm:ml-auto">{appliesText({ effect: 'restart' })}</span>
      </div>
      {pa.description && <div className="text-sm text-text-muted">{pa.description}</div>}
      <div className={NOTE_BAD}>
        Requests to these paths skip Portcullis entirely: no forward-auth, no group-gate, no hardware key. Anyone on the internet can
        reach them; only the app&apos;s own checks (share token, share password, expiry) apply.
      </div>
      <div className="text-sm">
        On these paths the Hub strips Authorization, Proxy-Authorization and identity headers
        {cookies.length > 0 && <>, and requests carrying the app&apos;s login cookies ({cookies.join(', ')}) stay behind the gateway</>}
        {query.length > 0 && <>, as do requests with {query.join(', ')} in the query</>}, so app logins can&apos;t bypass the hardware key.
      </div>
      <ul className="list-disc pl-5 text-sm">
        {(pa.paths || []).map((p) => {
          let kind = p.prefix.indexOf('{token}') >= 0 ? 'per share' : p.supporting ? 'supporting, always opened' : 'all shares only';
          kind += p.exact ? ', this exact path only' : p.supporting ? ', static files only' : '';
          return (
            <li key={p.prefix}>
              <Mono>{p.prefix}</Mono> — {p.description}{' '}
              <em className="text-text-muted">
                ({kind}
                {p.broad ? ', broad' : ''})
              </em>
            </li>
          );
        })}
      </ul>
      {pa.policy_tier !== pa.tier_when_active && (
        <div data-public-tier="" className={NOTE_WARN}>
          This app&apos;s policy requires {certKind} at the TLS handshake (<Mono>{pa.policy_tier}</Mono>). While a public path is open,
          ALL of its routers use <Mono>{pa.tier_when_active}</Mono> instead (Traefik picks TLS options per host; this applies to
          protected@file and protected-any@file alike).
          {pa.method === 'native-oidc'
            ? ' This is a native-OIDC app: the certificate is then only checked at login (Keycloak), not on each request.'
            : ' group-gate still requires a valid, unrevoked certificate of the right kind matching the user on every gated request.'}
          {(pa.ungated_routers || []).length > 0 && ' Routers without group-gate lose the handshake check: ' + pa.ungated_routers.join(', ') + '.'}
        </div>
      )}
      <label className={CHK} style={{ minHeight: 'var(--pc-touch)' }}>
        <input type="checkbox" checked={pub.on} disabled={off} onChange={(e) => set({ on: e.target.checked })} className="h-5 w-5" />
        Allow public exceptions
      </label>
      <label className={CHK} style={{ minHeight: 'var(--pc-touch)' }}>
        <input
          type="checkbox"
          checked={pub.useDefault}
          disabled={off}
          onChange={(e) => set({ useDefault: e.target.checked })}
          className="h-5 w-5"
        />
        Use the template default ({pa.enabled_by_default ? 'on' : 'off'})
      </label>
      {tokens !== undefined && (
        <>
          <div role="radiogroup" aria-label="Public shares" className="flex flex-wrap gap-x-4">
            {(['listed', 'all'] as const).map((m) => (
              <label key={m} className={CHK} style={{ minHeight: 'var(--pc-touch)' }}>
                <input
                  type="radio"
                  name={ids + 'mode'}
                  value={m}
                  checked={pub.mode === m}
                  disabled={off}
                  onChange={() => set({ mode: m })}
                  className="h-5 w-5"
                />
                {m === 'listed' ? 'Only listed shares' : 'All shares'}
              </label>
            ))}
          </div>
          <div className="text-sm">
            Listed shares ({tokens.length}/{pa.max_tokens}):
          </div>
          {tokens.map((tok, i) => (
            <div key={tok + i} data-pub-token="" className="flex flex-wrap items-center gap-2">
              <Mono className="break-all">{tok}</Mono>
              <Button
                write
                type="button"
                variant="outline"
                size="sm"
                data-pub-token-remove=""
                aria-label={'Remove ' + tok}
                onClick={() => set({ tokens: tokens.filter((_, j) => j !== i) })}
                style={{ minHeight: 'var(--pc-touch)' }}
              >
                Remove
              </Button>
            </div>
          ))}
          <textarea
            aria-label="Add listed shares"
            aria-describedby={ids + 'hint'}
            aria-invalid={newErr ? true : undefined}
            placeholder="Paste share URLs or tokens, one per line"
            value={newText}
            disabled={off}
            onChange={(e) => set({ newText: e.target.value })}
            className="w-full rounded border border-border bg-surface px-2 py-1 font-mono text-sm"
            rows={3}
          />
          {newErr && (
            <div data-public-new-err="" role="alert" className="text-sm text-danger-text">
              {newErr}
            </div>
          )}
          <small id={ids + 'hint'} className="text-text-muted">
            Tokens must match <Mono>{shownPattern(pa.token_pattern || '')}</Mono>. With no listed share nothing is opened.
          </small>
        </>
      )}
      {!canWrite && <div className="text-xs text-text-muted">{READ_ONLY_REASON}</div>}
      <div data-public-active="" className="text-sm">
        {pa.active ? (
          <>
            Active: {joinMono(pa.published || [])} on {(pa.subdomains || []).join(', ')}
          </>
        ) : (
          'No public router is generated.'
        )}
      </div>
      {pa.blocked && <div className={NOTE_BAD}>{pa.blocked}</div>}
      {pa.invalid_tokens && pa.invalid_tokens.length > 0 && (
        <div className={NOTE_WARN}>
          Not opened (no longer valid for this template): {joinMono(pa.invalid_tokens)}. Saving removes them.
        </div>
      )}
      {pa.error && <div className={NOTE_BAD}>{pa.error}</div>}
      <div data-public-err="" role="alert" hidden={!error} className="text-sm text-danger-text">
        {error || ''}
      </div>
    </div>
  );
}
