/**
 * Plan 7a: long unbroken Hub text (a template's name, sentence, problem,
 * uses; a method's lock reason) never scrolls the page sideways. Table
 * cells and flex items size to their min-content, and only
 * overflow-wrap: anywhere (inherited) lets a long token break there:
 * break-word doesn't lower the min-content (the e2e hostile check caught
 * it at 390 px, and in Firefox at 1440 px).
 */
import * as React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { cleanup, waitFor } from '@testing-library/react';
import { ConfirmProvider } from '@portcullis/ui';
import { SigninSection } from '../components/hub-settings/sections/signin';
import { SectionStatusProvider } from '../components/hub-settings/section-status';
import { stubWide } from './test-render';
import { mockupView } from './fixtures/signin';
import { json, makeSession, mockApi, newQueryClient, renderWithSession } from '../../../packages/ui/test/session-fixture';

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('Sign-in lists wrap', () => {
  it('the methods and templates lists wrap anywhere, wide and narrow', async () => {
    for (const wide of [true, false]) {
      stubWide(wide);
      mockApi({
        'GET /api/session': () => json(makeSession()),
        'GET /api/signin': () => json(mockupView()),
        'GET /api/impersonations': () => json({ allowed: true, max_minutes: 30, running: [], recent: [] }),
        'GET /api/nav-counts': () => json({}),
      });
      const { container } = renderWithSession(
        <ConfirmProvider>
          <SectionStatusProvider>
            <SigninSection query={new URLSearchParams()} />
          </SectionStatusProvider>
        </ConfirmProvider>,
        newQueryClient()
      );
      const lists = await waitFor(() => {
        const els = ['#methods', '#templates'].map((id) => container.querySelector(`${id} ${wide ? 'table' : 'ul'}`));
        expect(els.every(Boolean)).toBe(true);
        return els as HTMLElement[];
      });
      for (const el of lists) {
        expect(el.className.split(/\s+/)).toContain('[overflow-wrap:anywhere]');
        // Nothing inside sets it back to break-word.
        expect(el.querySelectorAll('.break-words')).toHaveLength(0);
      }
      cleanup();
    }
  });
});
