'use client';

/**
 * useSelfView: GET /api/me/signin (key ['me-signin']). After a fresh
 * sign-in window ends (a proof or a Keycloak action), markRefresh() makes
 * the next read add ?refresh=1, once: the Hub then re-reads the inventory
 * (at most once per 10 s per caller; contract §5.1).
 */
import * as React from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { requestJSON, type MySignIn } from '@portcullis/api';

export const MY_SIGNIN_KEY = ['me-signin'] as const;

export function useSelfView() {
  const qc = useQueryClient();
  const refresh = React.useRef(false);
  const q = useQuery({
    queryKey: MY_SIGNIN_KEY,
    retry: false,
    queryFn: () => {
      const once = refresh.current;
      refresh.current = false;
      return requestJSON<MySignIn>('/api/me/signin' + (once ? '?refresh=1' : ''));
    },
  });
  /** The next read adds ?refresh=1 (once). */
  const markRefresh = React.useCallback(() => {
    refresh.current = true;
  }, []);
  /** Read the view again now (with ?refresh=1 when marked). */
  const reload = React.useCallback(() => qc.invalidateQueries({ queryKey: MY_SIGNIN_KEY }), [qc]);
  return { q, markRefresh, reload };
}
