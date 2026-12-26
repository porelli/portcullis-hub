'use client';

/**
 * <CertList>: a certificate method's certificates, newest first (the old
 * certList): the serial, "from … until …" and the tag; Revoke… on a live
 * one when onRevoke is given, behind a confirm (Cancel focused, a red
 * Revoke) that calls onRevoke inside its approve.
 */
import * as React from 'react';
import { Badge, Button, Mono, confirm, useDay } from '@portcullis/ui';
import { certTag, certsOf, type Mode, type SignInView } from '../../lib/signin/methods';

export interface CertListProps {
  view: Pick<SignInView, 'certificates'>;
  /** 'browser' | 'yubikey'. */
  kind: string;
  mode: Mode;
  /** The person's name (person mode: "Revoke bob's …"). */
  user?: string;
  onRevoke?: (serial: string) => Promise<void>;
}

export function CertList({ view, kind, mode, user, onRevoke }: CertListProps) {
  const day = useDay();
  const certs = certsOf(view, kind);
  if (!certs.length) return null;
  const who = mode === 'person' ? `${user}’s` : 'your';
  const what = kind === 'yubikey' ? 'YubiKey certificate' : 'browser certificate';
  const ask = (serial: string) =>
    void confirm({
      title: `Revoke ${who} ${what} ${serial}?`,
      body: <p>It stops working within a minute and can’t be used again.</p>,
      confirmLabel: 'Revoke',
      danger: true,
      onApprove: () => onRevoke!(serial),
    });
  return (
    <ul className="msi-certs mt-2 space-y-1 text-sm">
      {certs.map((c) => {
        const tag = certTag(c);
        const from = c.not_before ? day(c.not_before) : '';
        return (
          <li key={c.serial} data-msi-cert={c.serial} className="flex min-w-0 flex-wrap items-center gap-2">
            <Mono className="msi-serial break-all">{c.serial}</Mono>
            <span className="text-text-muted">{(from ? `from ${from} ` : '') + `until ${day(c.not_after)}`}</span>
            <Badge variant={tag.tone}>{tag.word}</Badge>
            {onRevoke && c.status !== 'revoked' && c.status !== 'expired' && (
              <Button
                type="button"
                variant="outline"
                size="sm"
                write
                data-msi-act="revoke"
                data-serial={c.serial}
                data-kind={kind}
                onClick={() => ask(c.serial)}
                aria-label={`Revoke ${c.serial}…`}
              >
                Revoke…
              </Button>
            )}
          </li>
        );
      })}
    </ul>
  );
}
