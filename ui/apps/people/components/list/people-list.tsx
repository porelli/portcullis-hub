'use client';

/**
 * <PeopleList>: people.<domain>'s `/` (web/directory.js renderPeople;
 * mockups people-list.html). It reads the one GET /api/directory
 * (useDirectory: on open, after every write, on Try again and on window
 * focus; never polled, but for the directory-off retry).
 *
 * Who sees what (hints; the Hub refuses the rest): Invite needs invite;
 * Import CSV admin or any of edit_details, invite, remove; the Sign-in
 * column, the Keycloak warning and the stale records are for administrators.
 */
import * as React from 'react';
import { useRouter } from 'next/navigation';
import { Hand, Hourglass, Upload, UserPlus, Zap } from 'lucide-react';
import { isReloading, ReloadRefusedError } from '@portcullis/api';
import { Button, Input, has, useDirectory, useRoles, useSession, type AnyDirectoryView } from '@portcullis/ui';
import {
  canImport,
  countWords,
  matchesSearch,
  statusLine,
  type ListField,
  type ListUser,
  type StaleRecord,
} from '../../lib/list';
import { PeopleTable } from './people-table';
import { DirectoryEmpty, DirectoryOff, ListLoading, ListWarnings } from './list-states';
import { StaleCard } from './stale-card';
import { InviteSheet } from '../invite/invite-sheet';
import { prefill, type InviteGroup } from '../../lib/invite';
import { ImportReview, uploadCSV, type Upload as CSVUpload } from '../import/import-review';

export type PeopleListProps = {
  /** /people/'s query (?action=new&…: the invite sheet opens pre-filled). */
  query?: URLSearchParams;
};

function Legend() {
  return (
    <div className="pd-legend mt-3 flex flex-wrap gap-x-4 gap-y-1 text-xs text-text-muted">
      <span className="inline-flex items-center gap-1">
        <Zap className="h-3 w-3" aria-hidden="true" />
        through the group’s rule
      </span>
      <span className="inline-flex items-center gap-1">
        <Hand className="h-3 w-3" aria-hidden="true" />
        added by hand
      </span>
      <span className="inline-flex items-center gap-1">
        <Hourglass className="h-3 w-3" aria-hidden="true" />
        membership ends
      </span>
      <span>Open a person for their page</span>
    </div>
  );
}

function Head({ status, actions }: { status: string; actions?: React.ReactNode }) {
  return (
    <div className="mb-3 flex flex-col gap-3 md:flex-row md:items-start">
      <div className="min-w-0 flex-1">
        <h1 className="text-xl font-semibold">People</h1>
        {status ? <p className="text-sm text-text-muted">{status}</p> : null}
      </div>
      {actions ? <div className="pd-people-actions flex flex-wrap gap-2">{actions}</div> : null}
    </div>
  );
}

export function PeopleList({ query }: PeopleListProps) {
  const dirQ = useDirectory();
  const roles = useRoles();
  const session = useSession();
  const [q, setQ] = React.useState('');
  const router = useRouter();
  // ?action=new&… (the old #invite?… and the Hub's #users?create&… links) opens the sheet pre-filled, once.
  const [fromLink, setFromLink] = React.useState(() => query?.get('action') === 'new');
  const [inviteOpen, setInviteOpen] = React.useState(fromLink);
  const closeInvite = () => {
    setInviteOpen(false);
    if (fromLink) {
      setFromLink(false);
      router.replace('/');
    }
  };

  const mayInvite = has(roles, 'invite');
  const mayImport = canImport(roles);
  const fileRef = React.useRef<HTMLInputElement>(null);

  // Import CSV: the review replaces the list (/?import=1) until it ends.
  const [upload, setUpload] = React.useState<(CSVUpload & { users: ListUser[]; fields: ListField[] }) | null>(null);
  const [uploadErr, setUploadErr] = React.useState('');
  const [uploading, setUploading] = React.useState(false);
  const pick = async (f: File) => {
    if (uploading) return;
    setUploadErr('');
    setUploading(true);
    const r = await uploadCSV(f);
    setUploading(false);
    if ('error' in r) {
      setUploadErr(r.error);
      return;
    }
    const d = dirQ.data;
    setUpload({ ...r, users: (d?.users || []) as ListUser[], fields: (d?.fields || []) as ListField[] });
    window.history.replaceState(window.history.state, '', '/?import=1');
    window.scrollTo?.(0, 0);
  };
  const endImport = () => {
    setUpload(null);
    window.history.replaceState(window.history.state, '', '/');
  };
  // A reload of /?import=1 has no review to show: the plain list's URL.
  React.useEffect(() => {
    if (new URLSearchParams(window.location.search).get('import') === '1') {
      window.history.replaceState(window.history.state, '', '/');
    }
  }, []);

  const actions =
    mayInvite || mayImport ? (
      <>
        {mayInvite ? (
          <Button write data-act="invite-open" className="grow md:grow-0" onClick={() => setInviteOpen(true)}>
            <UserPlus className="h-4 w-4" aria-hidden="true" />
            Invite
          </Button>
        ) : null}
        {mayImport ? (
          <>
            <Button
              write
              variant="outline"
              data-act="import-pick"
              className="grow md:grow-0"
              onClick={() => {
                if (fileRef.current) {
                  fileRef.current.value = '';
                  fileRef.current.click();
                }
              }}
            >
              <Upload className="h-4 w-4" aria-hidden="true" />
              Import CSV
            </Button>
            <input
              ref={fileRef}
              type="file"
              accept=".csv,text/csv"
              className="pd-import-file"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void pick(f);
              }}
            />
          </>
        ) : null}
      </>
    ) : undefined;

  // The review keeps the people and fields read when the file was picked: a
  // later read that fails (or finds the directory off) never drops the edits.
  if (upload && mayImport) {
    return <ImportReview upload={upload} users={upload.users} fields={upload.fields} onClose={endImport} />;
  }

  const dir: AnyDirectoryView | undefined = dirQ.data;
  // A lost session is not a directory outage (and DirectoryOff would retry).
  if (dirQ.isPending || isReloading(dirQ.error)) {
    return (
      <>
        <Head status="" />
        <ListLoading />
      </>
    );
  }
  if (dirQ.error instanceof ReloadRefusedError) {
    return (
      <>
        <Head status="" />
        <p role="alert" className="text-sm text-danger-text">
          {dirQ.error.message}
        </p>
      </>
    );
  }
  if (dirQ.isError || !dir || !dir.available) {
    const reason = dirQ.isError ? dirQ.error.message : dir?.reason || '';
    return (
      <>
        <Head status="" />
        <DirectoryOff reason={reason} retry={() => void dirQ.refetch()} />
      </>
    );
  }

  const users = (dir.users || []) as ListUser[];
  const fields = (dir.fields || []) as ListField[];
  const stale: StaleRecord[] = roles.admin && 'stale_keycloak' in dir ? dir.stale_keycloak || [] : [];
  const shown = users.filter((u) => matchesSearch(u, q));
  // An administrator's view has the groups; anyone else's has none to offer.
  const groups: InviteGroup[] = roles.admin && 'groups' in dir ? (dir.groups as InviteGroup[]) : [];

  return (
    <>
      <Head status={users.length ? statusLine(users, stale, roles, session.domain) : 'Nobody yet'} actions={actions} />
      {uploadErr ? (
        <p role="alert" className="mb-3 text-sm text-danger-text">
          {uploadErr}
        </p>
      ) : null}
      <ListWarnings w={dir} admin={roles.admin} />
      {users.length ? (
        <>
          <div className="toolbar mb-3 flex flex-wrap items-center gap-3">
            <label className="sr-only" htmlFor="pd-search">
              Search people
            </label>
            <Input
              id="pd-search"
              type="search"
              placeholder="Search name, email, field or group"
              className="w-full md:w-[360px]"
              value={q}
              onChange={(e) => setQ(e.target.value)}
            />
            <span className="pd-people-count text-sm text-text-muted" aria-live="polite">
              {countWords(shown.length, users.length, q)}
            </span>
          </div>
          <PeopleTable users={shown} fields={fields} admin={roles.admin} me={dir.me} q={q} />
          <Legend />
          {roles.admin && !q.trim() ? <StaleCard stale={stale} /> : null}
        </>
      ) : (
        <DirectoryEmpty onInvite={mayInvite ? () => setInviteOpen(true) : undefined} />
      )}
      {inviteOpen && mayInvite ? (
        <InviteSheet
          groups={groups}
          passwordOn={'password_on' in dir && dir.password_on === true}
          pre={fromLink ? prefill(query!, groups, roles.admin) : undefined}
          onClose={closeInvite}
        />
      ) : null}
    </>
  );
}
