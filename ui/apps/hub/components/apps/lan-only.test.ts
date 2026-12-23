import { describe, it, expect } from 'vitest';
import type { PortDefinition, SettingsPanel } from '@portcullis/api';
import { lanOnlyOpenPorts } from './lan-only';
import { panelWith, portDef } from '../../test/test-render';

describe('lanOnlyOpenPorts (the old confirmLanOnly filter)', () => {
  it('lists each lan_only port on every interface, with its label and port', () => {
    const panel = panelWith(
      [
        portDef('SMB_PORT', { label: 'SMB', default: 445 }),
        portDef('WEB_PORT', { default: 8080, lan_only: false }),
        portDef('MDNS', { default: 5353, bind: '192.168.1.5', network_mode_host: true }),
        portDef('LAN', { label: 'LAN only', default: 9000 }),
        portDef('V6', { default: 7000 }),
      ],
      { LAN_BIND: '192.168.1.5', V6_BIND: '::' }
    );
    expect(lanOnlyOpenPorts(panel)).toEqual([
      { label: 'SMB', port: '445' },
      { label: 'MDNS', port: '5353' },
      { label: 'V6', port: '7000' },
    ]);
  });

  it('takes the set port, else the range, else the default; an emptied optional port is off', () => {
    const panel = panelWith(
      [
        portDef('A', { default: 1 }),
        portDef('B', { range: '6000-6010', default: 6000 }),
        portDef('C', { default: 3 }),
        portDef('D', { default: 4, required: true }),
      ],
      { A: '1445', C: '', D: '' }
    );
    expect(lanOnlyOpenPorts(panel)).toEqual([
      { label: 'A', port: '1445' },
      { label: 'B', port: '6000-6010' },
      { label: 'D', port: '4' },
    ]);
  });

  it('keeps the old falsy handling: only a set "" is off; null or 0 still listens on the default', () => {
    const defs = [portDef('N', { default: 5000 }), portDef('Z', { default: 6000 }), portDef('E', { default: 7000 })];
    const ports = { N: null, Z: 0, E: '' } as unknown as Record<string, string>;
    expect(lanOnlyOpenPorts(panelWith(defs, ports))).toEqual([
      { label: 'N', port: '5000' },
      { label: 'Z', port: '6000' },
    ]);
  });

  it('a bind on one address is fine; [::] and an empty bind are every interface', () => {
    const defs = [portDef('P', { default: 1, bind: '10.0.0.2' }), portDef('Q', { default: 2, bind: '[::]' })];
    expect(lanOnlyOpenPorts(panelWith(defs))).toEqual([{ label: 'Q', port: '2' }]);
    expect(lanOnlyOpenPorts(panelWith(defs, { P_BIND: '' }))).toEqual([{ label: 'Q', port: '2' }]);
    expect(lanOnlyOpenPorts(panelWith(defs, { P_BIND: '0.0.0.0' }))).toHaveLength(2);
  });

  it('an unreadable panel gives [] (warn, never block)', () => {
    expect(lanOnlyOpenPorts(null)).toEqual([]);
    expect(lanOnlyOpenPorts(undefined)).toEqual([]);
    expect(lanOnlyOpenPorts({} as SettingsPanel)).toEqual([]);
    expect(lanOnlyOpenPorts(panelWith(null as unknown as PortDefinition[]))).toEqual([]);
  });
});
