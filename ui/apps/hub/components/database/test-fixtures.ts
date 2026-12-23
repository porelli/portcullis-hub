/** The Database tab's test fixtures (instance-tabs.html's Database frames). */
import type { DBUpgradePreview, DatabaseView, InstanceView, ServicePlan } from '@portcullis/api';
import { pageInstances, FAMILY } from '../../test/fixtures/instance';

export const FRESH_AUTH = {
  authorize_url: 'https://sso.example.test/realms/portcullis/protocol/openid-connect/auth',
  client_id: 'hub-fresh-auth',
  redirect_uri: 'https://hub.example.test/',
};
export const PROOF = { code: 'the-code', code_verifier: 'the-verifier', nonce: 'the-nonce' };
export const PHRASE = 'upgrade nextcloud-family';

export function plan(o: Partial<ServicePlan> = {}): ServicePlan {
  return {
    service: 'db',
    engine: 'postgres',
    from: 16,
    to: 17,
    volume: 'nextcloud-family_db',
    volume_key: 'db',
    from_image: 'postgres:16',
    to_image: 'postgres:17',
    helper: 'pc-pgupgrade:16-to-17@sha256:abc',
    from_path: '/var/lib/postgresql/data',
    to_path: '/var/lib/postgresql/17/docker',
    database_only_backup: true,
    ...o,
  };
}

export function preview(o: Partial<DBUpgradePreview> = {}): DBUpgradePreview {
  return {
    instance: FAMILY,
    services: [plan()],
    plan_hash: 'plan-7a1c',
    typed: PHRASE,
    backup_scopes: ['instance', 'database'],
    data_check_skippable: true,
    database_bytes: 200 * 2 ** 30,
    refusals: [],
    steps: [],
    fresh_auth: FRESH_AUTH,
    ...o,
  };
}

export const DB_PENDING: DatabaseView = {
  service: 'db',
  engine: 'postgres',
  data_major: 16,
  target_major: 17,
  status: 'pending',
  upgradable: true,
};
export const REDIS: DatabaseView = { service: 'redis', engine: 'redis', target_major: 7, status: 'current', upgradable: false };

/** nextcloud-family with these databases. */
export function family(databases: DatabaseView[] = [DB_PENDING, REDIS]): InstanceView {
  const base = pageInstances.find((i) => i.id === FAMILY)!;
  return { ...base, databases };
}
