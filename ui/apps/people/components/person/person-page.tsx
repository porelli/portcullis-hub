'use client';

/**
 * <PersonPage name action>: /people/?name=<u> (9.0's PEOPLE_ROUTE.person;
 * the mockup's person page). One long page of cards with jump links; what
 * shows follows the person's server-computed `can` (lib/person/viewer).
 *
 * The person comes from the one directory read. A name the directory
 * doesn't have shows "No such person" and sends no other read. Each card's
 * query key carries the name, and each card is keyed by it, so another
 * person's page never shows this one's data or shown-once box.
 */
import * as React from 'react';
import Link from 'next/link';
import { ArrowRight, KeyRound } from 'lucide-react';
import {
  Mono,
  ShownOnceSecret,
  Skeleton,
  takeShownOnce,
  useDirectory,
  useRoles,
  useSession,
  type ShownOnceBox,
} from '@portcullis/ui';
import {
  findPerson,
  sectionsFor,
  type PersonField as DirectoryField,
  type PersonUser,
  type Sections,
} from '../../lib/person/viewer';
import { JumpLinks, type JumpLink } from '../jump-links';
import { CoreAdminNote } from './core-admin-note';
import { DetailsCard } from './details-card';
import { EditDetailsSheet } from './edit-details-sheet';
import { PersonHeader } from './person-header';
import { GroupsCard } from './groups-card';
import { SignInCard } from './signin-card';
import { ImpersonationRow } from './impersonation-row';
import { MailCard } from './mail-card';
import { AccessCard } from './access-card';
import { HistoryCard } from './history-card';
import { DeleteCard } from './delete-card';
import { AppsCard } from './apps-card';
import { AddToGroupDialog, type CandidateGroup } from './add-to-group-dialog';

export interface PersonPageProps {
  name: string;
  action: string | null;
}

/** The jump links of the shown sections, in the page's order. */
export function jumpItems(s: Sections): JumpLink[] {
  const out: JumpLink[] = [{ id: 'pp-details', label: 'Details' }];
  out.push({ id: 'pp-groups', label: s.apps ? 'Groups and apps' : 'Groups' });
  if (s.signin) out.push({ id: 'pp-signin', label: 'Sign-in' });
  if (s.mail) out.push({ id: 'pp-mail', label: 'Mail' });
  if (s.access) out.push({ id: 'pp-access', label: 'VPN and SSH' });
  if (s.history) out.push({ id: 'pp-history', label: 'History' });
  return out;
}

export function PersonPage({ name, action }: PersonPageProps) {
  const dirQ = useDirectory();
  const session = useSession();
  const roles = useRoles();

  // 9a's Create hands the new person's setup link over once.
  const [box, setBox] = React.useState<{ name: string; box: ShownOnceBox } | null>(null);
  React.useEffect(() => {
    // takeShownOnce removes the box from module memory: a one-shot external
    // read that can't run while rendering (a repeated render would lose it).
    const b = takeShownOnce(name);
    // eslint-disable-next-line react-hooks/set-state-in-effect
    if (b) setBox({ name, box: b });
  }, [name]);
  const shownBox = box && box.name === name ? box.box : null;

  const crumb = (
    <nav aria-label="Breadcrumb" className="text-sm text-text-muted">
      <Link href="/" data-act="people-list" className="underline underline-offset-2">
        People
      </Link>{' '}
      › <Mono>{name}</Mono>
    </nav>
  );

  if (dirQ.isPending) {
    return (
      <div className="space-y-4 p-4 md:p-6">
        {crumb}
        <Skeleton className="h-32" />
      </div>
    );
  }
  if (dirQ.isError) {
    return (
      <div className="space-y-4 p-4 md:p-6">
        {crumb}
        <p role="alert" className="text-sm text-danger-text">
          Can&apos;t load the directory: {dirQ.error instanceof Error ? dirQ.error.message : String(dirQ.error)}
        </p>
      </div>
    );
  }
  const dir = dirQ.data;
  const user = findPerson<PersonUser>(dir.users as PersonUser[], name);
  if (!user) {
    return (
      <div className="space-y-4 p-4 md:p-6">
        {crumb}
        <p className="text-sm">
          No such person: <Mono>{name}</Mono>.
        </p>
        <Link href="/" data-act="people-list" className="underline underline-offset-2">
          Back to People
        </Link>
      </div>
    );
  }
  return (
    <PersonView
      key={user.username}
      user={user}
      fields={(dir.fields || []) as DirectoryField[]}
      people={new Set((dir.users || []).map((x) => x.username))}
      groups={(dir.groups || []) as CandidateGroup[]}
      permissionGroups={new Set(Object.values(dir.permissions || {}))}
      me={dir.me || session.user}
      viewerAdmin={roles.admin}
      crumb={crumb}
      box={shownBox}
      onBoxDone={() => setBox(null)}
      onSecret={(b) => {
        setBox({ name: user.username, box: b });
        if (typeof window !== 'undefined') window.scrollTo({ top: 0, behavior: 'smooth' });
      }}
      passwordOn={'password_on' in dir && dir.password_on === true}
      authenticatorOn={'authenticator_on' in dir && dir.authenticator_on === true}
      action={action}
    />
  );
}

interface PersonViewProps {
  user: PersonUser;
  fields: DirectoryField[];
  people: ReadonlySet<string>;
  groups: CandidateGroup[];
  permissionGroups: ReadonlySet<string>;
  me: string;
  viewerAdmin: boolean;
  crumb: React.ReactNode;
  box: ShownOnceBox | null;
  onBoxDone: () => void;
  onSecret: (box: ShownOnceBox) => void;
  passwordOn: boolean;
  authenticatorOn: boolean;
  action: string | null;
}

function PersonView({
  user,
  fields,
  people,
  groups,
  permissionGroups,
  me,
  viewerAdmin,
  crumb,
  box,
  onBoxDone,
  onSecret,
  passwordOn,
  authenticatorOn,
  action,
}: PersonViewProps) {
  const roles = useRoles();
  const sections = sectionsFor(user, me, roles, permissionGroups);
  const [editing, setEditing] = React.useState(false);
  const [adding, setAdding] = React.useState(false);
  const self = sections.signin === 'link';
  return (
    <div className="mx-auto max-w-5xl min-w-0 space-y-4 p-4 md:p-6" data-person={user.username}>
      {crumb}
      {box && (
        <div className="space-y-2">
          <ShownOnceSecret title={box.title} value={box.value} meta={box.meta} onDone={onBoxDone} />
          {(box.notes || []).map((n, i) => (
            <p key={i} role="note" className="text-sm text-warn-text">
              {n}
            </p>
          ))}
        </div>
      )}
      {user.protected === 'core-admin' && <CoreAdminNote />}
      <PersonHeader user={user} me={me} canEdit={sections.edit} onEdit={() => setEditing(true)} />
      <JumpLinks items={jumpItems(sections)} />
      <DetailsCard
        user={user}
        fields={fields}
        people={people}
        sections={sections}
        self={self}
        viewerAdmin={viewerAdmin}
      />
      <div className={sections.apps || self ? 'grid min-w-0 gap-4 md:grid-cols-2' : 'min-w-0'}>
        <GroupsCard user={user} sections={sections} viewerAdmin={viewerAdmin} onAdd={() => setAdding(true)} />
        {sections.apps && <AppsCard user={user.username} />}
        {self && <OwnSignInLink />}
      </div>
      {sections.signin === 'card' && (
        <SignInCard
          user={user.username}
          admin={user.admin === true}
          serverInvite={'server_invite' in user ? user.server_invite : undefined}
          passwordOn={passwordOn}
          authenticatorOn={authenticatorOn}
          action={action}
          onSecret={onSecret}
          impersonation={
            viewerAdmin
              ? (view, reload) => <ImpersonationRow view={view} user={user.username} reload={reload} />
              : undefined
          }
        />
      )}
      {sections.mail && <MailCard user={user.username} />}
      {sections.access && <AccessCard user={user.username} />}
      {sections.history && <HistoryCard user={user.username} />}
      {sections.delete && <DeleteCard user={user.username} viewerAdmin={viewerAdmin} />}
      {sections.addToGroup && (
        <AddToGroupDialog
          user={user.username}
          groups={groups}
          permissionGroups={permissionGroups}
          open={adding}
          onOpenChange={setAdding}
        />
      )}
      {sections.edit && (
        <EditDetailsSheet
          user={user}
          fields={fields}
          viewerAdmin={viewerAdmin}
          open={editing}
          onOpenChange={setEditing}
        />
      )}
    </div>
  );
}

/** One's own page: the sign-in pieces live on the Sign-in page (the mockup's self_page). */
function OwnSignInLink() {
  return (
    <section
      id="pp-signin"
      aria-labelledby="pp-own-signin-h"
      className="min-w-0 space-y-2 rounded-lg border border-border bg-surface p-4"
    >
      <h2 id="pp-own-signin-h" className="flex items-center gap-2 text-lg font-semibold">
        <KeyRound className="size-4" aria-hidden="true" />
        Your sign-in
      </h2>
      <p className="text-sm text-text-muted">
        Your passkeys, authenticator app, certificates, mail passwords, devices and sign-in history are on your Sign-in
        page.
      </p>
      <Link
        href="/signin/"
        className="inline-flex items-center gap-1 rounded-md border border-border px-3 text-sm"
        style={{ minHeight: 'var(--pc-touch)' }}
      >
        Open Sign-in
        <ArrowRight className="size-4" aria-hidden="true" />
      </Link>
    </section>
  );
}
