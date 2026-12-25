/**
 * Plan 7a Task 5: "Who it affects" in the template editor (the old
 * affectsHtml, web/signin.js): nobody yet, everyone, the apps whose
 * people can't meet it (amber, with their names and why), and "Not
 * known: <why>". Every name and reason is a text node.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render } from '@testing-library/react';
import { axe } from 'vitest-axe';
import type { TemplatePreview } from '@portcullis/api';
import { WhoItAffects } from './who-it-affects';
import { AXE_RULES } from '../../../test/test-render';

afterEach(cleanup);

const HOSTILE = '<img src=x onerror=alert(1)>';

const preview = (over: Partial<TemplatePreview> = {}): TemplatePreview => ({
  sentence: 's',
  score: { tenths: 20, reason: '' },
  affected: [],
  unusable: [],
  groups: [],
  code_only: [],
  ...over,
});

describe('<WhoItAffects>', () => {
  it('words for unused, nobody, blocked and unknown', async () => {
    // No answer yet.
    const { container, rerender } = render(<WhoItAffects unused />);
    expect(container.textContent).toBe('…');

    // Unused: nobody yet.
    rerender(<WhoItAffects preview={preview()} unused />);
    expect(container.textContent).toBe('Nobody yet: no app or page uses it.');

    // In use, everyone can meet it.
    rerender(<WhoItAffects preview={preview()} unused={false} />);
    expect(container.textContent).toBe('Everyone who uses it can meet it.');

    // Blocked: per app, amber, with the names and why; text only.
    rerender(
      <WhoItAffects
        unused={false}
        preview={preview({
          affected: [
            {
              kind: 'instance',
              instance: 'nextcloud-family',
              name: 'Nextcloud · Family',
              blocked: [
                { user: 'bob', why: 'password only' },
                { user: 'dave', why: 'no method yet' },
              ],
            },
            { kind: 'instance', instance: 'evil', name: HOSTILE, blocked: [{ user: HOSTILE, why: HOSTILE }] },
          ],
        })}
      />
    );
    const apps = [...container.querySelectorAll('[data-signin-affect]')];
    expect(apps).toHaveLength(2);
    const tag = apps[0]!.querySelector('[data-tone="warn"]')!;
    expect(tag.textContent).toBe("2 people can't sign in to Nextcloud · Family with it");
    expect(apps[0]!.textContent).toContain('bob (password only) · dave (no method yet)');
    expect(apps[0]!.querySelector('b')!.textContent).toBe('bob');
    expect(apps[1]!.textContent).toContain("1 person can't sign in to " + HOSTILE + ' with it');
    expect(container.querySelector('img')).toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);

    // Not known.
    rerender(<WhoItAffects unused={false} preview={preview({ people_unknown: "the people inventory hasn't been read yet" })} />);
    expect(container.textContent).toBe("Not known: the people inventory hasn't been read yet");
    expect(container.querySelector('[data-tone="warn"]')).not.toBeNull();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
