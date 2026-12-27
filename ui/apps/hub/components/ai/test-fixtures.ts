/** The AI tab's fixtures: instance-tabs.html's AI and AI-unsupported frames. */
import type { AccessLine, CompanionView, InstanceAIView, InstanceView, ProviderView } from '@portcullis/api';
import { FAMILY, pageInstances } from '../../test/fixtures/instance';

export const family: InstanceView = pageInstances.find((i) => i.id === FAMILY)!;
export const stopped: InstanceView = { ...family, state: 'disabled' };
export const running: InstanceView = { ...family, state: 'enabled' };

export function companion(o: Partial<CompanionView> = {}): CompanionView {
  return {
    name: 'nextcloud-mcp',
    label: 'Nextcloud MCP',
    url: 'https://family.example.org/mcp',
    kind: 'companion',
    identity_mode: 'app_token',
    upstream: 'official',
    source: 'https://github.com/example/nextcloud-mcp',
    modes: ['read_write', 'read_only'],
    mode: 'read_write',
    enabled: true,
    status: 'on',
    last_error: '',
    population: 4,
    credentials: 3,
    revoking: 1,
    connections: 2,
    confirm: ['delete_file', 'share_file'],
    never: ['admin_users'],
    own_rules: false,
    unmatched: [],
    ...o,
  };
}

export function aiView(o: Partial<InstanceAIView> = {}): InstanceAIView {
  return {
    unsupported: '',
    alternative: null,
    master_off: false,
    refused: '',
    companions: [companion()],
    providers: [],
    ...o,
  };
}

export function line(o: Partial<AccessLine> = {}): AccessLine {
  return {
    time: '2026-12-22T07:58:00',
    user: 'lea',
    client: 'claude-desktop',
    resource: '',
    instance: FAMILY,
    companion: 'nextcloud-mcp',
    via: 'gate',
    method: 'tools/call',
    tool: 'list_files',
    args_sha256: '',
    decision: 'allow',
    upstream_status: 200,
    duration_ms: 12,
    decision_kind: 'allow',
    ...o,
  };
}

export function provider(o: Partial<ProviderView> = {}): ProviderView {
  return {
    name: 'ollama',
    label: 'Local Ollama',
    kind: 'openai_compatible',
    base_url: 'http://ollama.lan:11434/v1',
    models: { fetch: true },
    credentials: 'admin',
    secrets: {},
    used_by: [],
    ...o,
  };
}

export const anthropic = provider({ name: 'anthropic', label: 'Anthropic', kind: 'anthropic', base_url: undefined });
