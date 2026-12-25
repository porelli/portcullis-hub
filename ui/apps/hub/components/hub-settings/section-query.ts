'use client';

/**
 * useSectionQuery(id, query): the deep-link half of the Settings registry
 * contract (sections.tsx). A section calls it with the `query` prop the
 * page gives it (the URL's parameters when the section was mounted) and
 * acts on what it returns: `?add=` / `?provider=` / `?token=` for Network,
 * `?provider=&field=` for AI.
 *
 * - It returns the parameters of the first render, the same object on
 *   every later render: a deep link is read once.
 * - On mount, when the URL carried anything but ?section=, it replaces the
 *   URL with sectionHref(id) (history.replaceState, never a push), so a
 *   reload or Back doesn't act on the link again. A URL with nothing else
 *   (`/settings/`, `?section=<id>`) is left alone.
 */
import * as React from 'react';
import { sectionHref, type SectionId } from '../../lib/hub-settings/sections';

export function useSectionQuery(id: SectionId, query: URLSearchParams): URLSearchParams {
  const [first] = React.useState(() => new URLSearchParams(query));
  React.useEffect(() => {
    if ([...first.keys()].some((k) => k !== 'section')) {
      window.history.replaceState(window.history.state, '', sectionHref(id));
    }
    // Once, on mount: the first parameters and the id never change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return first;
}
