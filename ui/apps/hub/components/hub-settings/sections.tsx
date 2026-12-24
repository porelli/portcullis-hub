/**
 * The Settings section registry (Plan 7.0): what each tab's frame holds.
 * Sub-plans 7a–7g each replace exactly one entry of SECTION_COMPONENTS
 * (7g: ssh and sources) and keep its mount roots, so they merge without
 * touching each other or the page.
 *
 * The contract of an entry:
 * - it is mounted only while its tab is shown, fresh on each visit (its
 *   queries refetch), inside <SectionFrame> (the tabpanel);
 * - it renders its old mount roots, in the old order (below);
 * - `query` is the page's URL parameters when it was mounted; it reads
 *   its deep links from them once, then replaces the URL with
 *   sectionHref(id): useSectionQuery(id, query) does both;
 * - it sets the header's status line with useSectionStatus(text);
 * - its unsaved cards register useLeaveGuard(key, dirty, name), so a tab
 *   switch, the sidebar or Back ask first.
 */
import type { ComponentType } from 'react';
import { EmptyState } from '@portcullis/ui';
import { SECTIONS, type SectionId } from '../../lib/hub-settings/sections';

export interface SectionProps {
  /** The page's URL parameters when this section was mounted (a snapshot). */
  query: URLSearchParams;
}

export type SectionComponents = Record<SectionId, ComponentType<SectionProps>>;

/** "Built in Plan <plan>", under an sr-only h2 naming the section (the heading order: h1, h2, h3). */
function Soon({ id, plan }: { id: SectionId; plan: string }) {
  return (
    <>
      <h2 className="sr-only">{SECTIONS.find(([s]) => s === id)![1]}</h2>
      <EmptyState title={`Built in Plan ${plan}`} />
    </>
  );
}

// 7.0's placeholders: the old roots, each section's "Built in Plan 7x".
function SignInPlaceholder() {
  return (
    <div id="signin-root">
      <Soon id="signin" plan="7a" />
    </div>
  );
}

function NetworkPlaceholder() {
  return (
    <>
      <div id="domains-root">
        <Soon id="network" plan="7b" />
      </div>
      <div id="localnets-root" />
      <div id="vpn-settings-root" />
    </>
  );
}

function StoragePlaceholder() {
  return (
    <div id="folders-root">
      <Soon id="storage" plan="7c" />
    </div>
  );
}

function MailPlaceholder() {
  return (
    <div id="mail-settings-root">
      <Soon id="mail" plan="7d" />
    </div>
  );
}

function AIPlaceholder() {
  return (
    <div id="ai-root">
      <Soon id="ai" plan="7e" />
    </div>
  );
}

function ServersPlaceholder() {
  return (
    <div id="servers-root">
      <Soon id="servers" plan="7f" />
    </div>
  );
}

function SSHPlaceholder() {
  return (
    <div id="ssh-settings-root">
      <Soon id="ssh" plan="7g" />
    </div>
  );
}

function SourcesPlaceholder() {
  return (
    <div data-sources-root="">
      <Soon id="sources" plan="7g" />
    </div>
  );
}

/** One line per section: a sub-plan replaces its own line only. */
export const SECTION_COMPONENTS: SectionComponents = {
  signin: SignInPlaceholder, // 7a
  network: NetworkPlaceholder, // 7b
  storage: StoragePlaceholder, // 7c
  mail: MailPlaceholder, // 7d
  ai: AIPlaceholder, // 7e
  servers: ServersPlaceholder, // 7f
  ssh: SSHPlaceholder, // 7g
  sources: SourcesPlaceholder, // 7g
};
