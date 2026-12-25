'use client';

/**
 * <TemplatesCard view onEdit onNew> (id="templates"): Settings → Sign-in's
 * templates, the default and "Adding a stronger method" (the old
 * templatesHtml, web/signin.js; the mockup's "Templates").
 *
 * - The title with New template… (data-signin-action="new" → onNew()).
 * - md and up: the table Template (name, the built-in and default
 *   badges), Rule (the sentence, the problem in amber), Score, Used by,
 *   On, and Edit… (data-signin-action="edit", data-id → onEdit(id)); one
 *   row data-signin-template-row="<id>". Below md each template is a card
 *   (name and badges, the switch; the sentence, "<score> · used by <x>",
 *   the problem; Edit…), the first SHOWN_PHONE, then "Show <n> more
 *   templates".
 * - On: an <ApplySwitch> (data-signin-action="template-enabled", data-id)
 *   → PUT /api/signin/templates/{id}/enabled {on}, at once (never asks).
 *   An enabled template in use is locked: "In use: can't be disabled."
 *   (<LockedReason>, data-locked="in_use") and, under it, inUseWhy(t),
 *   both describing the switch (no title, no "why?"). A refusal shows
 *   under the switch (<SignInErr errKey="template:<id>">: an in_use one
 *   with what uses it) and the view is read again.
 * - Default for everything (data-signin-action="default"): the usable
 *   templates plus the current default, through useGuarded() ("Make
 *   <name> the default?" / Apply anyway); its refusal at "default".
 * - Adding a stronger method: an <ApplySwitch>
 *   (data-signin-action="add-stronger") → PUT /api/signin/add-stronger
 *   {on}, at once (a 204: the view is read again); its refusal at
 *   "add-stronger".
 */
import * as React from 'react';
import { AlertTriangle, Plus } from 'lucide-react';
import { api, unwrap, type SignInChange, type SignInTemplateView, type SignInView } from '@portcullis/api';
import { Badge, Button, useMediaQuery } from '@portcullis/ui';
import { ApplySwitch, type ApplyResult } from '../apply-switch';
import { SettingsCard } from '../settings-card';
import { Score } from './score';
import { askImpact } from './impact-dialog';
import { SignInErr } from './signin-err';
import { PickSelect, templateChoice } from './pick-select';
import { inUseWhy, templateById, usable, usedByText } from '../../../lib/hub-settings/signin/model';
import { useGuarded, useSignInApply } from '../../../lib/hub-settings/signin/guarded';

export const TEMPLATES_SUB =
  "Named rules over the methods, each with a score out of 5. Only enabled ones appear in the drop-downs; one in use can't be disabled. Each app picks one in its Settings tab.";

export const DEFAULT_HINT = "Apps and pages that don't pick one.";

export const STRONGER_LABEL = 'Let people add a stronger method than the one they signed in with';

export const STRONGER_HINT =
  "Off: someone signed in with a password can only add methods as strong as that; anything stronger needs an administrator's setup link.";

/** Below md, this many templates show before "Show <n> more templates". */
export const SHOWN_PHONE = 4;

export interface TemplatesCardProps {
  view: SignInView;
  /** Edit… on template id (the editor sheet). */
  onEdit: (id: string) => void;
  /** New template… (the editor sheet, for a new one). */
  onNew: () => void;
}

const errKey = (t: SignInTemplateView) => 'template:' + t.id;
const inUse = (t: SignInTemplateView) => t.enabled && (t.used_by || []).length > 0;

function Badges({ t, isDefault }: { t: SignInTemplateView; isDefault: boolean }) {
  return (
    <>
      {t.built_in ? (
        <Badge variant="outline" className="font-normal">
          built-in
        </Badge>
      ) : null}
      {isDefault ? <Badge>default</Badge> : null}
    </>
  );
}

function Problem({ text }: { text: string }) {
  return (
    <span data-signin-problem="" className="mt-0.5 flex items-start gap-1 text-sm text-warn-text">
      <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
      <span className="min-w-0 [overflow-wrap:anywhere]">{text}</span>
    </span>
  );
}

function TemplateSwitch({ t }: { t: SignInTemplateView }) {
  const apply = useSignInApply();
  const whyId = React.useId();
  const locked = inUse(t);
  const onApply = async (next: boolean): Promise<ApplyResult> => {
    const r = await apply(errKey(t), async () =>
      unwrap<SignInChange>(
        await api.PUT('/api/signin/templates/{id}/enabled', { params: { path: { id: t.id } }, body: { on: next } })
      )
    );
    return r === 'applied' ? `${t.name} is ${next ? 'enabled' : 'disabled'}.` : false;
  };
  return (
    <div className="min-w-0">
      <ApplySwitch
        checked={t.enabled}
        label={t.name}
        onApply={onApply}
        locked={locked ? "can't be disabled" : undefined}
        lockedLead="In use"
        lockedCode={locked ? 'in_use' : undefined}
        describedBy={locked ? whyId : undefined}
        data-signin-action="template-enabled"
        data-id={t.id}
      />
      {locked ? (
        <p id={whyId} className="mt-0.5 max-w-xs [overflow-wrap:anywhere] text-xs text-text-muted">
          {inUseWhy(t)}
        </p>
      ) : null}
      <SignInErr errKey={errKey(t)} />
    </div>
  );
}

function EditButton({ t, onEdit }: { t: SignInTemplateView; onEdit: (id: string) => void }) {
  return (
    <Button type="button" variant="outline" size="sm" data-signin-action="edit" data-id={t.id} onClick={() => onEdit(t.id)}>
      Edit…<span className="sr-only"> {t.name}</span>
    </Button>
  );
}

function TableRow({ t, view, onEdit }: { t: SignInTemplateView; view: SignInView; onEdit: (id: string) => void }) {
  return (
    <tr data-signin-template-row={t.id} className="border-t border-border align-top">
      <td className="py-2 pr-3">
        <div className="flex flex-wrap items-center gap-1.5">
          <b className="[overflow-wrap:anywhere]">{t.name}</b>
          <Badges t={t} isDefault={t.id === view.default} />
        </div>
      </td>
      <td className="py-2 pr-3 text-sm">
        <span className="[overflow-wrap:anywhere]">{t.sentence}</span>
        {t.problem ? <Problem text={t.problem} /> : null}
      </td>
      <td className="py-2 pr-3">
        <Score tenths={t.score ? t.score.tenths : 0} />
      </td>
      <td className="py-2 pr-3 text-sm [overflow-wrap:anywhere]">{usedByText(t)}</td>
      <td className="py-1 pr-3">
        <TemplateSwitch t={t} />
      </td>
      <td className="py-1 text-right">
        <EditButton t={t} onEdit={onEdit} />
      </td>
    </tr>
  );
}

function CardRow({ t, view, onEdit }: { t: SignInTemplateView; view: SignInView; onEdit: (id: string) => void }) {
  return (
    <li data-signin-template-row={t.id} className="space-y-1 border-t border-border py-2 first:border-t-0">
      <div className="flex items-start justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-1.5">
          <span className="[overflow-wrap:anywhere] font-medium">{t.name}</span>
          <Badges t={t} isDefault={t.id === view.default} />
        </div>
        <TemplateSwitch t={t} />
      </div>
      <p className="[overflow-wrap:anywhere] text-sm">{t.sentence}</p>
      <p className="[overflow-wrap:anywhere] text-sm text-text-muted">
        <Score tenths={t.score ? t.score.tenths : 0} /> · used by {usedByText(t)}
      </p>
      {t.problem ? <Problem text={t.problem} /> : null}
      <div>
        <EditButton t={t} onEdit={onEdit} />
      </div>
    </li>
  );
}

function DefaultPick({ view }: { view: SignInView }) {
  const guarded = useGuarded(askImpact);
  const hintId = React.useId();
  const selId = React.useId();
  const options = (view.templates || [])
    .filter((t) => usable(t) || t.id === view.default)
    .map((t) => [t.id, templateChoice(t)] as const);
  // A default that's gone still shows: its id.
  if (!options.some(([id]) => id === view.default)) options.unshift([view.default, view.default] as const);
  const onPick = (id: string) => {
    const t = templateById(view, id);
    return guarded({
      key: 'default',
      draft: { default: id },
      apply: async () => unwrap<SignInChange>(await api.PUT('/api/signin/default', { body: { template: id } })),
      dialog: { title: `Make ${t ? t.name : id} the default?`, applyLabel: 'Apply anyway' },
    });
  };
  return (
    <div className="grid gap-1 border-t border-border py-3 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-4">
      <div>
        <label htmlFor={selId} className="text-sm font-medium">
          Default for everything
        </label>
        <p id={hintId} className="text-xs text-text-muted">
          {DEFAULT_HINT}
        </p>
      </div>
      <div className="min-w-0">
        <PickSelect
          id={selId}
          value={view.default}
          options={options}
          onPick={onPick}
          aria-describedby={hintId}
          data-signin-action="default"
        />
        <SignInErr errKey="default" />
      </div>
    </div>
  );
}

function AddStronger({ view }: { view: SignInView }) {
  const apply = useSignInApply();
  const hintId = React.useId();
  const switchId = React.useId();
  const onApply = async (next: boolean): Promise<ApplyResult> => {
    const r = await apply('add-stronger', async () => {
      await unwrap<void>(await api.PUT('/api/signin/add-stronger', { body: { on: next } }));
      return null;
    });
    return r === 'applied' ? `Adding a stronger method is switched ${next ? 'on' : 'off'}.` : false;
  };
  return (
    <div className="grid gap-1 border-t border-border py-3 md:grid-cols-[minmax(0,16rem)_minmax(0,1fr)] md:gap-4">
      <div>
        <p className="text-sm font-medium">Adding a stronger method</p>
        <p id={hintId} className="text-xs text-text-muted">
          {STRONGER_HINT}
        </p>
      </div>
      <div className="min-w-0">
        <div className="flex items-start gap-2">
          <ApplySwitch
            id={switchId}
            checked={view.add_stronger}
            label={STRONGER_LABEL}
            onApply={onApply}
            describedBy={hintId}
            data-signin-action="add-stronger"
          />
          {/* The visible words name the switch: clicking them switches it. */}
          <label htmlFor={switchId} className="cursor-pointer pt-1.5 text-sm">
            {STRONGER_LABEL}
          </label>
        </div>
        <SignInErr errKey="add-stronger" />
      </div>
    </div>
  );
}

export function TemplatesCard({ view, onEdit, onNew }: TemplatesCardProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [all, setAll] = React.useState(false);
  const templates = view.templates || [];
  const shown = wide || all ? templates : templates.slice(0, SHOWN_PHONE);
  const more = templates.length - shown.length;
  return (
    <SettingsCard
      id="templates"
      title="Templates"
      sub={TEMPLATES_SUB}
      actions={
        <Button type="button" variant="outline" size="sm" write data-signin-action="new" onClick={onNew}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New template…
        </Button>
      }
    >
      {wide ? (
        <table className="w-full text-left text-sm [overflow-wrap:anywhere]">
          <thead>
            <tr className="text-xs text-text-muted">
              <th scope="col" className="py-1 pr-3 font-medium">
                Template
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Rule
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Score
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                Used by
              </th>
              <th scope="col" className="py-1 pr-3 font-medium">
                On
              </th>
              <th scope="col" className="py-1 font-medium">
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {shown.map((t) => (
              <TableRow key={t.id} t={t} view={view} onEdit={onEdit} />
            ))}
          </tbody>
        </table>
      ) : (
        <>
          <ul className="list-none [overflow-wrap:anywhere]">
            {shown.map((t) => (
              <CardRow key={t.id} t={t} view={view} onEdit={onEdit} />
            ))}
          </ul>
          {more > 0 ? (
            <Button type="button" variant="ghost" size="sm" className="mt-2 px-1 text-accent underline-offset-2 hover:underline" onClick={() => setAll(true)}>
              Show {more} more {more === 1 ? 'template' : 'templates'}
            </Button>
          ) : null}
        </>
      )}
      <div className="mt-3">
        <DefaultPick view={view} />
        <AddStronger view={view} />
      </div>
    </SettingsCard>
  );
}
