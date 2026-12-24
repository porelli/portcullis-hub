'use client';

/**
 * <SignHostKeySheet> (the form at the bottom of web/ssh.js renderCerts()
 * and fresh('host-key'); Access mockup (c), Sign a host key):
 * ACCESS_SLOTS.actions.certs, opened by the header's Sign a host key….
 *
 * - "Sign a host key", "For an unmanaged host, so people's known_hosts
 *   trust it": Host group (useHostGroups()), Public key ("The host's
 *   /etc/ssh/ssh_host_ed25519_key.pub."), Names (comma separated, split
 *   with words()), then the fresh note and Sign the key.
 * - Sign the key calls freshThen() first thing in its click (the popup
 *   opens inside the click), then POSTs /api/ssh/host-certificates
 *   {host_group, public_key, names, ...proof}.
 * - The answer replaces the form: "Signed. Valid until <date>.", the
 *   sshd_config line in <Mono> with Copy, a read-only textarea holding the
 *   certificate with Copy, and Done. A refusal stays in the sheet
 *   (role="alert"); a cancelled sign-in shows nothing. Every ['ssh'] read
 *   again after the write.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Lock } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  Mono,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  cn,
  useMediaQuery,
} from '@portcullis/ui';
import { useFreshThen } from '../../lib/access/fresh';
import { words } from '../../lib/access/model';
import { invalidateSSH, useHostGroups } from '../../lib/access/queries';
import { useHubTime } from '../../lib/time/hub-time';
import type { ActionSlotProps } from '../access/slots';

export const SIGN_FRESH = 'Signing a host key needs a fresh sign-in.';
export const CERT_PATH = '/etc/ssh/ssh_host_ed25519_key-cert.pub';
export const SSHD_LINE = `HostCertificate ${CERT_PATH}`;

const SELECT =
  'h-10 w-full rounded border border-border bg-surface px-2 text-sm text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus disabled:opacity-50';
const AREA =
  'w-full rounded border border-border bg-bg p-2 font-mono text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus';

interface Signed {
  certificate: string;
  valid_before: string;
}

/** Copy with its own status line ("Copied." or "Select it and copy it."). */
function useCopy() {
  const [note, setNote] = React.useState('');
  const copy = (text: string) => {
    const failed = () => setNote('Select it and copy it.');
    try {
      const p = navigator.clipboard?.writeText(text);
      if (!p) failed();
      else p.then(() => setNote('Copied.'), failed);
    } catch {
      failed();
    }
  };
  return { note, copy };
}

function Result({ signed, onDone }: { signed: Signed; onDone: () => void }) {
  const t = useHubTime();
  const ids = React.useId();
  const { note, copy } = useCopy();
  return (
    <div className="flex min-w-0 flex-col gap-3 text-sm">
      <p className="font-medium text-success-text">Signed. Valid until {t.date(signed.valid_before)}.</p>
      <p>
        Save it as <Mono className="break-all">{CERT_PATH}</Mono> and add to sshd_config:
      </p>
      <div className="flex min-w-0 items-start gap-2 rounded border border-border bg-surface-2 p-2">
        <Mono className="min-w-0 flex-1 break-all">{SSHD_LINE}</Mono>
        <Button type="button" variant="ghost" size="sm" onClick={() => copy(SSHD_LINE)} aria-label="Copy the sshd_config line">
          Copy
        </Button>
      </div>
      <div className="space-y-1">
        <Label htmlFor={`${ids}-cert`}>Certificate</Label>
        <textarea
          id={`${ids}-cert`}
          readOnly
          rows={4}
          spellCheck={false}
          autoComplete="off"
          value={signed.certificate}
          className={cn(AREA, 'resize-none break-all')}
        />
        <div className="flex justify-end">
          <Button type="button" variant="outline" size="sm" onClick={() => copy(signed.certificate)} aria-label="Copy the certificate">
            Copy
          </Button>
        </div>
      </div>
      <p role="status" className="text-xs text-text-muted">
        {note}
      </p>
      <div className="flex justify-end">
        <Button type="button" onClick={onDone}>
          Done
        </Button>
      </div>
    </div>
  );
}

export function SignHostKeySheet({ open, onOpenChange }: ActionSlotProps) {
  const wide = useMediaQuery('(min-width: 768px)');
  const groupsQ = useHostGroups({ enabled: open });
  const groups = groupsQ.data || [];
  const freshThen = useFreshThen();
  const qc = useQueryClient();
  const ids = React.useId();
  const [hg, setHg] = React.useState('');
  const [pub, setPub] = React.useState('');
  const [names, setNames] = React.useState('');
  const [status, setStatus] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [signed, setSigned] = React.useState<Signed | null>(null);
  const group = hg || groups[0]?.id || '';
  const canSign = !!group && !!pub.trim() && !busy;

  const reset = () => {
    setHg('');
    setPub('');
    setNames('');
    setStatus('');
    setError('');
    setBusy(false);
    setSigned(null);
  };
  const close = () => {
    reset();
    onOpenChange(false);
  };

  const submit = () => {
    const body = { host_group: group, public_key: pub.trim(), names: words(names) };
    if (!body.host_group || !body.public_key) return;
    setError('');
    setBusy(true);
    // No await before freshThen(): the popup opens inside the click.
    freshThen(
      (p) => api.POST('/api/ssh/host-certificates', { body: { ...body, ...p } }).then((r) => unwrap<Signed>(r)),
      { onStatus: setStatus }
    ).then(
      (a) => {
        void invalidateSSH(qc);
        setBusy(false);
        setStatus('');
        setSigned(a);
      },
      (err: unknown) => {
        void invalidateSSH(qc);
        setBusy(false);
        setStatus('');
        setError(err instanceof Error ? err.message : String(err));
      }
    );
  };

  return (
    <Sheet
      open={open}
      onOpenChange={(o) => {
        if (!o) reset();
        onOpenChange(o);
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={cn('flex flex-col gap-4 overflow-y-auto', wide ? 'w-full! sm:max-w-[560px]!' : 'h-dvh max-h-dvh')}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle>Sign a host key</SheetTitle>
          <SheetDescription>For an unmanaged host, so people&apos;s known_hosts trust it</SheetDescription>
        </SheetHeader>
        {signed ? (
          <Result signed={signed} onDone={close} />
        ) : (
          <>
            <form
              id={`${ids}-form`}
              className="flex min-w-0 flex-col gap-4"
              onSubmit={(e) => {
                e.preventDefault();
                // Enter or Sign the key: still freshThen() first, inside the event.
                if (canSign) submit();
              }}
            >
              <div className="space-y-1">
                <Label htmlFor={`${ids}-hg`}>Host group</Label>
                <select
                  id={`${ids}-hg`}
                  className={SELECT}
                  value={group}
                  onChange={(e) => setHg(e.target.value)}
                  style={{ minHeight: 'var(--pc-touch)' }}
                >
                  {groups.map((g) => (
                    <option key={g.id} value={g.id}>
                      {g.id}
                    </option>
                  ))}
                </select>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${ids}-pub`}>Public key</Label>
                <textarea
                  id={`${ids}-pub`}
                  rows={3}
                  placeholder="ssh-ed25519"
                  spellCheck={false}
                  autoComplete="off"
                  value={pub}
                  aria-describedby={`${ids}-pub-hint`}
                  onChange={(e) => setPub(e.target.value)}
                  className={cn(AREA, 'min-h-[70px] break-all')}
                />
                <p id={`${ids}-pub-hint`} className="text-xs text-text-muted">
                  The host&apos;s <Mono>/etc/ssh/ssh_host_ed25519_key.pub</Mono>.
                </p>
              </div>
              <div className="space-y-1">
                <Label htmlFor={`${ids}-names`}>Names</Label>
                <Input
                  id={`${ids}-names`}
                  className="font-mono"
                  placeholder="web-1.example.com"
                  autoComplete="off"
                  spellCheck={false}
                  value={names}
                  aria-describedby={`${ids}-names-hint`}
                  onChange={(e) => setNames(e.target.value)}
                />
                <p id={`${ids}-names-hint`} className="text-xs text-text-muted">
                  Comma separated.
                </p>
              </div>
            </form>
            <p className="flex items-start gap-2 text-sm text-text-muted" role="status">
              <Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              <span>{status || SIGN_FRESH}</span>
            </p>
            {error && (
              <p role="alert" className="break-words text-sm text-danger-text">
                {error}
              </p>
            )}
            <div className="mt-auto flex flex-wrap justify-end gap-2">
              <Button type="button" variant="outline" onClick={close}>
                Cancel
              </Button>
              <Button write type="submit" form={`${ids}-form`} disabled={!canSign}>
                <Lock className="h-4 w-4" aria-hidden="true" />
                Sign the key
              </Button>
            </div>
          </>
        )}
      </SheetContent>
    </Sheet>
  );
}
