/**
 * A server-sent RouteLink's href (contract §14.5 "Links"; DoctorLink.open,
 * LiveOp.open): its route with its params as the query. Only a route the
 * Hub UI has (ROUTE_PATHS.hub); anything else gives null (no link).
 */
import type { RouteLink } from '@portcullis/api';
import { ROUTE_PATHS } from '@portcullis/routes';

export function routeHref(open: RouteLink | undefined | null): string | null {
  if (!open || typeof open.route !== 'string' || !ROUTE_PATHS.hub.includes(open.route)) return null;
  const q = new URLSearchParams(open.params || {}).toString();
  return q ? `${open.route}?${q}` : open.route;
}
