'use client';

/**
 * The setup and delete launchers: one seam each for the whole Hub. The
 * Apps list, the Marketplace and the instance page open them; Plan 3d
 * replaces the bodies (the setup form, the delete dialog), never this API.
 * Delete opens the typed delete dialog (components/delete/delete-flow).
 * A test can pass `launcher` to spy on the calls.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { confirm } from '@portcullis/ui';
import { appName, type CatalogMap } from '../../lib/apps/model';
import { useDeleteFlow } from '../delete/delete-flow';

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
  const qc = useQueryClient();
  const value = React.useMemo<SetupLauncher>(
    () =>
      launcher ?? {
        open(template) {
          // The catalog the page already read (never a fetch of its own).
          const catalog = qc.getQueryData<CatalogMap>(['templates']);
          void confirm({ title: 'Set up ' + appName(template, catalog), body: PLACEHOLDER, confirmLabel: null });
        },
      },
    [launcher, qc]
  );
  return <SetupLauncherContext.Provider value={value}>{children}</SetupLauncherContext.Provider>;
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
