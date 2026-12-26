'use client';

/**
 * <PEMPanel>: an issued YubiKey certificate (the old pemPanelHtml; the
 * mockup's issue_sheet done): who, serial and until; the PEM (read-only);
 * Download client.crt through a Blob URL revoked right after the click;
 * then the import command with Copy. The PEM lives only in the caller's
 * state (the sheet drops it on close).
 */
import * as React from 'react';
import { Download } from 'lucide-react';
import { Button, Label, Mono, useDay } from '@portcullis/ui';
import { CopyLine } from './copy-line';

export interface IssuedCert {
  serial: string;
  not_after: string;
  certificate: string;
}

export const IMPORT_CMD = 'ykman piv certificates import 9a /tmp/client.crt';

export function downloadPEM(pem: string): void {
  const url = URL.createObjectURL(new Blob([pem], { type: 'application/x-pem-file' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = 'client.crt';
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
}

export function PEMPanel({ res, who }: { res: IssuedCert; who: string }) {
  const day = useDay();
  return (
    <div className="msi-done space-y-3">
      <p role="status" className="rounded-md border border-border bg-surface-2 p-3 text-sm">
        {who} · serial <Mono>{res.serial}</Mono>, until {day(res.not_after)}.
      </p>
      <div className="space-y-1">
        <Label htmlFor="msi-pem">
          Certificate (PEM): save as <code>/tmp/client.crt</code>
        </Label>
        <textarea
          id="msi-pem"
          readOnly
          rows={6}
          data-msi-pem=""
          value={res.certificate || ''}
          className="w-full rounded-md border border-border bg-surface px-3 py-2 font-mono text-xs"
        />
      </div>
      <Button
        type="button"
        variant="outline"
        data-msi-act="pem-download"
        onClick={() => downloadPEM(res.certificate || '')}
      >
        <Download className="size-4" aria-hidden="true" />
        Download client.crt
      </Button>
      <p className="text-sm">Then import it into the YubiKey:</p>
      <ul>
        <CopyLine text={IMPORT_CMD} />
      </ul>
    </div>
  );
}
