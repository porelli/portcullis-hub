import { describe, it, expect } from 'vitest';
import { ApiError } from '@portcullis/api';
import { initDraft } from '../lib/settings/draft';
import { addRecord } from '../lib/settings/records';
import { barError, errorLabel, fieldKey, PICK_KEY, PUBLIC_KEY, SIGNIN_KEY, portKey, refusalText } from '../lib/settings/errors';
import { sambaPanel } from './fixtures/settings';

const err = (field: string | undefined, status = 400, msg = 'refused') => new ApiError(msg, status, undefined, field, 'invalid');

describe('settings refusals by field', () => {
  it('fieldKey maps each grammar form', () => {
    const d = initDraft(structuredClone(sambaPanel));
    const [adults, , guests] = d.groups.quota!;
    // settings.<key>: the option.
    expect(fieldKey(err('settings.workgroup'), d)).toBe('workgroup');
    expect(fieldKey(err('settings.workgroup'))).toBe('workgroup');
    // settings.<key>.group.<g>: that row (the directory's name in any case).
    expect(fieldKey(err('settings.quota.group.guests'), d)).toBe('quota\u0000' + guests!.uid);
    expect(fieldKey(err('settings.quota.group.FAMILY_ADULTS'), d)).toBe('quota\u0000' + adults!.uid);
    expect(fieldKey(err('settings.tm_quota.group.family_adults'), d)).toBe('tm_quota\u0000' + d.groups.tm_quota![0]!.uid);
    // A group with no row (or no draft to look in): the option.
    expect(fieldKey(err('settings.quota.group.ops'), d)).toBe('quota');
    expect(fieldKey(err('settings.quota.group.guests'))).toBe('quota');
    // settings.<key>.record.<id>.<field>: the record field's address.
    expect(fieldKey(err('settings.shares.record.bbbbbbbb.name'), d)).toBe('shares/bbbbbbbb/name');
    expect(fieldKey(err('settings.shares.record.bbbbbbbb.name'))).toBe('shares/bbbbbbbb/name');
    const added = addRecord(d, 'shares', { id: 'cccccccc', rev: 'r2' });
    expect(fieldKey(err('settings.shares.record.cccccccc.name'), added)).toBe('shares/cccccccc/name');
    // A record or field the draft hasn't got: the option.
    expect(fieldKey(err('settings.shares.record.zzzzzzzz.name'), d)).toBe('shares');
    expect(fieldKey(err('settings.shares.record.bbbbbbbb.nope'), d)).toBe('shares');
    // A new record (no id yet) is named settings.<key>.
    expect(fieldKey(err('settings.shares'), d)).toBe('shares');
    // settings.<key>.person.<user>: the option.
    expect(fieldKey(err('settings.quota.person.lea'), d)).toBe('quota');
    // The sign-in template pick.
    expect(fieldKey(err('sign_in_template'), d)).toBe(PICK_KEY);
    expect(PICK_KEY).toBe('signin-pick');
    // An option this panel hasn't got, the form as a whole, the bar's own: none.
    expect(fieldKey(err('settings.gone'), d)).toBeUndefined();
    expect(fieldKey(err(undefined), d)).toBeUndefined();
    expect(fieldKey(err(''), d)).toBeUndefined();
    expect(fieldKey(err('setup.workgroup'), d)).toBeUndefined();
    expect(fieldKey(err('settings.Bad-Key'), d)).toBeUndefined();
  });

  it('fieldKey routes sign-in, public access and port refusals to their slots', () => {
    const d = initDraft(structuredClone(sambaPanel));
    // ports.<key>: that port's row, the host port or its bind address.
    expect(fieldKey(err('ports.SMB_PORT'), d)).toBe(portKey('SMB_PORT'));
    expect(fieldKey(err('ports.SMB_PORT_BIND'), d)).toBe(portKey('SMB_PORT'));
    expect(portKey('SMB_PORT')).toBe('port:SMB_PORT');
    // A port the panel hasn't got: the bar's.
    expect(fieldKey(err('ports.NOPE'), d)).toBeUndefined();
    expect(fieldKey(err('ports.NOPE_BIND'), d)).toBeUndefined();
    // Without a draft: the port as named.
    expect(fieldKey(err('ports.SMB_PORT_BIND'))).toBe('port:SMB_PORT_BIND');
    expect(fieldKey(err('ports.bad key'))).toBeUndefined();
    // The sign-in mode and the public exceptions.
    expect(fieldKey(err('sign_in'), d)).toBe(SIGNIN_KEY);
    expect(fieldKey(err('public_access'), d)).toBe(PUBLIC_KEY);
    expect(SIGNIN_KEY).toBe('signin-mode');
    expect(PUBLIC_KEY).toBe('public-access');
    // Their labels in the bar.
    expect(errorLabel(d, portKey('SMB_PORT'))).toBe('SMB');
    expect(errorLabel(d, SIGNIN_KEY)).toBe('Sign-in mode');
    expect(errorLabel(d, PUBLIC_KEY)).toBe('Public exceptions');
    expect(barError(err('sign_in', 400), SIGNIN_KEY, errorLabel(d, SIGNIN_KEY))).toBe('See Sign-in mode.');
    expect(barError(err('ports.SMB_PORT', 409), portKey('SMB_PORT'), 'SMB')).toBe('Refused (409): see SMB.');
  });

  it('barError, as the old placeError', () => {
    expect(barError(err('settings.workgroup', 409), 'workgroup', 'Workgroup')).toBe('Refused (409): see Workgroup.');
    expect(barError(err('settings.workgroup', 400), 'workgroup', 'Workgroup')).toBe('See Workgroup.');
    // An option labelled "Sign-in" is an option: the pick's wording is the pick key's only.
    expect(barError(err('settings.signin', 400), 'signin', 'Sign-in')).toBe('See Sign-in.');
    expect(barError(err('settings.signin', 409), 'signin', 'Sign-in')).toBe('Refused (409): see Sign-in.');
    expect(refusalText(err('x', 409, 'changed elsewhere'))).toBe('Refused (409): changed elsewhere');
    expect(refusalText(err('x', 400, 'not a size'))).toBe('not a size');
    expect(refusalText(err('x', 403, 'not allowed'))).toBe('Error 403: not allowed');
    expect(refusalText(err('x', 0, 'offline'))).toBe('offline');
    // The label a key is shown by.
    const d = initDraft(structuredClone(sambaPanel));
    const guests = d.groups.quota![2]!;
    expect(errorLabel(d, 'workgroup')).toBe('Workgroup');
    expect(errorLabel(d, 'quota\u0000' + guests.uid)).toBe('Quota');
    expect(errorLabel(d, 'shares/bbbbbbbb/name')).toBe('Share 2 › Share name');
    expect(errorLabel(d, PICK_KEY)).toBe('Sign-in');
    // The pick's bar, as the old: lower-case "see" without a 409.
    expect(barError(err('sign_in_template', 400), PICK_KEY, errorLabel(d, PICK_KEY))).toBe('see Sign-in.');
    expect(barError(err('sign_in_template', 409), PICK_KEY, errorLabel(d, PICK_KEY))).toBe('Refused (409): see Sign-in.');
    // Whatever label it is given, the pick key keeps the pick's wording.
    expect(barError(err('sign_in_template', 400), PICK_KEY, 'Sign-in template')).toBe('see Sign-in.');
  });
});
