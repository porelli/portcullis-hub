'use client';

/**
 * <CorePagesCard view> (id="core-pages", ruling R10: 7.0's refHref links
 * core_page refusals to #core-pages): Settings → Sign-in's core pages (the
 * old coreHtml, web/signin.js; the mockup's "Core pages").
 *
 * - md and up: the table Page, Sign-in template; below md one field per
 *   page. Each row is data-signin-core-row="<key>", in CORE_PAGES' order.
 * - One <PickSelect> per page (data-signin-action="core",
 *   data-key="<key>", aria-label="<Page> sign-in"): "Default (<name> ·
 *   <score>)" (value "") first, then the usable templates and the page's
 *   own pick. A pick goes through useGuarded() (draft {core_page, core},
 *   "Use <name> for <Page>?" / "Use the default for <Page>?", Apply
 *   anyway), then PUT /api/signin/core/{key} {template}; its refusal at
 *   "core:<key>", under the pick.
 * - core_warnings[key] (a pick a password alone opens) shows under its
 *   pick as an amber note with the words (data-signin-corewarn="<key>",
 *   role="note").
 */
import * as React from 'react';
import { AlertTriangle } from 'lucide-react';
import { api, unwrap, type SignInChange, type SignInView } from '@portcullis/api';
import { useMediaQuery } from '@portcullis/ui';
import { SettingsCard } from '../settings-card';
import { askImpact } from './impact-dialog';
import { SignInErr } from './signin-err';
import { PickSelect, templateChoice } from './pick-select';
import { CORE_PAGES, defaultLabel, templateById, usable } from '../../../lib/hub-settings/signin/model';
import { useGuarded } from '../../../lib/hub-settings/signin/guarded';

export const CORE_SUB =
  "Portcullis's own pages. The Hub and the people page control everything else: keep them on a strong template.";

/** A page's choices: the default first, then the usable templates and its own pick. */
function optionsOf(view: SignInView, pick: string): (readonly [string, string])[] {
  const out: (readonly [string, string])[] = [['', defaultLabel(view)]];
  for (const t of view.templates || []) {
    if (usable(t) || t.id === pick) out.push([t.id, templateChoice(t)]);
  }
  // A pick that's gone still shows: its id.
  if (pick && !out.some(([id]) => id === pick)) out.push([pick, pick]);
  return out;
}

function CorePick({ view, pageKey, page }: { view: SignInView; pageKey: string; page: string }) {
  const guarded = useGuarded(askImpact);
  const pick = (view.core || {})[pageKey] || '';
  const warn = (view.core_warnings || {})[pageKey];
  const errKey = 'core:' + pageKey;
  const onPick = (id: string) => {
    const t = id ? templateById(view, id) : undefined;
    const what = id ? (t ? t.name : id) : 'the default';
    return guarded({
      key: errKey,
      draft: { core_page: pageKey, core: id },
      apply: async () =>
        unwrap<SignInChange>(await api.PUT('/api/signin/core/{key}', { params: { path: { key: pageKey } }, body: { template: id } })),
      dialog: { title: `Use ${what} for ${page}?`, applyLabel: 'Apply anyway' },
    });
  };
  return (
    <>
      <PickSelect
        value={pick}
        options={optionsOf(view, pick)}
        onPick={onPick}
        aria-label={`${page} sign-in`}
        data-signin-action="core"
        data-key={pageKey}
      />
      {warn ? (
        <p data-signin-corewarn={pageKey} role="note" className="mt-1 flex max-w-[420px] items-start gap-1.5 text-sm text-warn-text">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words">{warn}</span>
        </p>
      ) : null}
      <SignInErr errKey={errKey} />
    </>
  );
}

export function CorePagesCard({ view }: { view: SignInView }) {
  const wide = useMediaQuery('(min-width: 768px)');
  return (
    <SettingsCard id="core-pages" title="Core pages" sub={CORE_SUB}>
      {wide ? (
        <table className="w-full text-left text-sm">
          <thead>
            <tr className="text-xs text-text-muted">
              <th scope="col" className="py-1 pr-3 font-medium">
                Page
              </th>
              <th scope="col" className="py-1 font-medium">
                Sign-in template
              </th>
            </tr>
          </thead>
          <tbody>
            {CORE_PAGES.map(([key, page]) => (
              <tr key={key} data-signin-core-row={key} className="border-t border-border align-top">
                <td className="py-2 pr-3">{page}</td>
                <td className="py-1.5">
                  <CorePick view={view} pageKey={key} page={page} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <ul className="list-none space-y-3">
          {CORE_PAGES.map(([key, page]) => (
            <li key={key} data-signin-core-row={key} className="space-y-1">
              <p aria-hidden="true" className="text-sm font-medium">
                {page}
              </p>
              <CorePick view={view} pageKey={key} page={page} />
            </li>
          ))}
        </ul>
      )}
    </SettingsCard>
  );
}
