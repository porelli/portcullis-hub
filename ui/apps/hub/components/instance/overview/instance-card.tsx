'use client';

/**
 * <InstanceCard inst>: the label editor and instance facts (app, id, project,
 * server, groups, clients, setup choices).
 */
import * as React from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import type { InstanceView } from '@portcullis/api';
import { api, unwrap } from '@portcullis/api';
import { Button, Mono } from '@portcullis/ui';
import { appName } from '../../../lib/apps/model';
import { groupLink } from '../../../lib/apps/people';
import { useTabNav } from '../../../lib/instance/tab-nav';
import { useCatalog } from '../../../lib/apps/queries';
import { Lock } from 'lucide-react';
import { Card } from './card';

export function InstanceCard({ inst }: { inst: InstanceView }) {
  const [label, setLabel] = React.useState(inst.label || '');
  const [result, setResult] = React.useState<{ ok: boolean; text: string } | null>(null);
  const client = useQueryClient();
  const goToTab = useTabNav(inst.id);
  const { data: catalog } = useCatalog();

  const mutation = useMutation({
    mutationFn: async (newLabel: string) => {
      const res = await api.PUT('/api/instances/{id}/label', {
        params: { path: { id: inst.id } },
        body: { label: newLabel },
        headers: { 'Content-Type': 'application/json' },
      });
      return unwrap<InstanceView>(res);
    },
    onSuccess: (data) => {
      const appN = appName(inst.template, catalog);
      const displayName = data.label ? `${appN} · ${data.label}` : appN;
      setResult({ ok: true, text: `Saved: people now see "${displayName}".` });
      client.invalidateQueries({ queryKey: ['instances'] });
    },
    onError: (error: Error) => {
      setResult({ ok: false, text: error.message || 'Failed to save label' });
    },
  });

  const handleSave = () => {
    setResult(null);
    mutation.mutate(label);
  };

  const template = catalog?.[inst.template];
  const setupOpts = (template?.manifest?.settings?.options || []).some((o) => o.setup);
  const locked = inst.setup?.locked ?? false;

  return (
    <Card data-overview-card="instance">
      <h2 className="mb-4 text-lg font-semibold">Instance</h2>

      <div className="mb-4">
        <label htmlFor="pg-label" className="mb-1 block text-sm font-medium">
          Label
        </label>
        <div className="flex gap-2">
          <input
            type="text"
            id="pg-label"
            data-pg-label
            value={label}
            onChange={(e) => {
              setLabel(e.target.value);
              setResult(null);
            }}
            maxLength={64}
            className="min-w-0 flex-1 rounded-md border border-stroke bg-bg px-3 py-2 text-sm text-text"
          />
          <Button
            variant="outline"
            size="sm"
            onClick={handleSave}
            disabled={mutation.isPending}
            data-pg-label-save
          >
            Save label
          </Button>
        </div>
        <p className="mt-1 text-xs text-text-muted">
          Shown everywhere as "{appName(inst.template, catalog)} · &lt;label&gt;": the portal, My apps, the AI consent. Change
          it any time; nothing depends on it.
        </p>
        {result && (
          <div
            data-pg-label-result
            role={result.ok ? undefined : 'alert'}
            className={`mt-2 text-sm ${result.ok ? 'text-success-text' : 'text-danger-text'}`}
          >
            {result.ok && '✓ '}
            {result.text}
          </div>
        )}
      </div>

      <hr className="my-4 border-stroke" />

      <dl className="space-y-2 text-sm">
        <div>
          <dt className="font-medium text-text-muted">App</dt>
          <dd>
            {appName(inst.template, catalog)} <Mono className="text-xs">{inst.template}</Mono>
          </dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Instance id</dt>
          <dd>
            <Mono>{inst.id}</Mono>
          </dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Compose project</dt>
          <dd data-compose-project>
            <Mono>{inst.project || ''}</Mono>
          </dd>
        </div>
        <div>
          <dt className="font-medium text-text-muted">Runs on</dt>
          <dd data-runs-on>
            primary <span className="text-xs text-text-muted">(this server)</span>
          </dd>
        </div>
        {inst.access_group && (
          <div>
            <dt className="font-medium text-text-muted">Users group</dt>
            <dd>
              <span dangerouslySetInnerHTML={{ __html: groupLink(inst.access_group, true) }} />{' '}
              <span className="text-text-muted">(count)</span> ·{' '}
              <button
                type="button"
                onClick={() => goToTab('groups')}
                data-page-tab-go="groups"
                className="text-sm text-accent hover:underline"
              >
                who is in it
              </button>
            </dd>
          </div>
        )}
        {inst.admin_group && (
          <div>
            <dt className="font-medium text-text-muted">Admins group</dt>
            <dd>
              <span dangerouslySetInnerHTML={{ __html: groupLink(inst.admin_group, true) }} />{' '}
              <span className="text-text-muted">(count)</span>
            </dd>
          </div>
        )}
        {(inst.keycloak_clients || []).length > 0 && (
          <div>
            <dt className="font-medium text-text-muted">Keycloak clients</dt>
            <dd>
              {inst.keycloak_clients?.map((c, i) => (
                <React.Fragment key={c}>
                  {i > 0 && ', '}
                  <Mono className="text-xs">{c}</Mono>
                </React.Fragment>
              ))}
            </dd>
          </div>
        )}
        {setupOpts && (
          <div>
            <dt className="font-medium text-text-muted">Setup choices</dt>
            <dd className="flex items-center gap-1">
              {locked && <Lock className="h-4 w-4" />}
              {locked
                ? 'fixed since the first start (the locked ones say why under Settings)'
                : 'not started yet: every choice can still change under Settings'}
            </dd>
          </div>
        )}
      </dl>
    </Card>
  );
}
