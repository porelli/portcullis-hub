/**
 * Where a refusal of POST /api/instances shows in the setup form: the
 * structured field the Hub names (contract §11.9; 3c's ApiError.field),
 * mapped to the form's slots (data-setup-err="<slot>"). It never reads
 * the message: a refusal without a field, or about a field the form
 * doesn't show (a hidden setup choice, server on a single-server Hub),
 * goes to the general slot.
 */
import { ApiError } from '@portcullis/api';
import type { SetupCtx } from './model';

/** The server select shows: two or more usable servers, and not Kubernetes (Priority shows instead). */
export const serverShown = (ctx: Pick<SetupCtx, 'servers' | 'kube'>): boolean => !ctx.kube && ctx.servers.length >= 2;

export function slotOf(err: unknown, ctx: SetupCtx): string {
  const field = err instanceof ApiError ? err.field || '' : '';
  if (!field) return 'general';
  if (field === 'label' || field === 'id') return field;
  if (field === 'hosts' || field.startsWith('hosts.')) return ctx.hostRows.length ? 'hosts' : 'general';
  if (field === 'groups.users') return ctx.access ? 'users' : 'general';
  if (field === 'groups.admins') return ctx.admin ? 'admins' : 'general';
  if (field === 'groups') return ctx.access || ctx.admin ? 'groups' : 'general';
  if (field.startsWith('setup.')) {
    const key = field.slice('setup.'.length);
    return ctx.setupOptions.some((o) => o.key === key) ? 'setup:' + key : 'general';
  }
  if (field === 'server') return serverShown(ctx) ? 'server' : 'general';
  return 'general';
}
