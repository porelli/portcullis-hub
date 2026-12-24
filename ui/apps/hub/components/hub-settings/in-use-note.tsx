'use client';

/**
 * <InUseNote refusal>: an in_use refusal inline (role="alert"): its text,
 * then "Used by:" and one item per ref in refusal.by. A ref is a link
 * (refHref) only when its kind and id pass the API's own ref pattern and
 * the link's path is a Hub route (ROUTE_PATHS.hub); anything else is its
 * id as <Mono> text (Review Focus 3: a hostile id is only ever text). No
 * refs (by empty or missing): just the text.
 */
import type { InUseRef } from '@portcullis/api';
import { Mono } from '@portcullis/ui';
import { ROUTE_PATHS } from '@portcullis/routes';
import { refHref, type Refusal } from '../../lib/hub-settings/refusal';

/** The ref pattern packages/api's parseBy keeps (contract §5.1). */
const REF_KIND = /^[a-z_]{1,20}$/;
const REF_ID = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;

/** What each kind of user is called ("App nextcloud"). */
const KIND_WORDS: Readonly<Record<string, string>> = {
  instance: 'App',
  template: 'Sign-in template',
  folder: 'Shared folder',
  domain: 'Domain',
  server: 'Server',
  provider: 'Model provider',
  grant: 'SSH grant',
  host: 'SSH host',
  core_page: 'Core page',
};

const kindWord = (kind: string): string =>
  Object.prototype.hasOwnProperty.call(KIND_WORDS, kind) ? KIND_WORDS[kind]! : '';

/** The ref's link, or undefined: a valid ref on a known Hub route only. */
function linkOf(ref: InUseRef): string | undefined {
  if (typeof ref.kind !== 'string' || typeof ref.id !== 'string') return undefined;
  if (!REF_KIND.test(ref.kind) || !REF_ID.test(ref.id)) return undefined;
  const href = refHref(ref);
  if (!href) return undefined;
  const path = href.split(/[?#]/, 1)[0]!;
  return ROUTE_PATHS.hub.includes(path) ? href : undefined;
}

function RefItem({ r }: { r: InUseRef }) {
  const word = kindWord(String(r.kind));
  const id = <Mono>{String(r.id)}</Mono>;
  const href = linkOf(r);
  const label = word ? (
    <>
      {word} {id}
    </>
  ) : (
    id
  );
  return <li>{href ? <a href={href} className="text-accent underline-offset-2 hover:underline">{label}</a> : label}</li>;
}

export function InUseNote({ refusal }: { refusal: Refusal }) {
  const by = refusal.by ?? [];
  return (
    <div role="alert" data-in-use="" className="space-y-1 text-sm text-danger-text">
      <p>{refusal.text}</p>
      {by.length > 0 && (
        <>
          <p>Used by:</p>
          <ul className="list-disc space-y-1 pl-5">
            {by.map((r, i) => (
              <RefItem key={`${i}:${String(r.kind)}:${String(r.id)}`} r={r} />
            ))}
          </ul>
        </>
      )}
    </div>
  );
}
