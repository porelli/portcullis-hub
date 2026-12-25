/**
 * The AI section's deep link ?provider=<p>&field=<f> (was index.html
 * openProviderSecretAt; the Portcullis MCP's set_model_provider_secret
 * form links here). Pure: the section runs it once, when both reads have
 * loaded, and acts on it (useSectionQuery already replaced the URL with
 * sectionHref('ai'), Review Focus 3).
 *
 * - no provider or no field: {} (nothing to do);
 * - an unknown provider: the note "No model provider <p>. It may have been
 *   deleted; the link came from your AI assistant.";
 * - a provider without that secret field: "Model provider <p> has no
 *   secret field <f>.";
 * - otherwise open: that provider's sheet, that secret's input focused.
 */
import type { ProviderView } from '@portcullis/api';

export interface ProviderDeepLink {
  open?: { provider: string; field: string };
  note?: string;
}

export function providerDeepLink(query: URLSearchParams, providers: readonly ProviderView[]): ProviderDeepLink {
  const name = query.get('provider');
  const field = query.get('field');
  if (!name || !field) return {};
  const p = providers.find((x) => x.name === name);
  if (!p) return { note: `No model provider ${name}. It may have been deleted; the link came from your AI assistant.` };
  if (!Object.prototype.hasOwnProperty.call(p.secrets || {}, field))
    return { note: `Model provider ${name} has no secret field ${field}.` };
  return { open: { provider: name, field } };
}
