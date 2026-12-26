'use client';

/**
 * Settings → Mail's reads (contract §19.9) and the end of every Mail write.
 * As in the old web/mail.js, nothing polls: the tab reads these when it is
 * shown, again after each write (invalidateMail) and on Try again.
 *
 * - useMailSettings(): GET /api/mail/settings at ['mail', 'settings'].
 * - useMailStatus(): GET /api/mail/status at ['mail', 'status']; an error
 *   reads as null (the old render()'s `st = null`), except a lost session,
 *   which still rejects so the shell can handle it.
 * - useMailServers(): the installed instances of the templates with
 *   mail_provider, each {id, label}; [] while loading or on an error. It
 *   reads ['instances'] (3a's read, without its poll) and 3a's useCatalog.
 * - invalidateMail(qc): ['mail'], 3f's ['mail-provider', …] and the
 *   Settings counts (invalidateSettingsCounts, i.e. ['nav-counts']).
 */
import * as React from 'react';
import { useQuery, type QueryClient } from '@tanstack/react-query';
import { api, unwrap, SessionLostError, type MailSettingsGetView, type MailStatusView } from '@portcullis/api';
import { readInstances, useCatalog } from '../../apps/queries';
import { invalidateSettingsCounts } from '../attention';

export const MAIL_KEY = ['mail'] as const;
export const MAIL_SETTINGS_KEY = ['mail', 'settings'] as const;
export const MAIL_STATUS_KEY = ['mail', 'status'] as const;
const MAIL_PROVIDER_ROOT = ['mail-provider'] as const;

/** Read when shown and after writes; never on an interval, focus or reconnect. */
const NO_POLL = {
  refetchOnWindowFocus: false,
  refetchOnReconnect: false,
} as const;

/** GET /api/mail/settings (with fresh_auth). */
export function useMailSettings() {
  return useQuery({
    queryKey: MAIL_SETTINGS_KEY,
    queryFn: async () => unwrap<MailSettingsGetView>(await api.GET('/api/mail/settings', {})),
    ...NO_POLL,
  });
}

/** GET /api/mail/status; an error (but a lost session) is null. */
export function useMailStatus() {
  return useQuery({
    queryKey: MAIL_STATUS_KEY,
    queryFn: async (): Promise<MailStatusView | null> => {
      try {
        return await unwrap<MailStatusView>(await api.GET('/api/mail/status', {}));
      } catch (e) {
        if (e instanceof SessionLostError) throw e;
        return null;
      }
    },
    ...NO_POLL,
  });
}

export interface MailServer {
  id: string;
  label: string;
}

const NO_SERVERS: MailServer[] = [];

/** The installed mail servers (instances of mail_provider templates), [] on an error. */
export function useMailServers(): MailServer[] {
  const instances = useQuery({
    queryKey: ['instances'],
    queryFn: readInstances,
    ...NO_POLL,
  });
  const catalog = useCatalog();
  const list = instances.isError ? undefined : instances.data;
  const tpls = catalog.isError ? undefined : catalog.data;
  return React.useMemo(() => {
    if (!list || !tpls) return NO_SERVERS;
    return list
      .filter((i) => Object.prototype.hasOwnProperty.call(tpls, i.template) && !!tpls[i.template]?.mail_provider)
      .map((i) => ({ id: i.id, label: i.label }));
  }, [list, tpls]);
}

/** Every Mail write ends here: the mail reads, 3f's provider views and the Settings counts are read again. */
export async function invalidateMail(qc: QueryClient): Promise<void> {
  await Promise.all([
    qc.invalidateQueries({ queryKey: MAIL_KEY }),
    qc.invalidateQueries({ queryKey: MAIL_PROVIDER_ROOT }),
    invalidateSettingsCounts(qc),
  ]);
}
