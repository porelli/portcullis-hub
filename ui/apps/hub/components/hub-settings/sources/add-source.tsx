'use client';

/**
 * <AddSource> (was index.html addSource): "Add a template repository",
 * Name (#source-name) and Git URL (#source-url), Add (data-src-add, a
 * write) and the manifest.yaml / compose.yml line.
 *
 *   - An empty field: "Name and URL are required." inline, nothing sent. A
 *     NAME_RE / URL_RE miss shows its words under the field, nothing sent
 *     (hints only: the Hub stays the judge).
 *   - Add POSTs /api/sources/add {name, url} (trimmed); while it runs (a
 *     clone) Add is busy ("Adding…"). Success: the toast `Source "<name>"
 *     added` (never the URL) and both fields emptied. A refusal shows under
 *     the form and keeps both values. Either way, sourcesChanged.
 *
 * The typed Git URL is a secret (it may be https://user:token@…): it lives
 * only in this component's state. No useMutation (TanStack keeps a
 * mutation's variables in its MutationCache): the handler calls the API
 * itself. The inputs have no name (a form submitted without script sends
 * nothing), the URL field is autocomplete="off" and spellCheck off, and the
 * URL is emptied after a successful Add, on pagehide and on unmount.
 * While impersonating Name, Git URL and Add are off with READ_ONLY_REASON
 * (said once, every one of them described by it) and Enter sends nothing.
 */
import * as React from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api, unwrap } from '@portcullis/api';
import { Button, Input, Label, Mono, READ_ONLY_REASON, ReadOnlyReasonScope, toast, useCanWrite } from '@portcullis/ui';
import { NAME_HINT, NAME_RE, URL_HINT, URL_RE } from '../../../lib/hub-settings/sources/model';
import { sourcesChanged } from '../../../lib/hub-settings/sources/queries';
import { refusalOf } from '../../../lib/hub-settings/refusal';

export const REQUIRED = 'Name and URL are required.';

export function AddSource() {
  const qc = useQueryClient();
  const canWrite = useCanWrite();
  const readOnly = !canWrite;
  const reasonId = React.useId();
  const [name, setName] = React.useState('');
  const [url, setUrl] = React.useState('');
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);
  const [hints, setHints] = React.useState<{ name?: boolean; url?: boolean }>({});
  const mounted = React.useRef(true);
  const inFlight = React.useRef(false);

  // The URL never outlives the page or the form.
  React.useEffect(() => {
    mounted.current = true;
    const forget = () => setUrl('');
    window.addEventListener('pagehide', forget);
    return () => {
      mounted.current = false;
      window.removeEventListener('pagehide', forget);
      setUrl('');
    };
  }, []);

  async function add(e: React.FormEvent) {
    e.preventDefault();
    // A ref, not the busy state: two submits in one tick see the same closure and would start two clones.
    if (inFlight.current || !canWrite) return;
    const n = name.trim();
    const u = url.trim();
    if (!n || !u) {
      setHints({});
      setError(REQUIRED);
      return;
    }
    const bad = { name: !NAME_RE.test(n), url: !URL_RE.test(u) };
    if (bad.name || bad.url) {
      setError(null);
      setHints(bad);
      return;
    }
    setHints({});
    setError(null);
    inFlight.current = true;
    setBusy(true);
    try {
      await unwrap(await api.POST('/api/sources/add', { body: { name: n, url: u } }));
      toast.success(`Source "${n}" added`);
      if (mounted.current) {
        setName('');
        setUrl('');
      }
    } catch (err) {
      if (mounted.current) setError(refusalOf(err).text);
    } finally {
      inFlight.current = false;
      if (mounted.current) setBusy(false);
      void sourcesChanged(qc);
    }
  }

  /** A field's description: its hint when shown, and the read-only reason while impersonating. */
  const describedBy = (hint: string | false | undefined) => [hint, readOnly && reasonId].filter(Boolean).join(' ') || undefined;

  const form = (
    <form noValidate onSubmit={(e) => void add(e)} className="space-y-2" aria-labelledby="source-add-title">
      <h3 id="source-add-title" className="text-sm font-semibold">
        Add a template repository
      </h3>
      <div className="flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-[1_1_200px] space-y-1">
          <Label htmlFor="source-name">Name</Label>
          <Input
            id="source-name"
            value={name}
            placeholder="my-templates"
            autoComplete="off"
            spellCheck={false}
            disabled={readOnly}
            aria-invalid={hints.name ? true : undefined}
            aria-describedby={describedBy(hints.name && 'source-name-hint')}
            onChange={(e) => {
              setName(e.target.value);
              setHints((h) => ({ ...h, name: false }));
            }}
          />
          {hints.name ? (
            <p id="source-name-hint" className="text-xs text-danger-text">
              {NAME_HINT}
            </p>
          ) : null}
        </div>
        <div className="min-w-0 flex-[3_1_360px] space-y-1">
          <Label htmlFor="source-url">Git URL</Label>
          <Input
            id="source-url"
            value={url}
            placeholder="https://github.com/user/portcullis-templates.git"
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="off"
            autoCorrect="off"
            data-1p-ignore=""
            data-lpignore="true"
            disabled={readOnly}
            aria-invalid={hints.url ? true : undefined}
            aria-describedby={describedBy(hints.url && 'source-url-hint')}
            onChange={(e) => {
              setUrl(e.target.value);
              setHints((h) => ({ ...h, url: false }));
            }}
          />
          {hints.url ? (
            <p id="source-url-hint" className="text-xs text-danger-text">
              {URL_HINT}
            </p>
          ) : null}
        </div>
        <div className="space-y-1">
          {/* Lines the button up with the inputs, under their labels. */}
          <span aria-hidden="true" className="block text-sm leading-none">
            &nbsp;
          </span>
          <Button type="submit" write data-src-add="" disabled={busy} aria-busy={busy || undefined}>
            {busy ? 'Adding…' : 'Add'}
          </Button>
        </div>
      </div>
      {readOnly ? (
        <p id={reasonId} className="text-xs text-text-muted">
          {READ_ONLY_REASON}
        </p>
      ) : null}
      {error ? (
        <p role="alert" data-src-add-error="" className="text-sm text-danger-text [overflow-wrap:anywhere]">
          {error}
        </p>
      ) : null}
      <p className="text-xs text-text-muted">
        Each template directory needs a <Mono>manifest.yaml</Mono> and a <Mono>compose.yml</Mono>.
      </p>
    </form>
  );
  // While impersonating, Add points at the form's one reason line.
  return readOnly ? <ReadOnlyReasonScope id={reasonId}>{form}</ReadOnlyReasonScope> : form;
}
