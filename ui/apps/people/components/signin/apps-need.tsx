'use client';

/**
 * <AppsNeed>: "Apps and what they need" (the old appsHtml; msi.py
 * apps_need): each app, its sign-in template and whether the person's
 * methods meet it, in words (never a mark alone).
 */
import * as React from 'react';
import { Check, CircleHelp, X } from 'lucide-react';
import type { SignInAppNeed } from '@portcullis/api';

export interface AppsNeedProps {
  apps: readonly SignInAppNeed[];
  /** Person mode: the person's name ("bob can sign in"). */
  user?: string;
}

export function needWords(ok: boolean | null | undefined, user?: string): string {
  if (ok === true) return user ? `${user} can sign in` : 'you can sign in';
  if (ok === false) return user ? `none of ${user}’s methods meets it` : 'none of your methods meets it';
  return 'not known yet';
}

export function AppsNeed({ apps, user }: AppsNeedProps) {
  return (
    <div className="msi-apps space-y-2">
      <h3 id="msi-apps-h" className="text-sm font-semibold">
        Apps and what they need
      </h3>
      {!apps.length ? (
        <p className="text-sm text-text-muted">No apps yet.</p>
      ) : (
        <ul aria-labelledby="msi-apps-h" className="divide-y divide-border text-sm">
          {apps.map((a) => {
            const Icon = a.ok === true ? Check : a.ok === false ? X : CircleHelp;
            return (
              <li key={a.kind + ':' + a.id} className="flex min-w-0 flex-wrap items-center gap-x-2 py-1.5">
                <span className="font-medium">{a.name || a.id}</span>
                <span className="text-text-muted">{a.template_name || a.template}</span>
                <span
                  className={
                    'ml-auto inline-flex items-center gap-1 ' +
                    (a.ok === true ? 'text-success-text' : a.ok === false ? 'text-warn-text' : 'text-text-muted')
                  }
                >
                  <Icon className="size-3.5" aria-hidden="true" />
                  {needWords(a.ok, user)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
