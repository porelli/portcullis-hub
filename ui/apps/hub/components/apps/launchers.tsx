'use client';

/**
 * The setup and delete launchers: one seam each for the whole Hub. The
 * Apps list, the Marketplace and the instance page open them; Plan 3d
 * replaces the bodies (the setup form, the delete dialog), never this API.
 * Setup opens the setup form (components/setup); delete opens the typed
 * delete dialog (components/delete/delete-flow).
 * A test can pass `launcher` to spy on the calls.
 */
import * as React from 'react';
import { confirm } from '@portcullis/ui';
import { appName, type CatalogMap } from '../../lib/apps/model';
import { useDeleteFlow } from '../delete/delete-flow';
import { useForgetDeletedResult } from '../delete/deleted-result';
import { SetupDialog } from '../setup/setup-dialog';
import { SetupRun, type SetupRunInfo } from '../setup/setup-run';
import { useOpProgress } from '../op/op-progress-context';

export interface SetupLauncher {
  open(template: string, opts?: { another?: boolean }): void;
}

export interface DeleteLauncher {
  open(id: string): void;
}

const SetupLauncherContext = React.createContext<SetupLauncher | null>(null);
const DeleteLauncherContext = React.createContext<DeleteLauncher | null>(null);

const PLACEHOLDER = 'This form arrives with Plan 3d.';

export function SetupLauncherProvider({ children, launcher }: { children: React.ReactNode; launcher?: SetupLauncher }) {
  // The open form (a new key for each open: a fresh form, nothing carried over) and the creates that run.
  const [shown, setShown] = React.useState<{ key: number; template: string; another: boolean } | null>(null);
  const [runs, setRuns] = React.useState<Array<SetupRunInfo & { key: number }>>([]);
  const seq = React.useRef(0);
  const current = React.useRef(0);
  const value = React.useMemo<SetupLauncher>(
    () =>
      launcher ?? {
        open(template, opts) {
          const key = ++seq.current;
          current.current = key;
          setShown({ key, template, another: !!(opts && opts.another) });
        },
      },
    [launcher]
  );
  return (
    <SetupLauncherContext.Provider value={value}>
      {children}
      {shown && (
        <SetupDialogHost
          key={shown.key}
          formKey={shown.key}
          template={shown.template}
          another={shown.another}
          current={current}
          onRun={(run) => setRuns((l) => [...l, { ...run, key: ++seq.current }])}
          onCloseForm={(formKey) => {
            if (current.current === formKey) {
              current.current = 0;
              setShown(null);
            }
          }}
        />
      )}
      {runs.map((r) => (
        <SetupRun key={r.key} run={r} onDone={() => setRuns((l) => l.filter((x) => x.key !== r.key))} />
      ))}
    </SetupLauncherContext.Provider>
  );
}

/**
 * The open form and what its create hands over: on 202 the form closes and
 * the progress sheet opens on the create's op, unless another form replaced
 * this one while the create was sent (then nothing starts and no sheet
 * covers the new form).
 */
function SetupDialogHost({
  formKey,
  template,
  another,
  current,
  onRun,
  onCloseForm,
}: {
  formKey: number;
  template: string;
  another: boolean;
  current: React.RefObject<number>;
  onRun: (run: SetupRunInfo) => void;
  onCloseForm: (formKey: number) => void;
}) {
  const progress = useOpProgress();
  const forgetDeleted = useForgetDeletedResult();
  return (
    <SetupDialog
      template={template}
      another={another}
      onClose={() => onCloseForm(formKey)}
      onCreated={(c) => {
        // The id is a new instance's now: its page never shows the old delete's result.
        forgetDeleted(c.instance);
        const replaced = current.current !== formKey;
        onRun({ ...c, replaced });
        if (replaced) return;
        onCloseForm(formKey);
        progress.open(c.instance, c.opId || undefined);
      }}
    />
  );
}

export function DeleteLauncherProvider({ children, launcher }: { children: React.ReactNode; launcher?: DeleteLauncher }) {
  if (launcher) return <DeleteLauncherContext.Provider value={launcher}>{children}</DeleteLauncherContext.Provider>;
  return <RealDeleteLauncher>{children}</RealDeleteLauncher>;
}

/** The delete dialog and its op watchers (Plan 3d: useDeleteFlow). */
function RealDeleteLauncher({ children }: { children: React.ReactNode }) {
  const flow = useDeleteFlow();
  const { open } = flow;
  const value = React.useMemo<DeleteLauncher>(() => ({ open }), [open]);
  return (
    <DeleteLauncherContext.Provider value={value}>
      {children}
      {flow.watchers}
    </DeleteLauncherContext.Provider>
  );
}

export function useSetupLauncher(): SetupLauncher {
  const ctx = React.useContext(SetupLauncherContext);
  if (!ctx) throw new Error('useSetupLauncher needs a <SetupLauncherProvider>');
  return ctx;
}

export function useDeleteLauncher(): DeleteLauncher {
  const ctx = React.useContext(DeleteLauncherContext);
  if (!ctx) throw new Error('useDeleteLauncher needs a <DeleteLauncherProvider>');
  return ctx;
}
