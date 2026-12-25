import { describe, it, expect } from 'vitest';
import { SECTIONS, lastSection, rememberSection, sectionHref, sectionOf } from '../lib/hub-settings/sections';

describe('hub settings sections', () => {
  it('order, labels and fallbacks', () => {
    // TestSettingsSectionsOrder's labels, in the old UI's order.
    expect(SECTIONS.map(([, label]) => label).join(', ')).toBe(
      'Sign-in, Network, Storage, Mail, AI, Servers, SSH, Template sources'
    );
    expect(SECTIONS.map(([id]) => id)).toEqual(['signin', 'network', 'storage', 'mail', 'ai', 'servers', 'ssh', 'sources']);
    for (const [, , icon] of SECTIONS) expect(icon).toBeTruthy();

    // A known id is itself, never replaced.
    expect(sectionOf('mail', null)).toEqual({ section: 'mail', replace: false });
    expect(sectionOf('sources', 'ai')).toEqual({ section: 'sources', replace: false });
    // An old section that isn't one any more, or garbage: Sign-in, replaced.
    expect(sectionOf('updates', null)).toEqual({ section: 'signin', replace: true });
    expect(sectionOf('bogus', 'mail')).toEqual({ section: 'signin', replace: true });
    expect(sectionOf('x', null)).toEqual({ section: 'signin', replace: true });
    expect(sectionOf('__proto__', null)).toEqual({ section: 'signin', replace: true });
    // No section: the last one shown in this page load, else Sign-in.
    expect(sectionOf('', 'storage')).toEqual({ section: 'storage', replace: false });
    expect(sectionOf(null, 'ssh')).toEqual({ section: 'ssh', replace: false });
    expect(sectionOf(null, null)).toEqual({ section: 'signin', replace: false });
    expect(sectionOf('', null)).toEqual({ section: 'signin', replace: false });
  });

  it('remembers the last section for this page load', () => {
    rememberSection('network');
    expect(lastSection()).toBe('network');
    rememberSection('ai');
    expect(lastSection()).toBe('ai');
    expect(sectionOf(null, lastSection())).toEqual({ section: 'ai', replace: false });
  });

  it('section links', () => {
    expect(sectionHref('signin')).toBe('/settings/?section=signin');
    expect(sectionHref('storage', { folder: 'family photos' })).toBe('/settings/?section=storage&folder=family+photos');
    expect(sectionHref('network', { domain: 'a&b=c' })).toBe('/settings/?section=network&domain=a%26b%3Dc');
  });
});
