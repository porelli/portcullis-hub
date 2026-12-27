'use client';

/**
 * My apps' read-only note while impersonating (the mockup's imp_note):
 * which writes are off here, and that the confirm page's Approve and
 * Decline are too. "confirm page" links /confirm/ only while a
 * confirmation is waiting (a confirm line of GET /api/me/ai with a valid
 * id); otherwise it is text. The names are text.
 */
import * as React from 'react';
import { Lock } from 'lucide-react';
import { useSession } from '@portcullis/ui';
import { decisionOf } from '../../lib/my-apps/ai';
import { useMyAI } from '../../lib/my-apps/queries';

export function ImpersonationNote({ ai }: { ai: boolean }) {
  const imp = useSession().impersonation;
  const mine = useMyAI(!!imp && ai);
  if (!imp) return null;
  const waiting = (mine.data?.activity || []).some((l) => !!decisionOf(l).confirmation);
  const page = waiting ? (
    <a href="/confirm/" className="underline">
      confirm page
    </a>
  ) : (
    'confirm page'
  );
  return (
    <div
      role="note"
      className="flex items-start gap-2 rounded border border-border bg-surface-2 p-3 text-sm"
      data-ma-imp=""
    >
      <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 break-words">
        Read-only while you are signed in as someone else: Disconnect, Save, Clear and the file-share passwords are off,
        and on the {page} Approve and Decline are disabled ({imp.admin || 'an administrator'} can’t approve AI actions as {imp.target}).
      </span>
    </div>
  );
}
