/**
 * The Settings section registry (Plan 7.0): what each tab's frame holds.
 *
 * One file per section, so 7a–7g merge without touching each other:
 *
 *   signin   sections/signin.tsx   SigninSection    7a
 *   network  sections/network.tsx  NetworkSection   7b
 *   storage  sections/storage.tsx  StorageSection   7c
 *   mail     sections/mail.tsx     MailSection      7d
 *   ai       sections/ai.tsx       AiSection        7e
 *   servers  sections/servers.tsx  ServersSection   7f
 *   ssh      sections/ssh.tsx      SshSection       7g
 *   sources  sections/sources.tsx  SourcesSection   7g
 *
 * A sub-plan replaces only the body of its own file (keeping the named
 * export, of type ComponentType<SectionProps>) and puts its own pieces
 * beside it. It never edits this file, the page or another section's file.
 *
 * Tests follow the same split. What a section draws is tested only in
 * sections/<id>.test.tsx (7.0's pins its placeholder), which the owning
 * sub-plan replaces. The shell's tests (section-frame, settings-page,
 * e2e/settings-shell.spec.ts) assert only the frames, the old roots, ids
 * and order, that each SECTION_COMPONENTS entry is its file's export, and
 * mounting. They never assert a placeholder or a section's status line
 * (a shell test that needs one uses a stub section calling
 * useSectionStatus).
 *
 * The contract of a section component:
 * - it is mounted only while its tab is shown, fresh on each visit (its
 *   queries refetch), inside <SectionFrame> (the tabpanel);
 * - it renders its old mount roots, in the old order (each file's header
 *   lists them);
 * - `query` is the page's URL parameters when it was mounted; it reads
 *   its deep links from them once, then replaces the URL with
 *   sectionHref(id): useSectionQuery(id, query) does both;
 * - it sets the header's status line with useSectionStatus(text);
 * - its unsaved cards register useLeaveGuard(key, dirty, name) (useCardDraft
 *   does), so a tab switch, the sidebar or Back ask first.
 */
import type { ComponentType } from 'react';
import type { SectionId } from '../../lib/hub-settings/sections';
import { AiSection } from './sections/ai';
import { MailSection } from './sections/mail';
import { NetworkSection } from './sections/network';
import { ServersSection } from './sections/servers';
import { SigninSection } from './sections/signin';
import { SourcesSection } from './sections/sources';
import { SshSection } from './sections/ssh';
import { StorageSection } from './sections/storage';

export interface SectionProps {
  /** The page's URL parameters when this section was mounted (a snapshot). */
  query: URLSearchParams;
}

export type SectionComponents = Record<SectionId, ComponentType<SectionProps>>;

export const SECTION_COMPONENTS: SectionComponents = {
  signin: SigninSection,
  network: NetworkSection,
  storage: StorageSection,
  mail: MailSection,
  ai: AiSection,
  servers: ServersSection,
  ssh: SshSection,
  sources: SourcesSection,
};
