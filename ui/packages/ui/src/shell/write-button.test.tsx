import { describe, it, expect, afterEach } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { Button, ReadOnlyReasonScope } from '../button';
import { READ_ONLY_REASON, useCanWrite } from './session-context';
import { makeSession, mockApi, json, renderWithSession, IMPERSONATING } from '../../test/session-fixture';

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** The elements aria-describedby points at, in order (each id must exist). */
function describedBy(el: HTMLElement): HTMLElement[] {
  const ids = (el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  return ids.map((id) => {
    const target = document.getElementById(id);
    expect(target, `aria-describedby id ${id} exists`).not.toBeNull();
    return target!;
  });
}

const impersonating = () =>
  mockApi({ 'GET /api/session': () => json(makeSession({ impersonation: IMPERSONATING })) });

describe('<Button write>', () => {
  it('the reason text is exactly "Read-only while impersonating"', () => {
    expect(READ_ONLY_REASON).toBe('Read-only while impersonating');
  });

  it('with an impersonation session: disabled, reason as title and as accessible description', async () => {
    impersonating();
    const onClick = vi.fn();
    const { baseElement } = renderWithSession(
      <main>
        <Button write onClick={onClick}>
          Save
        </Button>
      </main>
    );
    const button = await screen.findByRole('button', { name: 'Save' });
    expect(button).toBeDisabled();
    expect(button).toHaveAttribute('title', 'Read-only while impersonating');
    // aria-describedby itself points at the reason element (not the title fallback).
    expect(describedBy(button).map((e) => e.textContent)).toEqual(['Read-only while impersonating']);
    expect(button).toHaveAccessibleDescription('Read-only while impersonating');
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
    const results = await axe(baseElement, { rules: { 'color-contrast': { enabled: false } } });
    expect(results.violations).toEqual([]);
  });

  it('the reason is visible text next to the control, and a wrapper that takes the pointer carries the title', async () => {
    impersonating();
    renderWithSession(
      <Button write>
        Save
      </Button>
    );
    const button = await screen.findByRole('button', { name: 'Save' });
    const [reason] = describedBy(button);
    // Visible: not screen-reader-only, not hidden, a sibling of the button.
    expect(reason).not.toHaveClass('sr-only');
    expect(reason).toBeVisible();
    expect(reason!.parentElement).toBe(button.parentElement);
    // The disabled button ignores the pointer (disabled:pointer-events-none), so its
    // wrapper must not, and holds the same title for the mouse tooltip.
    const wrapper = button.parentElement!;
    expect(wrapper).toHaveAttribute('title', 'Read-only while impersonating');
    expect(wrapper.className).not.toMatch(/pointer-events-none/);
    expect(wrapper).toHaveAttribute('data-write-blocked');
  });

  it("merges a caller's own description with the reason while impersonating", async () => {
    impersonating();
    renderWithSession(
      <>
        <p id="hint">Needs a name</p>
        <Button write aria-describedby="hint">
          Save
        </Button>
      </>
    );
    const button = await screen.findByRole('button', { name: 'Save' });
    const targets = describedBy(button);
    expect(targets.map((e) => e.id)[0]).toBe('hint');
    expect(targets.map((e) => e.textContent)).toEqual(['Needs a name', 'Read-only while impersonating']);
    expect(button).toHaveAccessibleDescription('Needs a name Read-only while impersonating');
  });

  it('without impersonation: enabled, no reason, no wrapper', async () => {
    mockApi({ 'GET /api/session': () => json(makeSession()) });
    const onClick = vi.fn();
    renderWithSession(
      <>
        <p id="hint">Needs a name</p>
        <Button write onClick={onClick} aria-describedby="hint">
          Save
        </Button>
      </>
    );
    const button = await screen.findByRole('button', { name: 'Save' });
    expect(button).toBeEnabled();
    expect(button).not.toHaveAttribute('title');
    expect(button).toHaveAttribute('aria-describedby', 'hint');
    expect(button.parentElement).not.toHaveAttribute('data-write-blocked');
    expect(screen.queryByText('Read-only while impersonating')).toBeNull();
    await userEvent.click(button);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it('a plain Button (no write) stays enabled while impersonating', async () => {
    impersonating();
    renderWithSession(<Button>Stop</Button>);
    expect(await screen.findByRole('button', { name: 'Stop' })).toBeEnabled();
  });

  describe('asChild (a link)', () => {
    it('while impersonating: inert (aria-disabled, no href, tabIndex -1) and a click does nothing', async () => {
      impersonating();
      const onClick = vi.fn();
      const linkClick = vi.fn();
      const navigated = vi.fn();
      document.addEventListener('click', navigated);
      renderWithSession(
        <Button write asChild onClick={onClick}>
          <a href="/apps/new" onClick={linkClick}>
            New app
          </a>
        </Button>
      );
      const link = await screen.findByText('New app');
      expect(link.tagName).toBe('A');
      expect(link).not.toHaveAttribute('href');
      expect(link).toHaveAttribute('aria-disabled', 'true');
      expect(link).toHaveAttribute('tabindex', '-1');
      expect(link).toHaveAttribute('role', 'link');
      expect(describedBy(link).map((e) => e.textContent)).toEqual(['Read-only while impersonating']);
      await userEvent.click(link);
      expect(onClick).not.toHaveBeenCalled();
      expect(linkClick).not.toHaveBeenCalled();
      // The click reached the document with its default (navigation) prevented.
      expect(navigated).toHaveBeenCalledTimes(1);
      expect((navigated.mock.calls[0]![0] as MouseEvent).defaultPrevented).toBe(true);
      document.removeEventListener('click', navigated);
    });

    it('without impersonation: a normal link', async () => {
      mockApi({ 'GET /api/session': () => json(makeSession()) });
      renderWithSession(
        <Button write asChild>
          <a href="/apps/new">New app</a>
        </Button>
      );
      const link = await screen.findByRole('link', { name: 'New app' });
      expect(link).toHaveAttribute('href', '/apps/new');
      expect(link).not.toHaveAttribute('aria-disabled');
      expect(link).not.toHaveAttribute('tabindex');
    });
  });

  describe('fail closed', () => {
    function Probe() {
      return <p>canWrite={String(useCanWrite())}</p>;
    }

    it('useCanWrite() is false without a SessionProvider', () => {
      render(<Probe />);
      expect(screen.getByText('canWrite=false')).toBeInTheDocument();
    });

    it('<Button write> is disabled without a SessionProvider, keeping a caller description', () => {
      render(
        <>
          <p id="hint">Needs a name</p>
          <Button write aria-describedby="hint">
            Save
          </Button>
        </>
      );
      const button = screen.getByRole('button', { name: 'Save' });
      expect(button).toBeDisabled();
      expect(describedBy(button).map((e) => e.textContent)).toEqual(['Needs a name', 'Read-only while impersonating']);
    });
  });

  it('inside a ReadOnlyReasonScope: no text of its own, described by the part\'s one reason', async () => {
    impersonating();
    renderWithSession(
      <div>
        <ReadOnlyReasonScope id="opt-reason">
          <Button write>Replace</Button>
          <Button write>Generate</Button>
        </ReadOnlyReasonScope>
        <p id="opt-reason">{READ_ONLY_REASON}</p>
      </div>
    );
    const replace = await screen.findByRole('button', { name: 'Replace' });
    expect(replace).toBeDisabled();
    expect(replace).toHaveAttribute('title', READ_ONLY_REASON);
    for (const b of [replace, screen.getByRole('button', { name: 'Generate' })]) {
      expect(describedBy(b).map((e) => e.id)).toEqual(['opt-reason']);
    }
    expect(screen.getAllByText(READ_ONLY_REASON)).toHaveLength(1);
  });
});
