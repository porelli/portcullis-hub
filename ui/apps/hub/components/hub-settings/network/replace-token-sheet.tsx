'use client';

/**
 * <ReplaceTokenSheet name current onClose> (was index.html's inline
 * data-token-row form; Network mockup, "Replace the DNS provider token"):
 * mounted while open. Its form carries data-token-row="<name>".
 *
 * "For <name>. The old token keeps working until the new one is saved.",
 * the provider select (the domain's current provider first, and chosen;
 * one the API doesn't list → the first, with "No DNS provider <p>: pick
 * one."),
 * <CredFields> with the first one focused, Cancel and Replace token. The
 * submit is the Add sheet's (Review Focus 1): required fields checked,
 * every credential input emptied, then api.POST
 * /api/domains/{name}/token from this plain handler. Done: "Token replaced
 * for <name>.", invalidateNetwork, closed; a refusal stays inline.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  Mono,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  toast,
  useCanWrite,
  useMediaQuery,
} from '@portcullis/ui';
import { invalidateNetwork, useDNSProviders } from '../../../lib/hub-settings/network/queries';
import { missingRequired } from '../../../lib/hub-settings/network/creds';
import { refusalOf } from '../../../lib/hub-settings/refusal';
import { CredFields, NO_PASSWORD_STORE } from './cred-fields';
import { ProviderSelect, requiredWords, sheetClass, useCredDraft } from './cred-form';

export function ReplaceTokenSheet({ name, current, onClose }: { name: string; current: string; onClose: () => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const providersQ = useDNSProviders();
  // The domain's provider first.
  const providers = React.useMemo(() => {
    const all = providersQ.data ?? [];
    return [...all.filter((p) => p.id === current), ...all.filter((p) => p.id !== current)];
  }, [providersQ.data, current]);
  const ids = React.useId();
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [missing, setMissing] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const firstCred = React.useRef<HTMLInputElement>(null);
  const focusCred = React.useRef(true);

  const [missingNote, setMissingNote] = React.useState('');
  // The domain's provider, or (when the API doesn't list it) the first, said inline.
  if (chosen === null && providers.length > 0) {
    setChosen(providers[0]!.id);
    if (providers[0]!.id !== current) setMissingNote(`No DNS provider ${current}: pick one.`);
  }
  const provider = providers.find((p) => p.id === chosen);
  const fields = React.useMemo(() => provider?.fields ?? [], [provider]);
  const creds = useCredDraft(fields);

  // The first credential has the focus once it is drawn (the old deep link's focus).
  React.useEffect(() => {
    if (focusCred.current && firstCred.current) {
      focusCred.current = false;
      firstCred.current.focus();
    }
  }, [fields]);

  const close = () => {
    creds.clear();
    onClose();
  };

  const submit = async () => {
    if (busy || !canWrite || !provider) return;
    const miss = missingRequired(creds.draft, fields);
    if (miss.length) {
      setMissing(requiredWords(miss));
      setError('');
      return;
    }
    setMissing('');
    setError('');
    const credentials = creds.take();
    setBusy(true);
    try {
      await unwrap(
        await api.POST('/api/domains/{name}/token', {
          params: { path: { name } },
          body: { provider: provider.id, credentials },
        })
      );
      toast.success(`Token replaced for ${name}.`);
      void invalidateNetwork(qc);
      onClose();
    } catch (err) {
      void invalidateNetwork(qc);
      setBusy(false);
      setError(refusalOf(err).text);
      firstCred.current?.focus();
    }
  };

  return (
    <Sheet
      open
      onOpenChange={(o) => {
        if (!o) close();
      }}
    >
      <SheetContent
        side={wide ? 'right' : 'bottom'}
        className={sheetClass(wide)}
        onOpenAutoFocus={(e) => e.preventDefault()}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle>Replace the DNS provider token</SheetTitle>
          <SheetDescription className="[overflow-wrap:anywhere]">{name}</SheetDescription>
        </SheetHeader>
        <form
          data-token-row={name}
          noValidate
          {...NO_PASSWORD_STORE}
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <p className="text-sm [overflow-wrap:anywhere]">
            For <Mono>{name}</Mono>. The old token keeps working until the new one is saved.
          </p>
          {providersQ.isError ? (
            <p role="alert" className="break-words text-sm text-danger-text">
              The DNS providers couldn&apos;t be loaded: {providersQ.error.message}
            </p>
          ) : null}
          {provider ? (
            <ProviderSelect
              id={`${ids}-provider`}
              providers={providers}
              value={provider.id}
              describedBy={missingNote ? `${ids}-missing-note` : undefined}
              onChange={(p) => {
                setChosen(p);
                setMissingNote('');
                creds.reset();
              }}
            />
          ) : null}
          {missingNote ? (
            <p id={`${ids}-missing-note`} role="status" className="text-sm text-warn-text [overflow-wrap:anywhere]">
              {missingNote}
            </p>
          ) : null}
          <div>
            {provider ? (
              <CredFields provider={provider.id} fields={fields} draft={creds.draft} onChange={creds.set} firstRef={firstCred} />
            ) : null}
          </div>
          {missing ? (
            <p role="alert" className="text-sm text-danger-text">
              {missing}
            </p>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-danger-text [overflow-wrap:anywhere]">
              {error}
            </p>
          ) : null}
          <div className="mt-auto flex flex-wrap justify-end gap-2">
            <Button type="button" variant="outline" onClick={close}>
              Cancel
            </Button>
            <Button write type="submit" disabled={busy || !provider}>
              Replace token
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
