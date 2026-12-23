'use client';

/**
 * The setup and delete launchers: one seam each for the whole Hub. The
 * Apps list, the Marketplace and the instance page open them; Plan 3d
 * replaces the bodies (the setup form, the delete dialog), never this API.
 * Until then both open a placeholder dialog (dev-only, behind HUB_UI=next).
 * A test can pass `launcher` to spy on the calls.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { confirm } from '@portcullis/ui';
import { appName, type CatalogMap } from '../../lib/apps/model';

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
  const value = React.useMemo<DeleteLauncher>(
    () =>
      launcher ?? {
        open(id) {
          void confirm({ title: 'Delete ' + id + '?', body: PLACEHOLDER, confirmLabel: null });
        },
      },
    [launcher]
  );
  return <DeleteLauncherContext.Provider value={value}>{children}</DeleteLauncherContext.Provider>;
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
