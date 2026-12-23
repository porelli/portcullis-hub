'use client';

/**
 * A delete's result (the old deleteInstance's page body, #inst-del-result):
 * the delete flow records it when its op ends ok, and the instance's page,
 * now <MissingPage>, shows it in place of "There is no instance". Kept in
 * memory only (never in storage): a reload shows the plain missing page.
 */
import * as React from 'react';
import Link from 'next/link';
import { Button, Mono } from '@portcullis/ui';

export interface DeletedResultValue {
  /** The instance's name when it was deleted. */
  name: string;
  /** The automatic backup's archive (result.backup). */
  backup?: string;
  warnings: string[];
  /** Deleted without a backup (result.no_backup === 'true'). */
  noBackup: boolean;
}

interface Store {
  results: ReadonlyMap<string, DeletedResultValue>;
  set(id: string, v: DeletedResultValue): void;
  clear(id: string): void;
}

const DeletedResultsContext = React.createContext<Store | null>(null);

export function DeletedResultsProvider({ children }: { children: React.ReactNode }) {
  const [results, setResults] = React.useState<ReadonlyMap<string, DeletedResultValue>>(() => new Map());
  const set = React.useCallback((id: string, v: DeletedResultValue) => {
    setResults((m) => new Map(m).set(id, v));
  }, []);
  const clear = React.useCallback((id: string) => {
    setResults((m) => {
      if (!m.has(id)) return m;
      const n = new Map(m);
      n.delete(id);
      return n;
    });
  }, []);
  const value = React.useMemo<Store>(() => ({ results, set, clear }), [results, set, clear]);
  return <DeletedResultsContext.Provider value={value}>{children}</DeletedResultsContext.Provider>;
}

function useStore(): Store {
  const ctx = React.useContext(DeletedResultsContext);
  if (!ctx) throw new Error('useDeletedResult needs a <DeletedResultsProvider>');
  return ctx;
}

/**
 * Forgets id's recorded result (a new create for that id was sent: its
 * page is the new instance's, never the old delete's). A no-op outside a
 * <DeletedResultsProvider>.
 */
export function useForgetDeletedResult(): (id: string) => void {
  const ctx = React.useContext(DeletedResultsContext);
  const clear = ctx?.clear;
  return React.useCallback((id: string) => clear?.(id), [clear]);
}

/** Every id's setter (the delete flow records the result of whichever id ended). */
export function useDeletedResults(): Pick<Store, 'set' | 'clear'> {
  const { set, clear } = useStore();
  return React.useMemo(() => ({ set, clear }), [set, clear]);
}

export function useDeletedResult(id: string): {
  result: DeletedResultValue | undefined;
  set(v: DeletedResultValue): void;
  clear(): void;
} {
  const { results, set, clear } = useStore();
  const result = results.get(id);
  return React.useMemo(
    () => ({ result, set: (v: DeletedResultValue) => set(id, v), clear: () => clear(id) }),
    [result, set, clear, id]
  );
}

export function DeletedResult({ id, result }: { id: string; result: DeletedResultValue }) {
  const warnings = result.warnings || [];
  return (
    <div className="space-y-4">
      <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
        <Link href="/apps/" data-goto-tab="apps" className="text-accent underline-offset-2 hover:underline">
          Apps
        </Link>{' '}
        /
      </nav>
      <div id="inst-del-result" className="space-y-2 rounded-md border border-border bg-surface p-4">
        <h1 className="break-words text-lg font-semibold">
          Deleted {result.name} (<Mono>{id}</Mono>).
        </h1>
        {result.noBackup ? (
          <p className="text-sm font-medium text-danger-text">
            No backup was taken (as you chose): its data is gone for good.
          </p>
        ) : (
          result.backup && (
            <p className="break-words text-sm">
              Automatic backup: <Mono>{result.backup}</Mono> — listed on the Backups page; it can be restored into a
              new instance.
            </p>
          )
        )}
        {warnings.length > 0 && (
          <>
            <h2 className="pt-2 text-sm font-semibold">Warnings</h2>
            <ul className="list-disc space-y-0.5 pl-5 text-sm text-warn-text">
              {warnings.map((w, n) => (
                <li key={n} className="break-words">
                  {w}
                </li>
              ))}
            </ul>
          </>
        )}
        <div className="pt-2">
          <Button asChild variant="outline" size="sm">
            <Link href="/apps/" data-goto-tab="apps">
              Back to Apps
            </Link>
          </Button>
        </div>
      </div>
    </div>
  );
}
