'use client';

/**
 * <OnceDialog>: a secret shown once (the old openDownload / the mail
 * password's dialog; the mockup's dl_dlg and mail_shown).
 *
 *   browser_cert: Download <file> (a blob: link to the .p12) and its
 *     password with Copy; "I’ve saved both".
 *   mail: the password with Copy, the settings, and Download for iPhone,
 *     iPad or Mac (mail.mobileconfig) when the answer has one; Done.
 *
 * The secret lives only here: the password in this dialog's state, the
 * file's bytes in a ref (never the query cache, storage, the URL or a
 * log). Each download click revokes its URL right after the click and
 * arms a new one. Escape (and the ×) ask before closing; a click outside
 * does nothing. Closing (Done, the confirm's Close, pagehide, unmount)
 * drops the password, zeroes the bytes, revokes every URL and calls
 * onClosed, which unmounts the dialog.
 */
import * as React from 'react';
import { Copy, Download } from 'lucide-react';
import type { BrowserCertAnswer, CreatedMailPasswordAnswer } from '@portcullis/api';
import {
  Button,
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  PD_DIALOG_CLOSE,
  PD_DIALOG_TITLE_ID,
  confirm,
  useDay,
} from '@portcullis/ui';
import { safeFilename } from '../../../lib/signin/self';

export type OnceAnswer =
  | { kind: 'browser_cert'; answer: BrowserCertAnswer }
  | { kind: 'mail'; answer: CreatedMailPasswordAnswer; settings: string };

export type OnceDialogProps = OnceAnswer & { onClosed: () => void };

export const COPY_WORDS = {
  ok: 'Password copied.',
  failed: 'Copy failed: select the password and copy it.',
  none: 'Copy isn’t available here: select the password and copy it.',
} as const;

export const ESC_TITLE = 'The password won’t be shown again: close?';
export const ESC_BODY =
  'Pressing Escape doesn’t close this silently. Close only if you saved the file and its password.';

const MAIL_FILE = 'mail.mobileconfig';

/** The bytes of a base64 answer field (null when empty or unreadable). */
export function b64Bytes(b64: string | null | undefined): Uint8Array | null {
  const s = String(b64 ?? '');
  if (!s) return null;
  try {
    const bin = atob(s);
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  } catch {
    return null;
  }
}

export function OnceDialog(props: OnceDialogProps) {
  const { kind, onClosed } = props;
  const day = useDay();
  const mail = kind === 'mail';
  const filename = mail ? MAIL_FILE : safeFilename(props.answer.filename);
  const type = mail ? 'application/x-apple-aspen-config' : 'application/x-pkcs12';
  const until = !mail && props.answer.certificate?.not_after ? day(props.answer.certificate.not_after) : '';

  const [secret, setSecret] = React.useState<string | null>(() => String(props.answer.password || ''));
  // The file's bytes, decoded once: a box held in state, zeroed on close.
  const [bytes] = React.useState<{ current: Uint8Array | null }>(() => ({
    current: b64Bytes(mail ? props.answer.mobileconfig_b64 : props.answer.p12),
  }));
  const [href, setHref] = React.useState<string | undefined>(undefined);
  const urls = React.useRef<string[]>([]);
  const [status, setStatus] = React.useState('');
  const closed = React.useRef(false);
  const onClosedRef = React.useRef(onClosed);
  React.useLayoutEffect(() => {
    onClosedRef.current = onClosed;
  }, [onClosed]);

  const arm = React.useCallback(() => {
    const b = bytes.current;
    if (!b) {
      setHref(undefined);
      return;
    }
    const u = URL.createObjectURL(new Blob([b as BlobPart], { type }));
    urls.current.push(u);
    setHref(u);
  }, [type, bytes]);

  const revokeAll = React.useCallback(() => {
    for (const u of urls.current) URL.revokeObjectURL(u);
    urls.current = [];
  }, []);

  const drop = React.useCallback(() => {
    if (closed.current) return;
    closed.current = true;
    setSecret(null);
    if (bytes.current) bytes.current.fill(0);
    revokeAll();
    setHref(undefined);
    onClosedRef.current();
  }, [bytes, revokeAll]);

  // Arm the first URL; pagehide and unmount drop everything. StrictMode's
  // test unmount is followed at once by a mount: the drop waits a tick and
  // that mount calls it off.
  const unmounting = React.useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  React.useEffect(() => {
    clearTimeout(unmounting.current);
    unmounting.current = undefined;
    if (!closed.current && !urls.current.length) arm();
    window.addEventListener('pagehide', drop);
    return () => {
      window.removeEventListener('pagehide', drop);
      unmounting.current = setTimeout(drop, 0);
    };
  }, [arm, drop]);

  const downloaded = () => {
    // The browser has taken the URL for this download: revoke it right
    // after the click and arm a new one, should it be needed again.
    setTimeout(() => {
      if (closed.current) return;
      revokeAll();
      arm();
      setStatus(
        mail
          ? `Downloaded ${filename}: open it to install the account.`
          : `Downloaded ${filename}: install it, then keep the password with it.`
      );
    }, 0);
  };

  const copy = () => {
    if (!secret || typeof navigator === 'undefined' || !navigator.clipboard) {
      setStatus(COPY_WORDS.none);
      return;
    }
    navigator.clipboard.writeText(secret).then(
      () => setStatus(COPY_WORDS.ok),
      () => setStatus(COPY_WORDS.failed)
    );
  };

  const ask = () =>
    void confirm({
      title: ESC_TITLE,
      body: <p>{ESC_BODY}</p>,
      cancelLabel: 'Keep it open',
      confirmLabel: 'Close',
      danger: true,
    }).then((yes) => {
      if (yes) drop();
    });

  const title = mail ? 'Your new mail password' : 'Your new browser certificate';
  const dl = (cls: 'default' | 'outline', label: string) => (
    <Button asChild variant={cls} size={mail ? 'sm' : undefined}>
      <a data-msi-dl="" href={href} download={filename} onClick={downloaded}>
        <Download className="size-4" aria-hidden="true" />
        {label}
      </a>
    </Button>
  );
  const code = (
    <code
      {...(mail ? { 'data-msi-mailsecret': '' } : { 'data-msi-pw': '' })}
      className="rounded-md border border-border bg-surface-2 px-2.5 py-1.5 font-mono text-sm break-all select-all"
    >
      {secret ?? ''}
    </code>
  );
  const copyBtn = (
    <Button type="button" variant="outline" size="sm" data-msi-dlg="copy" onClick={copy}>
      <Copy className="size-4" aria-hidden="true" />
      Copy
    </Button>
  );

  return (
    <Dialog open={secret !== null} onOpenChange={(o) => !o && ask()}>
      <DialogContent
        closeProps={PD_DIALOG_CLOSE}
        aria-describedby="msi-once-note"
        className="msi-dl-dialog max-w-xl"
        onEscapeKeyDown={(e) => {
          e.preventDefault();
          ask();
        }}
        onInteractOutside={(e) => e.preventDefault()}
      >
        <DialogTitle id={PD_DIALOG_TITLE_ID}>{title}</DialogTitle>
        {mail ? (
          <>
            <div className="space-y-1">
              <p className="text-sm font-medium">Password</p>
              <div className="flex flex-wrap items-center gap-2">
                {code}
                {copyBtn}
              </div>
            </div>
            <DialogDescription id="msi-once-note" className="text-sm text-text">
              <b>This password is shown only now.</b> Type it into your mail app with these settings: {props.settings}.
            </DialogDescription>
            {href && (
              <div className="flex flex-wrap items-center gap-2">
                {dl('outline', 'Download for iPhone, iPad or Mac')}
                <span className="text-sm text-text-muted">a profile that sets up the account with this password</span>
              </div>
            )}
          </>
        ) : (
          <>
            <div>{dl('default', `Download ${filename}`)}</div>
            <div className="space-y-1">
              <p className="text-sm font-medium">Its password</p>
              <div className="flex flex-wrap items-center gap-2">
                {code}
                {copyBtn}
              </div>
            </div>
            <DialogDescription id="msi-once-note" className="text-sm text-text">
              <b>This password is shown only now.</b> Your browser or computer asks for it when you open the file to
              install the certificate. The file can’t be downloaded again later: if you lose it, revoke this certificate
              and create a new one.{until && ` It works until ${until}.`}
            </DialogDescription>
          </>
        )}
        <p data-msi-dlg-status="" role="status" className="min-h-5 text-sm text-text-muted">
          {status}
        </p>
        <div className="flex justify-end">
          <Button type="button" data-msi-dlg="done" onClick={drop}>
            {mail ? 'Done' : 'I’ve saved both'}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
