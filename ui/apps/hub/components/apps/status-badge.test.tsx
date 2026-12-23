import { describe, it, expect, afterEach } from 'vitest';
import { render, cleanup } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { CompatBadge, StatusBadge, compatWords } from './status-badge';
import { AXE_RULES } from '../../test/test-render';

afterEach(cleanup);

describe('<StatusBadge>', () => {
  it('is a soft badge with a dot and its words', () => {
    const { container } = render(<StatusBadge status={{ text: 'running · 4 of 5', tone: 'warn', dot: 'partial' }} />);
    const b = container.firstElementChild as HTMLElement;
    expect(b).toHaveTextContent('running · 4 of 5');
    expect(b.className).toMatch(/rounded-full/);
    expect(b.className).toMatch(/text-warn-text/);
    expect(b.querySelector('[aria-hidden="true"]')!.className).toMatch(/bg-warn/);
  });

  it('has no dot for none (the words alone)', () => {
    const { container } = render(<StatusBadge status={{ text: 'stopped', tone: 'muted', dot: 'none' }} />);
    expect(container.querySelector('[aria-hidden="true"]')).toBeNull();
    expect(container).toHaveTextContent('stopped');
  });

  it('danger words use --pc-danger-text', () => {
    const { container } = render(<StatusBadge status={{ text: 'last enable failed', tone: 'danger', dot: 'stopped' }} />);
    expect((container.firstElementChild as HTMLElement).className).toMatch(/text-danger-text/);
  });
});

describe('<CompatBadge>', () => {
  it('keeps data-compat-badge with the verdict words', () => {
    const { container } = render(
      <div>
        <CompatBadge compat={{ runtime: 'podman', status: 'refused', reasons: ['x'] }} />
        <CompatBadge compat={{ runtime: 'kubernetes', status: 'degraded', reasons: [] }} />
        <CompatBadge compat={{ runtime: 'podman', status: 'ok', reasons: [] }} />
        <CompatBadge compat={undefined} />
      </div>
    );
    const badges = [...container.querySelectorAll<HTMLElement>('[data-compat-badge]')];
    expect(badges.map((b) => [b.dataset.compatBadge, b.textContent])).toEqual([
      ['refused', "can't run here"],
      ['degraded', 'works, with limits'],
    ]);
    expect(compatWords(null)).toBeNull();
  });

  it('passes axe', async () => {
    const { container } = render(
      <div>
        <StatusBadge status={{ text: 'running · 5 of 5', tone: 'success', dot: 'running' }} />
        <CompatBadge compat={{ runtime: 'podman', status: 'refused', reasons: ['x'] }} />
      </div>
    );
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
