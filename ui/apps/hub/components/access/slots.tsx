'use client';

/**
 * The Access page's seam (Plan 6 Task 6): what Tasks 7–10 plug in, without
 * touching the page.
 *
 * - ACCESS_SLOTS.actions[sub]: the header's primary action of an SSH
 *   sub-section (Add a host…, New host group…, New grant…, Sign a host
 *   key…). The page draws the <Button write> with SSH_ACTION_LABELS[sub]
 *   and keeps the open state; the slot is always mounted while its
 *   sub-section shows and renders its sheet from `open` / `onOpenChange`.
 * - ACCESS_SLOTS.ssh[sub]: an SSH sub-section's body, inside
 *   `<div data-ssh-body="<sub>">` (drawn only while SSH is on).
 * - ACCESS_SLOTS.sections.vpn / .signins: the VPN devices and Sign-in
 *   history bodies, inside `<div data-access-body="<section>">`.
 *
 * Every slot gets the page's parameters (?user=, ?kind=, ?name=, ?root=,
 * ?host_groups=, '' when missing) and go(), which moves the page to
 * another section, sub-section or set of parameters with
 * history.replaceState (never a push). A slot not filled yet shows a
 * placeholder line.
 */
import type * as React from 'react';
import type { Section, SSHSub } from '../../lib/access/model';
import { AccessPreview } from '../ssh/access-preview';
import { AddHostSheet } from '../ssh/add-host-sheet';
import { Certificates } from '../ssh/certificates';
import { GrantSheet } from '../ssh/grant-sheet';
import { Grants } from '../ssh/grants';
import { HostGroupSheet } from '../ssh/host-group-sheet';
import { HostGroups } from '../ssh/host-groups';
import { Hosts } from '../ssh/hosts';
import { SignHostKeySheet } from '../ssh/sign-host-key-sheet';
import { SignInHistory } from './signin-history';
import { VPNDevices } from './vpn-devices';

export interface AccessParams {
  user: string;
  kind: string;
  name: string;
  root: string;
  host_groups: string;
}

export const PARAM_KEYS: readonly (keyof AccessParams)[] = ['user', 'kind', 'name', 'root', 'host_groups'];

export const EMPTY_PARAMS: AccessParams = { user: '', kind: '', name: '', root: '', host_groups: '' };

export interface AccessTarget {
  section?: Section;
  /** SSH only; Hosts when missing. */
  sub?: SSHSub;
  /** The parameters to keep in the URL; the others are dropped. */
  params?: Partial<AccessParams>;
}

/** Move the page (history.replaceState): `/access/?section=<s>[&sub=<sub>][&<params>]`. */
export type AccessGo = (to: AccessTarget) => void;

export interface SlotProps {
  params: AccessParams;
  go: AccessGo;
}

export interface ActionSlotProps extends SlotProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export interface AccessSlots {
  actions: Partial<Record<SSHSub, React.ComponentType<ActionSlotProps>>>;
  ssh: Partial<Record<SSHSub, React.ComponentType<SlotProps>>>;
  sections: Partial<Record<Exclude<Section, 'ssh'>, React.ComponentType<SlotProps>>>;
}

/** The header's primary action per SSH sub-section; none on Access preview. */
export const SSH_ACTION_LABELS: Readonly<Partial<Record<SSHSub, string>>> = {
  hosts: 'Add a host…',
  hostgroups: 'New host group…',
  grants: 'New grant…',
  certs: 'Sign a host key…',
};

/** Filled by Tasks 7–10. */
export const ACCESS_SLOTS: AccessSlots = {
  actions: { hosts: AddHostSheet, hostgroups: HostGroupSheet, grants: GrantSheet, certs: SignHostKeySheet },
  ssh: { hosts: Hosts, hostgroups: HostGroups, grants: Grants, access: AccessPreview, certs: Certificates },
  sections: { vpn: VPNDevices, signins: SignInHistory },
};
