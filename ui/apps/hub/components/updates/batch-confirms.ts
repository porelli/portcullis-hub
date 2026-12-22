/**
 * The Updates page's two batch confirms (the old window.confirm texts of
 * web/updates.js, made richer as major-confirm.html draws them: the apps
 * listed, the count on the button). Each approve POSTs /api/updates/apply
 * {kind} inside the click (`apply`, e.g. useApplyBatch().mutateAsync); a
 * refusal (409: nothing to update, a batch already runs) rejects, so its
 * message shows in the open dialog. On success the toast "Updating…".
 *
 * Resolves true when the batch started.
 */
import * as React from 'react';
import type { UpdateView } from '@portcullis/api';
import { Badge, Mono, confirm, toast } from '@portcullis/ui';
import { kindVariant } from '../../lib/updates/model';
import { changeText, plural } from '../../lib/updates/format';

export type ApplyBatch = (args: { kind: 'minor' | 'major' }) => Promise<unknown>;

const h = React.createElement;

async function run(
  kind: 'minor' | 'major',
  title: string,
  body: React.ReactNode,
  n: number,
  apply: ApplyBatch
): Promise<boolean> {
  let started = false;
  const ok = await confirm({
    title,
    body,
    confirmLabel: `Update ${plural(n, 'app')}`,
    onApprove: async () => {
      await apply({ kind });
      started = true;
    },
  });
  if (ok && started) toast.success('Updating…');
  return ok && started;
}

/** Update all minors…: every patch and minor update (apps = batchCandidates(l, 'minor')). */
export function confirmMinors(apps: UpdateView[], apply: ApplyBatch): Promise<boolean> {
  const body = h(
    'div',
    { className: 'space-y-3' },
    h('p', null, 'Apply every patch and minor update now, one app at a time? Each app stops while it is backed up and updated.'),
    h(
      'ul',
      { className: 'space-y-1' },
      apps.map((u) =>
        h(
          'li',
          { key: u.instance, className: 'flex flex-wrap items-center gap-2' },
          h('b', null, u.instance),
          ' ',
          u.kind ? h(Badge, { variant: kindVariant(u.kind) }, u.kind) : null
        )
      )
    )
  );
  return run('minor', 'Update all patch and minor updates?', body, apps.length, apply);
}

/**
 * Update all (majors too)…: every update (apps = batchCandidates(l,
 * 'major')); majors are the major ones among them, named with their changes.
 */
export function confirmMajorsToo(apps: UpdateView[], majors: UpdateView[], apply: ApplyBatch): Promise<boolean> {
  const others = apps.length - majors.length;
  const tail =
    'Each app stops while it is backed up and updated, and is rolled back on failure.' +
    (others > 0 ? ` ${others} patch or minor ${others === 1 ? 'update runs' : 'updates run'} too.` : '');
  const body = h(
    'div',
    { className: 'space-y-3' },
    h('p', null, 'Apply every update now, majors included, one app at a time? Major updates may change how these apps behave:'),
    h(
      'ul',
      { className: 'space-y-1' },
      majors.map((u) =>
        h(
          'li',
          { key: u.instance },
          h('b', null, u.instance),
          ' ',
          h(Mono, { className: 'break-words text-xs' }, (u.changes || []).map(changeText).join(', '))
        )
      )
    ),
    h('p', { className: 'text-xs text-text-muted' }, tail)
  );
  return run('major', 'Update every app, majors included?', body, apps.length, apply);
}
