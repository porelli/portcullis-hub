'use client';

/**
 * <WhoCanReach target> (web/ssh.js showAccess(); Access mockup (a), Who
 * can reach): a sheet (data-ssh-access) titled "Who can reach <id>" that
 * reads GET /api/ssh/{hosts|hostgroups}/{id}/access on open and renders
 * <AccessTable>. Open in Access preview moves the page to
 * /access/?section=ssh&sub=access&kind=<kind>&name=<id> (go(): replace,
 * never a push) and closes the sheet. A refusal shows inline.
 */
import * as React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api, unwrap, type AccessRow } from '@portcullis/api';
import {
  Button,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  Skeleton,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import type { AccessGo } from '../access/slots';
import { AccessTable } from './access-table';

export interface ReachTarget {
  kind: 'hosts' | 'hostgroups';
  id: string;
}

export interface WhoCanReachProps {
  target: ReachTarget | null;
  onClose: () => void;
  go: AccessGo;
}

/** The Access preview link: /access/?section=ssh&sub=access&kind=…&name=…. */
export function accessPreviewHref(t: ReachTarget): string {
  const u = new URLSearchParams({ section: 'ssh', sub: 'access', kind: t.kind, name: t.id });
  return '/access/?' + u.toString();
}

function useReach(t: ReachTarget | null) {
  return useQuery({
    enabled: !!t,
    queryKey: ['ssh', 'access', t?.kind ?? '', t?.id ?? ''],
    queryFn: async (): Promise<AccessRow[]> => {
      const r =
        t!.kind === 'hosts'
          ? await api.GET('/api/ssh/hosts/{id}/access', { params: { path: { id: t!.id } } })
          : await api.GET('/api/ssh/hostgroups/{id}/access', { params: { path: { id: t!.id } } });
      return (await unwrap<{ rows: AccessRow[] }>(r)).rows || [];
    },
  });
}

export function WhoCanReach({ target, onClose, go }: WhoCanReachProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const q = useReach(target);
  return (
    <Sheet open={!!target} onOpenChange={(o) => !o && onClose()}>
      {target && (
        <SheetContent
          data-ssh-access=""
          side={wide ? 'right' : 'bottom'}
          className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[760px]!' : 'h-dvh max-h-dvh')}
        >
          <SheetHeader className="pr-10 text-left">
            <SheetTitle className="break-all">Who can reach {target.id}</SheetTitle>
            <SheetDescription>Every person, account and grant that reaches it now</SheetDescription>
          </SheetHeader>
          <div className="min-w-0 flex-1">
            {q.error ? (
              <p role="alert" className="text-sm text-danger-text">
                {q.error.message}
              </p>
            ) : q.data ? (
              <AccessTable rows={q.data} />
            ) : (
              <Skeleton className="h-24 w-full" />
            )}
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <Button asChild variant="outline">
              <a
                href={accessPreviewHref(target)}
                onClick={(e) => {
                  e.preventDefault();
                  go({ section: 'ssh', sub: 'access', params: { kind: target.kind, name: target.id } });
                  onClose();
                }}
              >
                Open in Access preview
              </a>
            </Button>
            <Button type="button" onClick={onClose}>
              Close
            </Button>
          </div>
        </SheetContent>
      )}
    </Sheet>
  );
}
