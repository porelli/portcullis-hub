/**
 * <WhoItAffects preview unused>: the template editor's "Who it affects"
 * (the old affectsHtml, web/signin.js), from the latest preview:
 *
 *   - no answer yet: "…";
 *   - people_unknown: "Not known: <why>" (amber);
 *   - nobody blocked: "Nobody yet: no app or page uses it." (unused) or
 *     "Everyone who uses it can meet it.";
 *   - else per app (data-signin-affect) "<n> people can't sign in to
 *     <name> with it" (amber) and its people, "**bob** (password only) ·
 *     …", never clipped.
 *
 * Every name and reason is a text node.
 */
import * as React from 'react';
import type { TemplatePreview } from '@portcullis/api';
import { plural } from '../../../lib/hub-settings/signin/model';

function WarnTag({ children }: { children: React.ReactNode }) {
  return (
    <span data-tone="warn" className="inline-block rounded-md border border-warn/60 bg-warn/10 px-1.5 py-0.5 text-sm text-warn-text">
      {children}
    </span>
  );
}

export function WhoItAffects({ preview, unused }: { preview?: TemplatePreview; unused: boolean }) {
  if (!preview) return <span className="text-sm text-text-muted">…</span>;
  if (preview.people_unknown) return <WarnTag>Not known: {preview.people_unknown}</WarnTag>;
  const list = (preview.affected || []).filter((a) => (a.blocked || []).length > 0);
  if (!list.length) {
    return (
      <span className="text-sm text-text-muted">
        {unused ? 'Nobody yet: no app or page uses it.' : 'Everyone who uses it can meet it.'}
      </span>
    );
  }
  return (
    <div className="space-y-2">
      {list.map((a, i) => (
        <div key={`${i}:${a.kind}:${a.instance}`} data-signin-affect="" className="min-w-0 space-y-1 break-words">
          <WarnTag>{plural(a.blocked.length, 'person', 'people') + " can't sign in to " + a.name + ' with it'}</WarnTag>
          <div className="text-sm text-text-muted">
            {a.blocked.map((b, j) => (
              <React.Fragment key={j}>
                {j > 0 ? ' · ' : null}
                <b className="text-text">{b.user}</b> ({b.why})
              </React.Fragment>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}
