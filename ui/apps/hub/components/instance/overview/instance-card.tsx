'use client';

/**
 * <InstanceCard inst>: the Overview's Instance card (instance-overview.html;
 * the old renderOverview's "Instance" section): the label editor (PUT
 * /api/instances/{id}/label, display only) and the facts: App, Instance
 * id, Compose project, Runs on (servers.js runsOn), the users and admins
 * groups (links to their pages on people.<domain>, their member counts,
 * "who is in it" → the Groups tab), the Keycloak clients and the setup
 * choices.
 */
import * as React from 'react';
import Link from 'next/link';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Check, Lock } from 'lucide-react';
import { api, unwrap, type DirectoryView, type InstanceView } from '@portcullis/api';
import { Badge, Button, Input, Mono, useCanWrite, useSession } from '@portcullis/ui';
import { appName, instName } from '../../../lib/apps/model';
import { peopleGroupHref } from '../../../lib/apps/people';
import { useCatalog, useDirectory } from '../../../lib/apps/queries';
import { useServers } from '../../../lib/instance/queries';
import { serverName, serverShown } from '../../../lib/instance/servers';
import { instanceHref } from '../../../lib/updates/format';
import { useLeaveGuard } from '../leave-guard';
import { OverviewCard } from './card';
import { useDraft } from './drafts';

const LINK = 'text-accent underline-offset-2 hover:underline';

interface LabelDraft {
  /** What the admin typed; undefined = none: the field follows the list (polls). */
  label?: string;
  result: { ok: boolean; text: string } | null;
  /** The label the last save stored (until the list has it). */
  saved?: string;
}

/** The label editor: the input, Save label and its result (a refusal is an alert under the field). */
function LabelField({ inst, app, name }: { inst: InstanceView; app: string; name: string }) {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  // The draft lives in OverviewTab (ruling R12): a layout switch keeps it.
  const [draft, setDraft] = useDraft<LabelDraft>('label:' + inst.id, () => ({ result: null }));
  const { result } = draft;
  // Nothing typed: the stored label (what the last save stored until the list has it).
  const label = draft.label ?? draft.saved ?? (inst.label || '');
  // Unsaved: it differs from the stored label and from what the last save stored (ruling R18).
  const dirty = draft.label !== undefined && label.trim() !== (inst.label || '') && label !== draft.saved;
  // The list has the saved label: from now on the field follows the polls.
  React.useEffect(() => {
    if (draft.saved !== undefined && (inst.label || '') === draft.saved) setDraft((d) => ({ ...d, saved: undefined }));
  }, [inst.label, draft.saved, setDraft]);
  useLeaveGuard('label:' + inst.id, dirty, name);
  const setResult = (r: LabelDraft['result']) => setDraft((d) => ({ ...d, result: r }));
  const hintId = React.useId();
  const resultId = React.useId();

  const save = useMutation({
    mutationFn: async (value: string) =>
      unwrap<InstanceView>(
        await api.PUT('/api/instances/{id}/label', { params: { path: { id: inst.id } }, body: { label: value } })
      ),
    // The draft is dropped: the field shows the saved (trimmed) label, then follows the list.
    onSuccess: (v, value) =>
      setDraft({
        saved: (v && v.label) || value,
        result: { ok: true, text: 'Saved: people now see “' + ((v && v.name) || value) + '”.' },
      }),
    onError: (err) => setResult({ ok: false, text: (err as Error).message || 'The label could not be saved.' }),
    // The header and the lists read the new name from the list.
    onSettled: () => qc.invalidateQueries({ queryKey: ['instances'] }),
  });

  // Enter in the field submits too; never while writes are blocked.
  const submit = (e: React.FormEvent) => {
    e.preventDefault();
    if (save.isPending || !canWrite) return;
    const value = label.trim();
    if (!value) {
      setResult({ ok: false, text: 'give the instance a label' });
      return;
    }
    setResult(null);
    save.mutate(value);
  };

  return (
    <form noValidate onSubmit={submit} data-pg-label-field="">
      <label htmlFor="pg-label" className="mb-1 block text-sm font-medium">
        Label
      </label>
      <div className="flex gap-2">
        <Input
          id="pg-label"
          data-pg-label=""
          value={label}
          maxLength={64}
          spellCheck={false}
          className="min-w-0 flex-1"
          aria-describedby={result && !result.ok ? `${resultId} ${hintId}` : hintId}
          onChange={(e) => {
            const v = e.target.value;
            setDraft((d) => ({ ...d, label: v, result: d.result && !d.result.ok ? null : d.result }));
          }}
        />
        <Button write type="submit" variant="outline" size="sm" data-pg-label-save="" disabled={save.isPending}>
          Save label
        </Button>
      </div>
      <p id={hintId} className="mt-1 text-xs text-text-muted">
        {'Shown everywhere as “' + app + ' · <label>”: the portal, My apps, the AI consent. Change it any time; nothing depends on it.'}
      </p>
      {result &&
        (result.ok ? (
          <p data-pg-label-result="" role="status" className="mt-2 flex items-center gap-1.5 text-sm text-text">
            <Check className="h-4 w-4 shrink-0 text-success" aria-hidden="true" />
            {result.text}
          </p>
        ) : (
          <p id={resultId} data-pg-label-result="" role="alert" className="mt-2 text-sm text-danger-text">
            {result.text}
          </p>
        ))}
    </form>
  );
}

/** A group's link to its page, its member count (when the directory has it) and the existing-group badge. */
function GroupFact({ group, inst, directory }: { group: string; inst: InstanceView; directory: DirectoryView | null | undefined }) {
  const { people_url: peopleURL } = useSession();
  const g = directory && directory.available !== false ? (directory.groups || []).find((x) => x.name === group) : undefined;
  return (
    <>
      <a className={LINK} href={peopleGroupHref(peopleURL, group)}>
        <Mono className="text-xs">{group}</Mono>
      </a>
      {g && <span className="text-text-muted">{' (' + (g.members || []).length + ')'}</span>}
      {inst.groups_mode === 'existing' && (
        <>
          {' '}
          <Badge variant="info">existing group</Badge>
        </>
      )}
    </>
  );
}

/** servers.js runsOn: shown only with other servers, or when the instance is placed or moved. */
function RunsOn({ inst }: { inst: InstanceView }) {
  const { data: servers } = useServers();
  if (!serverShown(inst, servers)) return null;
  const s = inst.server && inst.server !== 'primary' ? inst.server : '';
  const state =
    inst.state === 'unreachable' || inst.state === 'orphaned'
      ? { word: inst.state, variant: 'warn' as const }
      : inst.state === 'moving'
        ? { word: 'moving', variant: 'info' as const }
        : null;
  return (
    <div>
      <dt className="text-text-muted">Runs on</dt>
      <dd data-runs-on="">
        {s ? (
          <>
            {serverName(s, servers)} <Mono className="text-xs">{s}</Mono>
          </>
        ) : (
          <>
            primary <span className="text-xs text-text-muted">(this server)</span>
          </>
        )}
        {state && (
          <>
            {' '}
            <Badge variant={state.variant}>{state.word}</Badge>
          </>
        )}
      </dd>
    </div>
  );
}

export function InstanceCard({ inst }: { inst: InstanceView }) {
  const { data: catalog } = useCatalog();
  const { data: directory } = useDirectory();
  const app = appName(inst.template, catalog);
  const t = catalog?.[inst.template];
  const setupOpts = ((t && t.manifest.settings && t.manifest.settings.options) || []).some((o) => o.setup);
  const clients = inst.keycloak_clients || [];

  return (
    <OverviewCard title="Instance" data-overview-card="instance">
      <LabelField inst={inst} app={app} name={instName(inst, catalog)} />
      <hr className="my-4 border-border" />
      <dl className="grid gap-x-4 gap-y-2 text-sm [&>div]:grid [&>div]:gap-x-4 sm:[&>div]:grid-cols-[10rem_minmax(0,1fr)]">
        <div>
          <dt className="text-text-muted">App</dt>
          <dd>
            {app} <Mono className="text-xs">{inst.template}</Mono>
          </dd>
        </div>
        <div>
          <dt className="text-text-muted">Instance id</dt>
          <dd>
            <Mono className="text-xs">{inst.id}</Mono>
          </dd>
        </div>
        <div>
          <dt className="text-text-muted">Compose project</dt>
          <dd data-compose-project="">
            <Mono className="text-xs">{inst.project || ''}</Mono>
          </dd>
        </div>
        <RunsOn inst={inst} />
        {inst.access_group && (
          <div>
            <dt className="text-text-muted">Users group</dt>
            <dd>
              <GroupFact group={inst.access_group} inst={inst} directory={directory} />
              {' · '}
              <Link href={instanceHref(inst.id, 'groups')} data-page-tab-go="groups" className={LINK}>
                who is in it
              </Link>
            </dd>
          </div>
        )}
        {inst.admin_group && (
          <div>
            <dt className="text-text-muted">Admins group</dt>
            <dd>
              <GroupFact group={inst.admin_group} inst={inst} directory={directory} />
            </dd>
          </div>
        )}
        {clients.length > 0 && (
          <div>
            <dt className="text-text-muted">Keycloak clients</dt>
            <dd>
              {clients.map((c, n) => (
                <React.Fragment key={c}>
                  {n > 0 && ', '}
                  <Mono className="text-xs">{c}</Mono>
                </React.Fragment>
              ))}
            </dd>
          </div>
        )}
        {setupOpts && (
          <div>
            <dt className="text-text-muted">Setup choices</dt>
            <dd>
              {inst.setup && inst.setup.locked ? (
                <span className="inline-flex items-center gap-1.5">
                  <Lock className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                  fixed since the first start (the locked ones say why under Settings)
                </span>
              ) : (
                'not started yet: every choice can still change under Settings'
              )}
            </dd>
          </div>
        )}
      </dl>
    </OverviewCard>
  );
}
