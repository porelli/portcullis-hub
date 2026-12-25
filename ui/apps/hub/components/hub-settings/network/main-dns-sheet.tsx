'use client';

/**
 * <MainDNSSheet open onOpenChange>: the main domain's read-only DNS plan
 * (data-domain-dns-main opens it). STUB frame (Plan 7b Task 6): Task 7
 * fills it ("DNS plan of <main>" / "the main domain · read-only", a wide
 * sheet, full screen below md, #dns-main-root holding <DNSPlan
 * target="main">, Close), keeping the export and its props.
 */
import { Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, useMediaQuery, useSession } from '@portcullis/ui';
import { DNSPlan } from './dns-plan';
import { sheetClass } from './cred-form';

export function MainDNSSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { domain } = useSession();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={wide ? 'right' : 'bottom'} className={sheetClass(wide)}>
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="[overflow-wrap:anywhere]">DNS plan of {domain}</SheetTitle>
          <SheetDescription>the main domain · read-only</SheetDescription>
        </SheetHeader>
        <div id="dns-main-root" className="min-w-0">
          {open ? <DNSPlan target="main" /> : null}
        </div>
        <div className="mt-auto flex justify-end">
          <Button type="button" variant="outline" onClick={() => onOpenChange(false)}>
            Close
          </Button>
        </div>
      </SheetContent>
    </Sheet>
  );
}
