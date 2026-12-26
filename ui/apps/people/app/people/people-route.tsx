'use client';

/**
 * /people/'s two entries, one per sub-plan; neither touches the other's:
 * - `person` (9b): with ?name=<person>: the person page, and
 *   ?action=password|invite;
 * - `invite` (9a): without a name: the People list with the invite sheet
 *   open from ?action=new&… (legacy.json's #invite target).
 *
 * (Not route.tsx: Next.js takes app/<segment>/route.tsx as a route handler,
 * which can't sit next to page.tsx.)
 */
import type { ComponentType } from 'react';
import { Placeholder } from '../placeholder';
import { PersonPage } from '../../components/person/person-page';

function PersonEntry({ name, action }: { name: string; action: string | null }) {
  return <PersonPage name={name} action={action} />;
}

function InviteEntry(_: { query: URLSearchParams }) {
  return <Placeholder title="People" plan="9a" />;
}

export const PEOPLE_ROUTE: {
  person: ComponentType<{ name: string; action: string | null }>;
  invite: ComponentType<{ query: URLSearchParams }>;
} = {
  person: PersonEntry,
  invite: InviteEntry,
};
