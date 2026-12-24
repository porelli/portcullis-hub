'use client';

/**
 * The people SSH access card (web/myssh.js card(); spec §9.11, contract
 * §18). Plan 9 mounts <MySSHCard> on the Sign-in page and <PersonSSHCard
 * user> on People → person.
 *
 *   - Host groups (a table, stacked below md), then the Certificates, as
 *     text: labels, accounts, hosts and commands are text nodes, never
 *     markup.
 *   - Revoke: self "Revoke all my SSH certificates…", a person's card
 *     "Revoke all SSH certificates…"; a dialog with the old question
 *     (Cancel focused, a red approve), then "Revoked <n>." (role=status)
 *     and the card read again. A refusal stays in the dialog.
 *   - Self only: Start, the CLI download link only when it is https
 *     (target=_blank rel=noopener), each command with Copy. A person's card
 *     never shows commands.
 *   - Any refusal, or SSH off, renders nothing (lib/ssh.ts).
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { requestJSON, type MySSHView } from '@portcullis/api';
import {
  Button,
  Mono,
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
  confirm,
  useMediaQuery,
} from '@portcullis/ui';
import { httpsURL, invalidateSSHCards, shortFP, useMySSH, usePersonSSH, useShortWhen } from '../../lib/ssh';

// Dialogs are bottom sheets below md (the Hub's code-dialog PHONE).
const PHONE =
  'max-md:top-auto! max-md:bottom-0 max-md:left-0! max-md:max-w-none! max-md:translate-x-0! max-md:translate-y-0! max-md:rounded-b-none';

/** A command (exact text) with Copy. */
function CopyLine({ text }: { text: string }) {
  const [note, setNote] = React.useState('');
  const copy = () => {
    const failed = () => setNote('Select the command and copy it.');
    try {
      const p = navigator.clipboard?.writeText(text);
      if (!p) failed();
      else p.then(() => setNote('Copied.'), failed);
    } catch {
      failed();
    }
  };
  return (
    <li className="space-y-1">
      <div className="flex min-w-0 items-start gap-2 rounded border border-border bg-surface-2 p-2">
        <Mono className="min-w-0 flex-1 whitespace-pre-wrap break-all">{text}</Mono>
        <Button type="button" variant="outline" size="sm" onClick={copy} aria-label={`Copy ${text}`}>
          Copy
        </Button>
      </div>
      <p role="status" className="text-xs text-text-muted">
        {note}
      </p>
    </li>
  );
}

function Accounts({ list }: { list: string[] }) {
  return (
    <>
      {(list || []).map((a, i) => (
        <React.Fragment key={a + i}>
          {i ? ', ' : ''}
          <Mono>{a}</Mono>
        </React.Fragment>
      ))}
    </>
  );
}

const hostsText = (h: string[]) => (h || []).join(', ') || '—';

function HostGroups({ view, labelId }: { view: MySSHView; labelId: string }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const when = useShortWhen();
  const groups = view.host_groups || [];
  if (!wide) {
    return (
      <ul aria-labelledby={labelId} className="space-y-2">
        {groups.map((g) => (
          <li key={g.id} className="min-w-0 rounded border border-border p-3 text-sm">
            <p className="min-w-0 break-words">
              <Mono>{g.id}</Mono>
              {g.label ? ' ' + g.label : ''}
            </p>
            <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1">
              <dt className="text-text-muted">Accounts</dt>
              <dd className="min-w-0 break-words">
                <Accounts list={g.accounts} />
              </dd>
              {g.sudo && (
                <>
                  <dt className="text-text-muted">sudo</dt>
                  <dd>yes</dd>
                </>
              )}
              <dt className="text-text-muted">Hosts</dt>
              <dd className="min-w-0 break-words">{hostsText(g.hosts)}</dd>
              <dt className="text-text-muted">Certificates until</dt>
              <dd>{when(g.until)}</dd>
            </dl>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <Table aria-labelledby={labelId}>
      <TableHeader>
        <TableRow>
          <TableHead>Host group</TableHead>
          <TableHead>Accounts</TableHead>
          <TableHead>sudo</TableHead>
          <TableHead>Hosts</TableHead>
          <TableHead>Certificates until</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {groups.map((g) => (
          <TableRow key={g.id}>
            <TableCell>
              <Mono>{g.id}</Mono>
              {g.label ? ' ' + g.label : ''}
            </TableCell>
            <TableCell>
              <Accounts list={g.accounts} />
            </TableCell>
            <TableCell>{g.sudo ? 'yes' : ''}</TableCell>
            <TableCell>{hostsText(g.hosts)}</TableCell>
            <TableCell>{when(g.until)}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

function Certificates({ view, labelId }: { view: MySSHView; labelId: string }) {
  const when = useShortWhen();
  return (
    <Table aria-labelledby={labelId}>
      <TableHeader>
        <TableRow>
          <TableHead>Host group</TableHead>
          <TableHead>Key</TableHead>
          <TableHead>Valid until</TableHead>
          <TableHead>How</TableHead>
        </TableRow>
      </TableHeader>
      <TableBody>
        {(view.certificates || []).map((c, i) => (
          <TableRow key={c.serial + ':' + c.key_fp + ':' + i}>
            <TableCell>
              <Mono>{c.host_group}</Mono>
            </TableCell>
            <TableCell>
              <Mono title={c.key_fp}>{shortFP(c.key_fp)}</Mono>
            </TableCell>
            <TableCell>{when(c.valid_before)}</TableCell>
            <TableCell>{c.flow + (c.own ? ' (own key)' : '')}</TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}

export interface SSHCardProps {
  view: MySSHView;
  /** The caller's own card (the commands, "my" words) or a person's. */
  self: boolean;
  /** POST here to revoke every certificate of the card's person. */
  revokePath: string;
}

export function SSHCard({ view, self, revokePath }: SSHCardProps) {
  const qc = useQueryClient();
  const ids = React.useId();
  const [status, setStatus] = React.useState('');
  const groups = view.host_groups || [];
  const certs = view.certificates || [];
  const commands = self ? view.commands || [] : [];
  const dl = httpsURL(view.download);

  const revoke = () => {
    setStatus('');
    void confirm({
      title: self ? 'Revoke all your SSH certificates?' : `Revoke every SSH certificate of ${view.user}?`,
      body: self ? (
        <p>
          Do this when you lost a device. Sign in again with <Mono>portcullis login</Mono> to get new ones.
        </p>
      ) : (
        <p>Hosts refuse them from their next sync.</p>
      ),
      confirmLabel: 'Revoke all',
      danger: true,
      className: PHONE,
      onApprove: () =>
        requestJSON<{ revoked: number }>(revokePath, { method: 'POST' }).then(
          (a) => {
            setStatus(`Revoked ${a?.revoked ?? 0}.`);
            void invalidateSSHCards(qc);
          },
          (err: unknown) => {
            void invalidateSSHCards(qc);
            throw err;
          }
        ),
    });
  };

  return (
    <section data-ssh-card={view.user} aria-labelledby={`${ids}-h`} className="min-w-0 space-y-3">
      <div>
        <h2 id={`${ids}-h`} className="text-lg font-semibold">
          SSH access
        </h2>
        {self && <p className="text-sm text-text-muted">Where you can sign in with SSH, through your groups.</p>}
      </div>

      <h3 id={`${ids}-hg`} className="text-base font-semibold">
        Host groups
      </h3>
      {groups.length ? (
        <HostGroups view={view} labelId={`${ids}-hg`} />
      ) : (
        <p className="text-sm text-text-muted">
          {self ? 'No SSH access yet: an administrator grants it through a group.' : 'No SSH access.'}
        </p>
      )}

      {certs.length > 0 && (
        <>
          <h3 id={`${ids}-c`} className="text-base font-semibold">
            Certificates
          </h3>
          <Certificates view={view} labelId={`${ids}-c`} />
        </>
      )}

      <div className="flex flex-wrap items-center gap-2">
        <Button write type="button" variant="danger" size="sm" onClick={revoke}>
          {self ? 'Revoke all my SSH certificates…' : 'Revoke all SSH certificates…'}
        </Button>
        {self && <span className="text-sm text-text-muted">Do this when you lose a device.</span>}
      </div>
      <p role="status" className="text-sm text-text-muted">
        {status}
      </p>

      {commands.length > 0 && (
        <>
          <h3 className="text-base font-semibold">Start</h3>
          <p className="text-sm">
            Install the Portcullis CLI
            {dl && (
              <>
                {' ('}
                <a href={dl} target="_blank" rel="noopener" className="underline">
                  download
                </a>
                {')'}
              </>
            )}
            , then run:
          </p>
          <ul className="space-y-1">
            {commands.map((c, i) => (
              <CopyLine key={c + i} text={c} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}

/** The caller's card (GET /api/me/ssh), or nothing. */
export function MySSHCard() {
  const view = useMySSH();
  if (!view) return null;
  return <SSHCard view={view} self revokePath="/api/me/ssh/revoke-all" />;
}

/** A person's card (GET /api/directory/users/{u}/ssh), or nothing. */
export function PersonSSHCard({ user }: { user: string }) {
  const view = usePersonSSH(user);
  if (!view) return null;
  return <SSHCard view={view} self={false} revokePath={`/api/directory/users/${encodeURIComponent(user)}/ssh/revoke-all`} />;
}
