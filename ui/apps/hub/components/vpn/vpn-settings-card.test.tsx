import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { cleanup, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { axe } from 'vitest-axe';
import { VpnSettingsCard } from './vpn-settings-card';
import { AXE_RULES } from '../../test/test-render';
import { mockApi, json, renderWithSession } from '../../../../packages/ui/test/session-fixture';

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(new Date(2026, 11, 23, 9, 0, 0));
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('<VpnSettingsCard>', () => {
  it('vpn settings card saves and shows refusals at the field', async () => {
    let callCount = 0;

    mockApi({
      'PUT /api/vpn/settings': (req) => {
        callCount++;
        if (callCount === 1) {
          // First call: refuse with field-specific error
          return new Response(
            JSON.stringify({ error: 'users_group: group "invalid-group" does not exist' }),
            { status: 400 }
          );
        }
        // Second call: succeed
        return json({
          users_group: req.body.users_group,
          devices_per_person: req.body.devices_per_person,
          expiry: req.body.expiry,
        });
      },
    });

    const { container } = renderWithSession(<VpnSettingsCard />);
    const user = userEvent.setup({ delay: null });

    await waitFor(() => {
      expect(screen.getByText('VPN Settings')).toBeInTheDocument();
    });

    const card = document.querySelector('[data-vpn-settings]');
    expect(card).toBeInTheDocument();

    // Find form fields
    const usersGroupInput = document.querySelector<HTMLInputElement>('#vpn-users-group');
    const dppInput = document.querySelector<HTMLInputElement>('#vpn-dpp');
    const expirySelect = document.querySelector<HTMLSelectElement>('#vpn-expiry');
    const saveBtn = document.querySelector<HTMLButtonElement>('[data-vpn-settings-save]');

    expect(usersGroupInput).toBeInTheDocument();
    expect(dppInput).toBeInTheDocument();
    expect(expirySelect).toBeInTheDocument();
    expect(saveBtn).toBeInTheDocument();

    // Check data attributes
    expect(usersGroupInput).toHaveAttribute('data-vpn-users-group');
    expect(dppInput).toHaveAttribute('data-vpn-dpp');
    expect(expirySelect).toHaveAttribute('data-vpn-expiry');

    // Fill in with invalid group
    await user.clear(usersGroupInput!);
    await user.type(usersGroupInput!, 'invalid-group');
    await user.clear(dppInput!);
    await user.type(dppInput!, '5');

    // Try to save (will fail)
    await user.click(saveBtn!);

    await waitFor(() => {
      expect(callCount).toBe(1);
    });

    // Should show refusal inline at the field
    await waitFor(() => {
      const result = document.querySelector('[data-vpn-settings-result]');
      expect(result).toBeInTheDocument();
      expect(result).toHaveAttribute('role', 'alert');
      expect(result).toHaveTextContent('users_group: group "invalid-group" does not exist');
    });

    // Now fix and save again
    await user.clear(usersGroupInput!);
    await user.type(usersGroupInput!, 'valid-group');
    await user.click(saveBtn!);

    await waitFor(() => {
      expect(callCount).toBe(2);
    });

    // Should show success
    await waitFor(() => {
      const result = document.querySelector('[data-vpn-settings-result]');
      expect(result).toHaveTextContent('Saved');
    });

    // Accessibility
    expect((await axe(container, AXE_RULES)).violations).toEqual([]);
  });

  it('renders all expiry options', async () => {
    mockApi({
      'PUT /api/vpn/settings': () => json({ users_group: '', devices_per_person: 10, expiry: '1y' }),
    });

    const { container } = renderWithSession(<VpnSettingsCard />);

    await waitFor(() => {
      expect(screen.getByText('VPN Settings')).toBeInTheDocument();
    });

    const expirySelect = document.querySelector<HTMLSelectElement>('#vpn-expiry');
    expect(expirySelect).toBeInTheDocument();

    const options = Array.from(expirySelect!.options).map(o => o.value);
    expect(options).toEqual(['30d', '90d', '1y', 'never']);
  });

  it('validates devices per person range', async () => {
    mockApi({
      'PUT /api/vpn/settings': () => json({ users_group: '', devices_per_person: 10, expiry: '1y' }),
    });

    const { container } = renderWithSession(<VpnSettingsCard />);
    const user = userEvent.setup({ delay: null });

    await waitFor(() => {
      expect(screen.getByText('VPN Settings')).toBeInTheDocument();
    });

    const dppInput = document.querySelector<HTMLInputElement>('#vpn-dpp');
    expect(dppInput).toHaveAttribute('type', 'number');
    expect(dppInput).toHaveAttribute('min', '1');
    expect(dppInput).toHaveAttribute('max', '100');
  });
});
