'use client';

/**
 * <SignInTemplate draft signin signinError dispatch error>: the instance's
 * sign-in template pick, the old signin.js instanceHtml and pickChanged,
 * inside data-signin-pick-section (titled "Sign-in"):
 *
 * - an mTLS app, an app that takes no template and a failed GET
 *   …/signin (signinError) show the old words and no pick;
 * - else the select data-signin-pick (data-saved, data-instance,
 *   data-name): "Default (<name> · <score>)" (value ""), every choice as
 *   "<name> · <score>", and a saved pick that's gone as "<id> (not
 *   available: disabled or gone)"; every option carries data-sentence, and
 *   the picked one's sentence (data-signin-pick-sentence) follows at once;
 * - while the saved pick is the one picked, who can't meet it
 *   (data-signin-pick-saved): "<n> people who can use <name> can't meet
 *   it: **tom** (no key) · … — they'll see what's missing when they open
 *   <name>";
 * - while another is picked, data-signin-pick-impact (role="status")
 *   instead: "Checking who this choice blocks…", then PREVIEW_MS after the
 *   last change POST /api/signin/impact {instance, pick}, this instance's
 *   own entry: nobody (data-signin-blocked-none) or "<n> people who can use
 *   <name> would no longer be able to sign in to it: <LIST_MAX names, and N
 *   more> — if you save this choice" (data-signin-blocked). The latest pick
 *   wins: an answer for an older one is dropped;
 * - a link to Sign-in methods ↗ and the refusal slot data-signin-pick-err
 *   (the tab places a refusal there by its field, sign_in_template).
 *
 * All of it is information: body(d) has only the pick (sign_in_template
 * only when it differs from the saved one; "" = the default). Names,
 * sentences and reasons are text nodes. The draft's signinTemplate is
 * undefined exactly when no pick is shown (initDraft's pickShown).
 */
import * as React from 'react';
import { api, ApiError, unwrap, type Blocked, type InstanceSignIn, type SignInImpact, type TemplateChoice } from '@portcullis/api';
import { READ_ONLY_REASON, useCanWrite } from '@portcullis/ui';
import { type Draft, setSigninTemplate } from '../../lib/settings/draft';
import { LIST_MAX, blockedParts, plural, scoreText } from '../../lib/hub-settings/signin/model';
import { PREVIEW_MS } from '../../lib/hub-settings/signin/queries';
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

/** "**bob** (password only) · **carol** (password only) · and N more" (clipped at max). */
function BlockedList({ blocked, max }: { blocked: Blocked[]; max?: number }) {
  const { shown, more } = blockedParts(blocked, max);
  return (
    <>
      {shown.map((b, i) => (
        <React.Fragment key={i}>
          {i > 0 ? ' · ' : null}
          <b>{b.user}</b> ({b.why})
        </React.Fragment>
      ))}
      {more > 0 ? ` · and ${more} more` : null}
    </>
  );
}

/** Who can't meet the saved pick. */
function SavedNote({ isv }: { isv: InstanceSignIn }) {
  if (isv.people_unknown) {
    return <span className="text-warn-text">Who can&apos;t meet it isn&apos;t known: {isv.people_unknown}</span>;
  }
  const b = isv.blocked || [];
  if (!b.length) return <span>Everyone who can use {isv.name} can meet it.</span>;
  return (
    <span data-signin-blocked="" className="text-warn-text">
      {plural(b.length, 'person', 'people') + ' who can use ' + isv.name + " can't meet it"}: <BlockedList blocked={b} />{' '}
      <span className="text-text-muted">— they&apos;ll see what&apos;s missing when they open {isv.name}</span>
    </span>
  );
}

/** The impact read's state for one pick. */
type Impact =
  | { pick: string; state: 'checking' }
  | { pick: string; state: 'done'; unknown: string; blocked: Blocked[] }
  | { pick: string; state: 'failed'; text: string };

/** Who the picked choice newly blocks (the old blockedNote(…, true)). */
function ImpactNote({ imp, name }: { imp: Impact; name: string }) {
  if (imp.state === 'checking') return <small className="text-text-muted">Checking who this choice blocks…</small>;
  if (imp.state === 'failed') return <span className="text-warn-text">{imp.text}</span>;
  if (imp.unknown) return <span className="text-warn-text">Who this choice blocks isn&apos;t known: {imp.unknown}</span>;
  if (!imp.blocked.length) {
    return <small data-signin-blocked-none="">Nobody who can use {name} is newly blocked by this choice.</small>;
  }
  return (
    <span data-signin-blocked="" className="text-warn-text">
      {plural(imp.blocked.length, 'person', 'people') + ' who can use ' + name + ' would no longer be able to sign in to it'}:{' '}
      <BlockedList blocked={imp.blocked} max={LIST_MAX} /> <span className="text-text-muted">— if you save this choice</span>
    </span>
  );
}

/**
 * Who pick newly blocks on instance, PREVIEW_MS after the last change;
 * undefined while pick is the saved one (or there's no pick). Every pick
 * made (changed()) starts a new round: only an answer for the current
 * round and pick is shown, and an answer for an older one is dropped (each
 * read's own live flag, cleared when a newer pick supersedes it).
 */
function useImpact(instance: string, pick: string | undefined, saved: string): { imp?: Impact; changed: () => void } {
  const [round, setRound] = React.useState(0);
  const [answer, setAnswer] = React.useState<{ round: number; imp: Impact } | undefined>(undefined);
  const asking = pick !== undefined && pick !== saved;
  React.useEffect(() => {
    if (!asking || pick === undefined) return;
    // This read's own flag: cleared once a newer pick (or unmount) supersedes it.
    let live = true;
    const timer = setTimeout(async () => {
      let imp: Impact;
      try {
        const r = await unwrap<SignInImpact>(await api.POST('/api/signin/impact', { body: { instance, pick } }));
        const mine = (r.affected || []).find((a) => a.kind === 'instance' && a.instance === instance);
        imp = { pick, state: 'done', unknown: r.unknown || '', blocked: mine ? mine.blocked || [] : [] };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        const refused = err instanceof ApiError && err.status === 409;
        imp = { pick, state: 'failed', text: (refused ? 'Refused: ' : "Who this choice blocks couldn't be worked out: ") + msg };
      }
      if (live) setAnswer({ round, imp });
    }, PREVIEW_MS);
    return () => {
      clearTimeout(timer);
      live = false;
    };
  }, [instance, pick, asking, round]);
  const changed = React.useCallback(() => setRound((r) => r + 1), []);
  if (!asking) return { changed };
  if (answer && answer.round === round && answer.imp.pick === pick) return { imp: answer.imp, changed };
  return { imp: { pick: pick!, state: 'checking' }, changed };
}

/** "Strong · 4.0 / 5". */
function choiceLabel(c: TemplateChoice): string {
  return c.name + ' · ' + scoreText(c.score);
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
  const saved = p.sign_in_template || '';
  const picking = p.method !== 'mtls' && !!signin && signin.takes_template && draft.signinTemplate !== undefined;
  const instance = (signin && signin.instance) || '';
  const { imp, changed } = useImpact(instance, picking ? draft.signinTemplate : undefined, saved);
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
  const def = choices.find((c) => c.id === signin.default);
  const gone = saved && !choices.some((c) => c.id === saved) ? saved : '';
  const shown = pick === '' ? def : choices.find((c) => c.id === pick);

  return (
    <Frame title="Sign-in">
      <select
        id={selId}
        data-signin-pick=""
        data-saved={saved}
        data-instance={instance}
        data-name={signin.name || ''}
        aria-label="Sign-in template"
        value={pick}
        disabled={off}
        onChange={(e) => {
          const v = e.target.value;
          dispatch((d) => setSigninTemplate(d, v));
          changed();
        }}
        className="w-full max-w-[420px] rounded border border-border bg-surface px-2"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        <option value="" data-sentence={def ? def.sentence : ''}>
          {'Default (' + (def ? choiceLabel(def) : signin.default) + ')'}
        </option>
        {choices.map((c) => (
          <option key={c.id} value={c.id} data-sentence={c.sentence}>
            {choiceLabel(c)}
          </option>
        ))}
        {gone && (
          <option value={gone} data-sentence="">
            {gone + ' (not available: disabled or gone)'}
          </option>
        )}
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
          <div data-signin-pick-saved="">
            <SavedNote isv={signin} />
          </div>
        )}
        <div data-signin-pick-impact="" role="status" hidden={!imp}>
          {imp ? <ImpactNote imp={imp} name={signin.name || ''} /> : null}
        </div>
        <a className="underline" href="/settings/?section=signin" target="_blank" rel="noopener">
          Sign-in methods ↗
        </a>
      </div>
    </Frame>
  );
}
