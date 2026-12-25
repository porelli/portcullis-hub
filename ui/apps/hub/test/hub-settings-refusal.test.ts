import { describe, it, expect } from 'vitest';
import { ApiError } from '@portcullis/api';
import { FreshAuthError } from '@portcullis/ui';
import { isFreshNeeded, isInUse, isLastAdminMethod, refHref, refusalOf, shownRefusal } from '../lib/hub-settings/refusal';

function apiErr(message: string, status: number, kind?: string, field?: string, code?: string, by?: ApiError['by']) {
  const e = new ApiError(message, status, kind, field, code);
  if (by) e.by = by;
  return e;
}

describe('hub settings refusal', () => {
  it('kind, code and by', () => {
    const by = [
      { kind: 'instance', id: 'nextcloud-family' },
      { kind: 'template', id: 'strict' },
    ];
    const r = refusalOf(apiErr('the folder is in use', 409, 'in_use', 'folder', undefined, by));
    expect(r).toEqual({ kind: 'in_use', code: undefined, field: 'folder', by, text: 'the folder is in use', status: 409 });
    expect(isInUse(r)).toBe(true);
    expect(isFreshNeeded(r)).toBe(false);
    expect(isLastAdminMethod(r)).toBe(false);

    // in_use as a code (a validation answer's code) counts too.
    const c = refusalOf(apiErr('in use', 400, 'validation', undefined, 'in_use'));
    expect(isInUse(c)).toBe(true);
    expect(c.by).toEqual([]);

    const f = refusalOf(apiErr('A fresh sign-in is required.', 403, 'fresh_auth_required'));
    expect(isFreshNeeded(f)).toBe(true);
    expect(isInUse(f)).toBe(false);

    const l = refusalOf(apiErr('no administrator could sign in', 409, 'last_admin_method'));
    expect(isLastAdminMethod(l)).toBe(true);
    expect(isInUse(l)).toBe(false);

    // Anything else: its text (an Error's message), no parts.
    expect(refusalOf(new Error('boom'))).toEqual({ by: [], text: 'boom', status: 0 });
    expect(refusalOf('x')).toEqual({ by: [], text: 'x', status: 0 });
    const o = refusalOf(undefined);
    expect(isFreshNeeded(o) || isInUse(o) || isLastAdminMethod(o)).toBe(false);
  });

  it('refs become safe links', () => {
    // instance:a b can't occur after the client filter; ids are encoded anyway.
    expect(refHref({ kind: 'instance', id: 'nextcloud-family' })).toBe('/apps/instance/?id=nextcloud-family');
    expect(refHref({ kind: 'instance', id: 'a b&c' })).toBe('/apps/instance/?id=a%20b%26c');
    expect(refHref({ kind: 'template', id: 'strict' })).toBe('/settings/?section=signin&template=strict');
    expect(refHref({ kind: 'folder', id: 'photos' })).toBe('/settings/?section=storage&folder=photos');
    expect(refHref({ kind: 'domain', id: 'example.org' })).toBe('/settings/?section=network&domain=example.org');
    expect(refHref({ kind: 'server', id: 'pc-2' })).toBe('/settings/?section=servers&server=pc-2');
    expect(refHref({ kind: 'provider', id: 'anthropic' })).toBe('/settings/?section=ai&provider=anthropic');
    expect(refHref({ kind: 'core_page', id: 'people' })).toBe('/settings/?section=signin#core-pages');
    // The Access page's SSH sub-sections (?section=ssh&sub=…).
    expect(refHref({ kind: 'grant', id: 'g1' })).toBe('/access/?section=ssh&sub=grants');
    expect(refHref({ kind: 'host', id: 'web-1' })).toBe('/access/?section=ssh&sub=hosts');
    // An unknown kind: no link.
    expect(refHref({ kind: 'bogus', id: 'x' })).toBeUndefined();
    expect(refHref({ kind: '__proto__', id: 'x' })).toBeUndefined();
    expect(refHref({ kind: 'toString', id: 'x' })).toBeUndefined();
  });

  it('shownRefusal: a cancelled sign-in shows nothing', () => {
    expect(shownRefusal(new FreshAuthError('cancelled', ''))).toBeNull();
    // Only the cancelled reason, never an empty text, means "show nothing".
    expect(shownRefusal(new Error(''))).toEqual({ by: [], text: '', status: 0 });
    expect(shownRefusal(new FreshAuthError('blocked', 'Allow pop-ups.'))).toEqual({ by: [], text: 'Allow pop-ups.', status: 0 });
    expect(shownRefusal(new Error('boom'))).toEqual({ by: [], text: 'boom', status: 0 });
    expect(shownRefusal(apiErr('in use', 409, 'in_use'))!.kind).toBe('in_use');
  });
});
