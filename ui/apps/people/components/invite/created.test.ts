/**
 * Plan 9a Task 4: what Create hands the person page (web/directory.js
 * showSecret and createUser's notes), in the mockup's words.
 */
import { describe, it, expect } from 'vitest';
import { createdBox, createdNotes, notApplied } from './created';

describe('created', () => {
  it('invite, server command and password words', () => {
    expect(
      createdBox(
        { invite: { url: 'https://setup.example.org/i/x', expires_at: '2026-12-29T09:20:00Z' }, warnings: [] },
        'zoe',
        false,
        'Europe/Rome'
      )
    ).toEqual({
      title: 'One-time invite link for zoe: send it to them now',
      value: 'https://setup.example.org/i/x',
      meta: 'Expires 29 Dec 2026, 10:20. It works once and replaces any earlier invite. It won’t be shown again.',
    });
    expect(createdBox({ server_invite: './portcullis invite ada', warnings: [] }, 'ada', false, 'UTC')).toEqual({
      title: 'ada is an administrator: onboard or recover them on the server',
      value: './portcullis invite ada',
      meta: 'Administrators get their invite link on the server, not through the Hub. Run this command there.',
    });
    expect(createdBox({ password: 'pw-123456789012', warnings: [] }, 'zoe', false, 'UTC')!.meta).toBe(
      'It won’t be shown again.'
    );
    expect(createdBox({ password: 'pw-123456789012', warnings: [] }, 'zoe', true, 'UTC')!.meta).toBe(
      'It won’t be shown again. zoe registers a passkey at first sign-in.'
    );
    // A password the administrator set comes back as nothing to show.
    expect(createdBox({ warnings: [] }, 'zoe', true, 'UTC')).toBeNull();

    expect(createdNotes({ warnings: ['w1', 'w2'] })).toEqual(['w1', 'w2']);
    expect(createdNotes({ warnings: ['w1'], applied: false, why: 'stored, but not applied: gate reload' })).toEqual([
      'saved, not applied yet: gate reload',
      'w1',
    ]);
    expect(notApplied('')).toBe('saved, not applied yet');
    expect(notApplied('saved, not applied yet: x')).toBe('saved, not applied yet: x');
  });
});
