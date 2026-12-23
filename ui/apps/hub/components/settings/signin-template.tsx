'use client';

/**
 * <SignInTemplate draft signin signinError dispatch error>: the instance's
 * sign-in template pick, the old signin.js instanceHtml and pickChanged,
 * inside data-signin-pick-section:
 *
 * - an mTLS app, an app that takes no template and a failed GET
 *   …/signin (signinError) show the old words and no pick;
 * - else the select data-signin-pick: "<default> (the server default)"
 *   (value "", the mockup's words), every choice, and a saved pick that's
 *   gone as "<id> (not available: disabled or gone)"; the picked one's
 *   sentence (data-signin-pick-sentence);
 * - who can't meet the saved pick (data-signin-pick-saved): "<n> people
 *   with access can't meet it: tom, guest1 (no security key yet)." —
 *   names grouped by their reason, in the Hub's order; it's only shown
 *   while the saved pick is the one picked. It is information: it never
 *   changes what is sent (body(d) has only the pick);
 * - a link to Sign-in methods ↗ and the refusal slot data-signin-pick-err.
 *
 * The draft's signinTemplate is undefined exactly when no pick is shown
 * (initDraft's pickShown).
 */
import * as React from 'react';
import type { BlockedPerson, InstanceSignIn, TemplateChoice } from '@portcullis/api';
import { Mono, READ_ONLY_REASON, useCanWrite } from '@portcullis/ui';
import { type Draft, setSigninTemplate } from '../../lib/settings/draft';
import { plural } from '../../lib/settings/values';
import { useEditorOff } from './editors/option-field';

export interface SignInTemplateProps {
  draft: Draft;
  /** GET /api/instances/{id}/signin; undefined while it failed (signinError). */
  signin?: InstanceSignIn;
  /** Why GET …/signin failed ('' / undefined: it didn't). */
  signinError?: string;
  /** Applies a change to the newest draft. */
  dispatch: (fn: (d: Draft) => Draft) => void;
  /** The refusal shown at the pick ('' / undefined for none). */
  error?: string;
}

/** The blocked people grouped by reason, in order of first appearance. */
function byReason(blocked: BlockedPerson[]): { why: string; users: string[] }[] {
  const out: { why: string; users: string[] }[] = [];
  for (const b of blocked) {
    const g = out.find((x) => x.why === b.why);
    if (g) g.users.push(b.user);
    else out.push({ why: b.why, users: [b.user] });
  }
  return out;
}

function SavedNote({ isv }: { isv: InstanceSignIn }) {
  if (isv.people_unknown) {
    return <span className="text-warn-text">Who can&apos;t meet it isn&apos;t known: {isv.people_unknown}</span>;
  }
  const b = isv.blocked || [];
  if (!b.length) return <span>Everyone who can use {isv.name} can meet it.</span>;
  return (
    <span data-signin-blocked="" className="text-warn-text">
      {plural(b.length, 'person', 'people')} with access can&apos;t meet it:{' '}
      {byReason(b).map((g, i) => (
        <React.Fragment key={g.why}>
          {i > 0 && '; '}
          {g.users.map((u, j) => (
            <React.Fragment key={u}>
              {j > 0 && ', '}
              <Mono>{u}</Mono>
            </React.Fragment>
          ))}{' '}
          ({g.why})
        </React.Fragment>
      ))}
      .
    </span>
  );
}

function Frame({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div data-signin-pick-section="" className="flex min-w-0 flex-col gap-2 py-3">
      <span className="font-medium">{title}</span>
      {children}
    </div>
  );
}

export function SignInTemplate({ draft, signin, signinError, dispatch, error }: SignInTemplateProps) {
  const off = useEditorOff();
  const canWrite = useCanWrite();
  const selId = React.useId();
  const p = draft.panel;
  if (p.method === 'mtls') {
    return (
      <Frame title="Sign-in">
        <div>YubiKey certificate required</div>
        <small className="text-text-muted">
          This app checks a YubiKey certificate at the TLS handshake, on every request: it takes no sign-in template.
        </small>
      </Frame>
    );
  }
  if (!signin) {
    return (
      <Frame title="Sign-in">
        <div className="text-sm text-warn-text">
          The sign-in choices couldn&apos;t be loaded{signinError ? ': ' + signinError : ''}.
        </div>
      </Frame>
    );
  }
  if (!signin.takes_template || draft.signinTemplate === undefined) {
    return (
      <Frame title="Sign-in">
        <div>No Portcullis sign-in template</div>
        <small className="text-text-muted">This app handles its own sign-in (or has none): no template applies.</small>
      </Frame>
    );
  }
  const choices: TemplateChoice[] = signin.choices || [];
  const pick = draft.signinTemplate;
  const saved = p.sign_in_template || '';
  const def = choices.find((c) => c.id === signin.default);
  const gone = saved && !choices.some((c) => c.id === saved) ? saved : '';
  const shown = pick === '' ? def : choices.find((c) => c.id === pick);

  return (
    <Frame title="Sign-in template">
      <select
        id={selId}
        data-signin-pick=""
        aria-label="Sign-in template"
        value={pick}
        disabled={off}
        onChange={(e) => {
          const v = e.target.value;
          dispatch((d) => setSigninTemplate(d, v));
        }}
        className="w-full max-w-[420px] rounded border border-border bg-surface px-2"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        <option value="">{(def ? def.name : signin.default) + ' (the server default)'}</option>
        {choices.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
        {gone && <option value={gone}>{gone + ' (not available: disabled or gone)'}</option>}
      </select>
      {!canWrite && <div className="text-xs text-text-muted">{READ_ONLY_REASON}</div>}
      <small data-signin-pick-sentence="" className="text-text-muted">
        {shown ? shown.sentence : ''}
      </small>
      <div data-signin-pick-err="" role="alert" className="text-sm text-danger-text">
        {error || ''}
      </div>
      <div className="text-sm text-text-muted">
        {pick === saved && (
          <span data-signin-pick-saved="">
            <SavedNote isv={signin} />{' '}
          </span>
        )}
        <a className="underline" href="/settings/?section=signin" target="_blank" rel="noopener">
          Sign-in methods ↗
        </a>
      </div>
    </Frame>
  );
}
