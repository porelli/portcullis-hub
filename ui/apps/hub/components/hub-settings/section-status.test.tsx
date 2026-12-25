/**
 * Plan 7.0 Task 4: the header's status line (mockup notes, choice 2): the
 * shown section sets it with useSectionStatus; "Loading…" before it does,
 * while it passes undefined, and again once it unmounts.
 */
import * as React from 'react';
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { AXE_RULES } from '../../test/test-render';
import { SectionStatusLine, SectionStatusProvider, useSectionStatus } from './section-status';

afterEach(cleanup);

const SIGNIN = '7 methods, 5 on · 6 templates, the default is Strong (4.0 / 5) · root is signed in as alice (26 min left)';

/** A section whose status the test sets with its buttons. */
function Section() {
  const [text, setText] = React.useState<string | undefined>(undefined);
  useSectionStatus(text);
  return (
    <div>
      <button type="button" onClick={() => setText(SIGNIN)}>
        Loaded
      </button>
      <button type="button" onClick={() => setText('7 methods, 4 on')}>
        Changed
      </button>
      <button type="button" onClick={() => setText(undefined)}>
        Reload
      </button>
    </div>
  );
}

function Page({ shown = true }: { shown?: boolean }) {
  return (
    <SectionStatusProvider>
      <h1>Settings</h1>
      <SectionStatusLine />
      {shown ? <Section /> : null}
    </SectionStatusProvider>
  );
}

const line = () => document.querySelector('[data-settings-status]')!.textContent;
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }));

describe('useSectionStatus', () => {
  it('status line set by the section, Loading… before', async () => {
    const { container, rerender } = render(<Page />);
    expect(line()).toBe('Loading…');
    await press('Loaded');
    expect(line()).toBe(SIGNIN);
    await press('Changed');
    expect(line()).toBe('7 methods, 4 on');
    // undefined keeps (or goes back to) "Loading…".
    await press('Reload');
    expect(line()).toBe('Loading…');
    await press('Loaded');
    expect(line()).toBe(SIGNIN);
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
    // The section unmounts: its line goes with it.
    rerender(<Page shown={false} />);
    expect(line()).toBe('Loading…');
  });

  it('outside a provider it does nothing', () => {
    expect(() => render(<Section />)).not.toThrow();
  });
});
