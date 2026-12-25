/**
 * Plan 7.0 Task 5: a Settings card: a labelled section with its title, sub
 * line, tag, header actions, body and footer.
 */
import { describe, it, expect, afterEach } from 'vitest';
import { cleanup, render, screen } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { SettingsCard } from './settings-card';
import { AXE_RULES } from '../../test/test-render';

afterEach(cleanup);

describe('<SettingsCard>', () => {
  it('title, sub, tag, actions, body and footer', async () => {
    const { container } = render(
      <SettingsCard
        id="core-pages"
        title="Core pages"
        sub="Who may open the Hub, people and the sign-in pages."
        tag="experimental"
        actions={<button type="button">Add…</button>}
        footer={<div data-testid="foot">Foot</div>}
        data-signin-core=""
      >
        <p>Body</p>
      </SettingsCard>
    );
    const card = screen.getByRole('region', { name: /Core pages/ });
    expect(card.id).toBe('core-pages');
    expect(card.hasAttribute('data-signin-core')).toBe(true);
    expect(card.querySelector('h2')!.textContent).toContain('Core pages');
    expect(card.querySelector('h2')!.textContent).toContain('experimental');
    expect(card.textContent).toContain('Who may open the Hub, people and the sign-in pages.');
    expect(screen.getByRole('button', { name: 'Add…' })).toBeTruthy();
    // Body before the footer.
    const body = screen.getByText('Body');
    expect(body.compareDocumentPosition(screen.getByTestId('foot')) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });
});
