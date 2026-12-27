import * as React from 'react';
import { describe, it, expect, vi, afterEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { axe } from 'vitest-axe';
import { RenameSheet } from './rename-sheet';
import { AXE, makeDevices, renderVPN, serveVPN, writes } from '../test/fixtures';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<RenameSheet>', () => {
  it('rename in a sheet, not a prompt', async () => {
    const promptSpy = vi.spyOn(window, 'prompt');
    let status = 204;
    const sent = serveVPN({
      'PUT /vpn/api/devices/d2': () =>
        status === 204 ? new Response(null, { status: 204 }) : new Response('no such device', { status }),
    });
    const onClose = vi.fn();
    const d2 = makeDevices()[1]!;
    renderVPN(<RenameSheet device={d2} onClose={onClose} />);
    const dialog = await screen.findByRole('dialog', { name: 'Rename bob-laptop' });
    expect(dialog).toHaveTextContent('Only the label changes; the device keeps working.');
    const field = screen.getByLabelText('Device name') as HTMLInputElement;
    expect(field.value).toBe('bob-laptop');
    expect(field).toHaveAttribute('maxLength', '64');
    expect(dialog).toHaveTextContent('1–64 characters');
    expect((await axe(dialog, AXE)).violations).toEqual([]);

    // Empty: the message, and no request.
    fireEvent.change(field, { target: { value: '  ' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Name the device (1–64 characters).');
    expect(writes(sent)).toEqual([]);

    // A refusal stays in the sheet.
    status = 404;
    fireEvent.change(field, { target: { value: 'bob-old-laptop' } });
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('no such device');
    expect(onClose).not.toHaveBeenCalled();

    // Success: PUT {name}, "Renamed.", closed.
    status = 204;
    fireEvent.click(screen.getByRole('button', { name: 'Rename' }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(writes(sent).at(-1)).toMatchObject({
      method: 'PUT',
      path: '/vpn/api/devices/d2',
      body: { name: 'bob-old-laptop' },
    });
    expect(await screen.findByText('Renamed.')).toBeInTheDocument();
    expect(promptSpy).not.toHaveBeenCalled();
  });
});
