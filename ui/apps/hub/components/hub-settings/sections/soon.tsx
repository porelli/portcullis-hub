/**
 * 7.0's placeholder body: "Built in Plan <plan>", under an sr-only h2
 * naming the section (the heading order: h1, h2, h3). A sub-plan drops its
 * use of it when it fills its own section file.
 */
import { EmptyState } from '@portcullis/ui';
import { SECTIONS, type SectionId } from '../../../lib/hub-settings/sections';

export function Soon({ id, plan }: { id: SectionId; plan: string }) {
  return (
    <>
      <h2 className="sr-only">{SECTIONS.find(([s]) => s === id)![1]}</h2>
      <EmptyState title={`Built in Plan ${plan}`} />
    </>
  );
}
