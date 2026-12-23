/**
 * The Expert tab's fixtures (expert.html): nextcloud-family's env rows,
 * its compose layers and a shell answer.
 */
import type { ComposeView, EnvRowView, EnvView } from '@portcullis/api';

const row = (o: Partial<EnvRowView> & { name: string }): EnvRowView => ({
  default: '',
  source: 'template',
  value: '',
  overridden: false,
  hub_set: false,
  secret: false,
  ...o,
});

export const familyEnv: EnvView = {
  rows: [
    row({ name: 'PHP_MEMORY_LIMIT', default: '512M', value: '1G', overridden: true }),
    row({ name: 'NEXTCLOUD_TRUSTED_DOMAINS', default: 'family.example.org', source: 'hub', hub_set: true }),
    row({ name: 'OVERWRITEPROTOCOL', default: 'https' }),
    row({ name: 'SMTP_HOST', default: 'mail.example.org', source: 'option', hub_set: true }),
    row({ name: 'POSTGRES_PASSWORD', default: '[set]', source: 'hub', hub_set: true, secret: true }),
    row({ name: 'APACHE_DISABLE_REWRITE_IP', default: '1' }),
    row({ name: 'MY_DEBUG_FLAG', source: 'custom', value: 'true', overridden: true }),
  ],
};

export const familyCompose: ComposeView = {
  compose: 'services:\n  app:\n    image: nextcloud:30-apache\n',
  hub_override: 'services:\n  app:\n    labels:\n      traefik.enable: "true"\n',
  user_override: 'services:\n  app:\n    environment:\n      LOG_LEVEL: debug\n',
  enabled: true,
  rules: [
    'environment, labels, healthcheck, resource limits of existing services',
    'no new services, ports, volumes or privileges',
  ],
  files: [
    'templates/nextcloud/compose.yml',
    'instances/nextcloud-family/hub-override.yml',
    'instances/nextcloud-family/custom-override.yml',
  ],
  services: ['app', 'db'],
};
