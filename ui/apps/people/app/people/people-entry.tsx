'use client';

import { useSearchParams } from 'next/navigation';
import { PEOPLE_ROUTE } from './people-route';

/** /people/: `person` with a ?name, else `invite` with the whole query. */
export function PeopleEntry() {
  const query = useSearchParams();
  const name = query.get('name');
  if (name) {
    const Person = PEOPLE_ROUTE.person;
    return <Person name={name} action={query.get('action') || null} />;
  }
  const Invite = PEOPLE_ROUTE.invite;
  return <Invite query={new URLSearchParams(query.toString())} />;
}
