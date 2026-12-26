'use client';

/**
 * /setup/'s admin branch (the old Setup tab, directory.js renderSetup; the
 * mockup's setup_page): the service-account note, the Fields card and the
 * Permissions card, from the shared directory read. Roles only choose what
 * to draw: every write route keeps its admin check on the server.
 */
import { Info } from 'lucide-react';
import { Mono, type AnyDirectoryView } from '@portcullis/ui';
import type { DirField } from '../../lib/setup/fields';
import { TOUCH } from '../../lib/classes';
import { DirectoryGate } from '../org/directory-gate';
import { FieldsCard } from './fields-card';
import { PermsCard } from './perms-card';

function Setup({ dir }: { dir: AnyDirectoryView }) {
  return (
    <>
      {dir.service_user ? (
        <p className="pd-service-account flex items-start gap-2 rounded border border-border bg-surface-2 px-3 py-2 text-sm">
          <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="min-w-0 [overflow-wrap:anywhere]">
            Service account: <Mono>{dir.service_user}</Mono> — used by the Hub to manage users and groups; it can’t sign
            in.
          </span>
        </p>
      ) : null}
      {dir.fields_error ? (
        <p role="alert" className="text-sm text-warn-text [overflow-wrap:anywhere]">
          Custom fields unavailable: {dir.fields_error}
        </p>
      ) : null}
      <FieldsCard fields={(dir.fields || []) as DirField[]} />
      <PermsCard groups={dir.groups || []} permissions={dir.permissions || {}} />
    </>
  );
}

export function SetupPage() {
  return (
    <>
      <header className="space-y-1">
        <h1 className="text-xl font-semibold">Setup</h1>
        <p className="text-sm text-text-muted">Fields that describe people, and the permissions delegated to groups</p>
      </header>
      <nav aria-label="On this page" className="jump flex flex-wrap gap-1 text-sm">
        <a
          href="#pd-fields"
          className="inline-flex items-center rounded px-2 text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          style={TOUCH}
        >
          Fields
        </a>
        <a
          href="#pd-perms"
          className="inline-flex items-center rounded px-2 text-text-muted hover:text-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
          style={TOUCH}
        >
          Permissions
        </a>
      </nav>
      <DirectoryGate>{(dir) => <Setup dir={dir} />}</DirectoryGate>
    </>
  );
}
