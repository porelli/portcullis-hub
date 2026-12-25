import { describe, expect, it } from 'vitest';
import type { DNSCredentialField } from '@portcullis/api';
import { takeCreds, missingRequired } from '../lib/hub-settings/network/creds';

const FIELDS: DNSCredentialField[] = [
  { key: 'api_key', label: 'API key', required: true },
  { key: 'secret_key', label: 'Secret API key', required: true },
  { key: 'zone', label: 'Zone ID', required: false },
];

describe('network credentials', () => {
  it('take keeps only the spec keys and clears all', () => {
    const draft = { api_key: 'pk1_abc', secret_key: 'sk1_def', zone: '', stray: 'leftover' };
    const { credentials, cleared } = takeCreds(draft, FIELDS);
    expect(credentials).toEqual({ api_key: 'pk1_abc', secret_key: 'sk1_def' });
    expect(cleared).toEqual({ api_key: '', secret_key: '', zone: '', stray: '' });
    // Values are sent as typed (the old takeCreds never trimmed).
    expect(takeCreds({ api_key: ' x ' }, FIELDS).credentials).toEqual({ api_key: ' x ' });
    // A key that isn't the draft's own (prototype) is never read.
    expect(takeCreds({}, [{ key: 'toString', label: 'T', required: false }]).credentials).toEqual({});
    // The draft is never changed in place.
    expect(draft.api_key).toBe('pk1_abc');
    // A field missing from the draft is still cleared.
    expect(takeCreds({}, FIELDS).cleared).toEqual({ api_key: '', secret_key: '', zone: '' });
  });

  it('missing required labels', () => {
    expect(missingRequired({ api_key: 'a', secret_key: 'b' }, FIELDS)).toEqual([]);
    expect(missingRequired({ api_key: 'a' }, FIELDS)).toEqual(['Secret API key']);
    expect(missingRequired({ api_key: '', secret_key: '   ', zone: '' }, FIELDS)).toEqual(['API key', 'Secret API key']);
    expect(missingRequired({}, [])).toEqual([]);
  });
});
