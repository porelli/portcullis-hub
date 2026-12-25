'use client';

/**
 * <MainDNSSheet open onOpenChange>: the main domain's read-only DNS plan
 * (data-domain-dns-main opens it; Network mockup, "the main domain's DNS
 * (read-only), during the fail-safe ACME flip"). A wide sheet, full
 * screen below md: "DNS plan of <main>" / "the main domain · read-only",
 * #dns-main-root holding <DNSPlan target="main"> (mounted only while
 * open: nothing is read while closed; the phone's record cards below
 * md), and Close.
 */
import { Button, Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, cn, useMediaQuery, useSession } from '@portcullis/ui';
import { DNSPlan } from './dns-plan';

const mainSheetClass = (wide: boolean) =>
  cn('flex flex-col gap-4 overflow-y-auto overflow-x-hidden', wide ? 'w-full! sm:max-w-[720px]!' : 'h-dvh max-h-dvh');

export function MainDNSSheet({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const wide = useMediaQuery('(min-width: 768px)');
  const { domain } = useSession();
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetContent side={wide ? 'right' : 'bottom'} className={mainSheetClass(wide)}>
        <SheetHeader className="pr-10 text-left">
          <SheetTitle className="[overflow-wrap:anywhere]">DNS plan of {domain}</SheetTitle>
          <SheetDescription>the main domain · read-only</SheetDescription>
        </SheetHeader>
        <div id="dns-main-root" className="min-w-0">
          {open ? <DNSPlan target="main" compact={!wide} /> : null}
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
