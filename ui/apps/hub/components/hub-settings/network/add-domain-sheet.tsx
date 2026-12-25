'use client';

/**
 * <AddDomainSheet init? onClose> (was index.html's inline #domain-add-form;
 * Network mockup, "Add a domain"): mounted while open, so closing it drops
 * everything typed.
 *
 * - "Domain or subdomain" (#domain-name), "DNS provider" (the providers of
 *   GET /api/domains/providers; a new one resets the draft to its fields),
 *   #domain-creds with <CredFields>, then Cancel and Add domain.
 * - init (the ?add=&provider= deep link): the name filled, the provider
 *   chosen when the API has it (else the first, with "No DNS provider <p>:
 *   pick one."), the drawn info note and the first credential focused.
 * - Submit (Review Focus 1): a missing name or required field is said
 *   inline and nothing is sent; otherwise take() empties every credential
 *   input first, then api.POST /api/domains from this plain handler (never
 *   a useMutation). Done: the toast, invalidateNetwork, closed. A refusal
 *   keeps the sheet with the name and provider, the credentials empty, the
 *   first one focused and the refusal inline.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { api, unwrap } from '@portcullis/api';
import {
  Button,
  Input,
  Label,
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
  toast,
  useCanWrite,
  useMediaQuery,
  useSession,
} from '@portcullis/ui';
import { invalidateNetwork, useDNSProviders } from '../../../lib/hub-settings/network/queries';
import { missingRequired } from '../../../lib/hub-settings/network/creds';
import { refusalOf } from '../../../lib/hub-settings/refusal';
import { CredFields, NO_PASSWORD_STORE } from './cred-fields';
import { ProviderSelect, requiredWords, sheetClass, useCredDraft } from './cred-form';

export const FROM_LINK =
  "Opened from your AI assistant's link: the domain and provider are filled in. Type the token here; it never goes through the assistant.";

export type AddInit = { name?: string; provider?: string | null; fromLink?: boolean };

export function AddDomainSheet({ init, onClose }: { init?: AddInit; onClose: () => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { domain: main } = useSession();
  const canWrite = useCanWrite();
  const qc = useQueryClient();
  const providersQ = useDNSProviders();
  const providers = React.useMemo(() => providersQ.data ?? [], [providersQ.data]);
  const ids = React.useId();
  const [name, setName] = React.useState(init?.name ?? '');
  const [chosen, setChosen] = React.useState<string | null>(null);
  const [linkNote, setLinkNote] = React.useState('');
  const [missing, setMissing] = React.useState('');
  const [error, setError] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const firstCred = React.useRef<HTMLInputElement>(null);
  const focusCred = React.useRef(!!init?.fromLink);

  // The provider: once the list is read, the link's when it is there, else the first.
  if (chosen === null && providers.length > 0) {
    const want = init?.provider;
    const hit = want ? providers.find((p) => p.id === want) : undefined;
    setChosen(hit ? hit.id : providers[0]!.id);
    if (want && !hit) setLinkNote(`No DNS provider ${want}: pick one.`);
  }
  const provider = providers.find((p) => p.id === chosen);
  const fields = React.useMemo(() => provider?.fields ?? [], [provider]);
  const creds = useCredDraft(fields);

  // The deep link focuses the first credential once its field is drawn.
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
    const n = name.trim();
    if (!n) {
      setMissing('Domain or subdomain is required.');
      setError('');
      return;
    }
    const miss = missingRequired(creds.draft, fields);
    if (miss.length) {
      setMissing(requiredWords(miss));
      setError('');
      return;
    }
    setMissing('');
    setError('');
    // Every credential input is '' from here on, whatever the answer.
    const credentials = creds.take();
    setBusy(true);
    try {
      await unwrap(await api.POST('/api/domains', { body: { name: n, provider: provider.id, credentials } }));
      toast.success(`Adding ${n}: its records and website certificate (HTTPS) are being set up.`);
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
        onOpenAutoFocus={(e) => {
          // The deep link's focus is the first credential (once drawn).
          if (init?.fromLink) e.preventDefault();
        }}
      >
        <SheetHeader className="pr-10 text-left">
          <SheetTitle>Add a domain</SheetTitle>
          <SheetDescription>Settings → Network → Domains</SheetDescription>
        </SheetHeader>
        {init?.fromLink ? (
          <p role="note" className="flex items-start gap-2 rounded border border-border bg-surface-2 px-3 py-2 text-sm">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{FROM_LINK}</span>
          </p>
        ) : null}
        <form
          id="domain-add-form"
          noValidate
          {...NO_PASSWORD_STORE}
          className="flex min-w-0 flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void submit();
          }}
        >
          <div className="space-y-1">
            <Label htmlFor="domain-name">Domain or subdomain</Label>
            <Input
              id="domain-name"
              required
              autoComplete="off"
              spellCheck={false}
              placeholder="team-b.example.org"
              value={name}
              aria-describedby={`${ids}-name-hint`}
              onChange={(e) => setName(e.target.value)}
            />
            <p id={`${ids}-name-hint`} className="text-xs text-text-muted">
              For example team-b.example.org or team-a.{main}.
            </p>
          </div>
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
              describedBy={linkNote ? `${ids}-link-note` : undefined}
              onChange={(p) => {
                setChosen(p);
                setLinkNote('');
                creds.reset();
              }}
            />
          ) : null}
          {linkNote ? (
            <p id={`${ids}-link-note`} role="status" className="text-sm text-warn-text">
              {linkNote}
            </p>
          ) : null}
          <div id="domain-creds">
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
              Add domain
            </Button>
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
