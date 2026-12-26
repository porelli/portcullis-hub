'use client';

/**
 * <GrantSheet>: New / Edit grant (was myssh.js grantForm, an inline form),
 * a sheet (full screen below md). Preview posts the body and shows who
 * could reach what in data-ssh-preview; a preview for an older form (the
 * fields changed while it was in flight) is dropped. Save (off while the
 * lifetime is wrong) sends POST or PUT; a refusal stays in the sheet;
 * success closes it with "Grant saved.". sudo is always none.
 */
import * as React from 'react';
import { CircleX, Eye } from 'lucide-react';
import {
  Button,
  Input,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  PickInput,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetFooter,
  SheetHeader,
  SheetTitle,
  cn,
  toast,
  useMediaQuery,
} from '@portcullis/ui';
import {
  formOf,
  ttlProblem,
  usePreviewGrant,
  useSaveGrant,
  type AccessRow,
  type DelegableHostGroup,
  type DelegatedGrant,
  type GrantForm,
} from '../../lib/ssh-delegated';
import { AccessTable } from './access-table';

export interface GrantSheetProps {
  /** null: a new grant. */
  grant: DelegatedGrant | null;
  hgs: DelegableHostGroup[];
  onClose: () => void;
}

function Problem({ id, text }: { id?: string; text: string }) {
  return (
    <p id={id} role="alert" className="flex items-start gap-1.5 text-sm text-danger-text">
      <CircleX className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
      <span>{text}</span>
    </p>
  );
}

export function GrantSheet({ grant, hgs, onClose }: GrantSheetProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const [form, setForm] = React.useState<GrantForm>(() => formOf(grant, hgs));
  const [preview, setPreview] = React.useState<AccessRow[] | null>(null);
  const [err, setErr] = React.useState('');
  const version = React.useRef(0);
  const previewM = usePreviewGrant();
  const save = useSaveGrant(grant?.id);
  const ttlErr = ttlProblem(form.ttl);

  const set = (patch: Partial<GrantForm>) => {
    version.current++;
    setForm((f) => ({ ...f, ...patch }));
    setPreview(null);
  };

  const onPreview = () => {
    setErr('');
    const v = version.current;
    previewM.mutate(form, {
      onSuccess: (a) => {
        if (version.current === v) setPreview(a?.rows ?? []);
      },
      onError: (e) => {
        if (version.current === v) setErr(e.message);
      },
    });
  };

  const onSave = (e: React.FormEvent) => {
    e.preventDefault();
    if (ttlErr) return;
    setErr('');
    save.mutate(form, {
      onSuccess: () => {
        toast.success('Grant saved.');
        onClose();
      },
      onError: (e2) => setErr(e2.message),
    });
  };

  const sub = (form.group.trim() || 'a group') + ' → ' + (form.host_group || 'a host group');
  const tall = { minHeight: 'var(--pc-touch)' };

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) onClose();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        closeProps={PD_DIALOG_CLOSE}
        aria-labelledby={PD_DIALOG_TITLE_ID}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[640px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle id={PD_DIALOG_TITLE_ID}>{grant ? 'Edit grant' : 'New grant'}</SheetTitle>
          <SheetDescription>{sub}</SheetDescription>
        </SheetHeader>
        <form id="ssh-grant-form" noValidate onSubmit={onSave} className="flex flex-col gap-3">
          <div>
            <PickInput
              kind="group"
              id="ssh-grant-group"
              label="Group"
              value={form.group}
              onChange={(v) => set({ group: v })}
            />
            <p className="mt-1 text-sm text-text-muted">a group you manage</p>
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ssh-grant-hg" className="text-sm font-medium">
              Host group
            </label>
            <select
              id="ssh-grant-hg"
              value={form.host_group}
              onChange={(e) => set({ host_group: e.target.value })}
              className="rounded border border-border bg-surface px-2 text-sm"
              style={tall}
            >
              {hgs.map((h) => (
                <option key={h.id} value={h.id}>
                  {h.id + (h.label ? ' — ' + h.label : '')}
                </option>
              ))}
            </select>
          </div>
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={form.own}
              onChange={(e) => set({ own: e.target.checked })}
              style={{ minWidth: 'var(--pc-touch)', minHeight: 'var(--pc-touch)' }}
            />
            Each member&apos;s own account
          </label>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ssh-grant-shared" className="text-sm font-medium">
              Shared accounts (comma separated)
            </label>
            <Input
              id="ssh-grant-shared"
              autoComplete="off"
              placeholder="deploy"
              value={form.shared}
              onChange={(e) => set({ shared: e.target.value })}
              className="font-mono"
              style={tall}
            />
          </div>
          <div className="flex flex-col gap-1.5">
            <label htmlFor="ssh-grant-ttl" className="text-sm font-medium">
              Certificate lifetime in hours
            </label>
            <Input
              id="ssh-grant-ttl"
              type="number"
              inputMode="numeric"
              min={0}
              max={12}
              value={form.ttl}
              aria-invalid={ttlErr ? true : undefined}
              aria-describedby={ttlErr ? 'ssh-grant-ttl-hint ssh-grant-ttl-err' : 'ssh-grant-ttl-hint'}
              onChange={(e) => set({ ttl: e.target.value })}
              className="max-w-[8rem]"
              style={tall}
            />
            <p id="ssh-grant-ttl-hint" className="text-sm text-text-muted">
              1–12; 0 = the default (4 h)
            </p>
            {ttlErr ? <Problem id="ssh-grant-ttl-err" text={ttlErr} /> : null}
          </div>
          <p className="text-sm text-text-muted">sudo: none (only administrators grant sudo).</p>
          <div>
            <Button
              type="button"
              variant="outline"
              onClick={onPreview}
              disabled={previewM.isPending || !form.group.trim() || !form.host_group}
              style={tall}
            >
              <Eye className="h-4 w-4" aria-hidden="true" />
              Preview
            </Button>
          </div>
          <div data-ssh-preview>
            {preview ? <AccessTable rows={preview} title="Who could reach what with this grant" /> : null}
          </div>
          {err ? <Problem text={err} /> : null}
        </form>
        <SheetFooter className="mt-auto gap-2">
          <Button type="button" variant="outline" onClick={onClose} style={tall}>
            Cancel
          </Button>
          <Button write type="submit" form="ssh-grant-form" disabled={!!ttlErr || save.isPending} style={tall}>
            Save
          </Button>
        </SheetFooter>
      </SheetContent>
    </Sheet>
  );
}
