/**
 * A Settings write's refusal in parts (contract §5.1): the UI branches only
 * on kind, code and by, never on the text. refHref turns an in_use ref
 * into a link to what uses the resource; an unknown kind gets none.
 */
import { ApiError, type InUseRef } from '@portcullis/api';
import { FreshAuthError } from '@portcullis/ui';

export type Refusal = {
  kind?: string;
  code?: string;
  field?: string;
  by: InUseRef[];
  text: string;
  status: number;
};

/** An ApiError → its parts; any other Error → its message; anything else → its text; status 0. */
export function refusalOf(err: unknown): Refusal {
  if (err instanceof ApiError) {
    return { kind: err.kind, code: err.code, field: err.field, by: err.by ?? [], text: err.message, status: err.status };
  }
  return { by: [], text: err instanceof Error ? err.message : String(err), status: 0 };
}

/**
 * What a failed write shows inline: null for a cancelled fresh sign-in
 * (Plan 1's FreshAuthError, reason 'cancelled': the admin closed it, so
 * nothing shows and the draft stays), else refusalOf(err).
 */
export function shownRefusal(err: unknown): Refusal | null {
  if (err instanceof FreshAuthError && err.reason === 'cancelled') return null;
  return refusalOf(err);
}

export const isFreshNeeded = (r: Refusal): boolean => r.kind === 'fresh_auth_required';

export const isInUse = (r: Refusal): boolean => r.kind === 'in_use' || r.code === 'in_use';

export const isLastAdminMethod = (r: Refusal): boolean => r.kind === 'last_admin_method' || r.code === 'last_admin_method';

const enc = encodeURIComponent;

/** Where each kind of user lives; grant and host are the Access page's SSH sub-sections (no per-item parameter there). */
const REF_HREF: Readonly<Record<string, (id: string) => string>> = {
  instance: (id) => `/apps/instance/?id=${enc(id)}`,
  template: (id) => `/settings/?section=signin&template=${enc(id)}`,
  folder: (id) => `/settings/?section=storage&folder=${enc(id)}`,
  domain: (id) => `/settings/?section=network&domain=${enc(id)}`,
  server: (id) => `/settings/?section=servers&server=${enc(id)}`,
  provider: (id) => `/settings/?section=ai&provider=${enc(id)}`,
  grant: () => '/access/?section=ssh&sub=grants',
  host: () => '/access/?section=ssh&sub=hosts',
  core_page: () => '/settings/?section=signin#core-pages',
};

export function refHref(ref: InUseRef): string | undefined {
  if (!Object.prototype.hasOwnProperty.call(REF_HREF, ref.kind)) return undefined;
  return REF_HREF[ref.kind]?.(ref.id);
}
