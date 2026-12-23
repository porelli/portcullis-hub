'use client';

/**
 * <OverviewTab inst>: the Overview tab's cards (instance facts + label,
 * containers, last operation, sign-in notes, danger zone). Two columns on
 * desktop, one on phone with Containers first.
 */
import * as React from 'react';
import type { InstanceView } from '@portcullis/api';
import { useCatalog } from '../../../lib/apps/queries';
import { InstanceCard } from './instance-card';
import { ContainersCard } from './containers-card';
import { LastOpCard } from './last-op-card';
import { SignInNotes } from './signin-notes';
import { DangerZone } from './danger-zone';

export function OverviewTab({ inst }: { inst: InstanceView }) {
  const { data: catalog } = useCatalog();
  const template = catalog?.[inst.template];
  const notesHtml = template?.manifest?.auth?.notes_html;

  // Phone layout: containers first. Desktop: two columns with instance first on the left.
  // Using CSS grid with order on phone to reorder without duplicating elements.
  return (
    <div className="grid gap-4 md:grid-cols-2">
      <div className="order-2 space-y-4 md:order-1">
        <InstanceCard inst={inst} />
      </div>
      <div className="order-1 space-y-4 md:order-2">
        <ContainersCard id={inst.id} />
        <LastOpCard id={inst.id} />
        {notesHtml && <SignInNotes html={notesHtml} />}
        <DangerZone id={inst.id} />
      </div>
    </div>
  );
}
