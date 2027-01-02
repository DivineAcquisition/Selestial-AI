"use client";

/** Watches, over whichever view they were opened from: what each looks for, when it looks next, what it costs and the way to stop it. */
import { useCompany } from "@/components/app/company";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Sheet, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { Skeleton } from "@/components/ui/skeleton";
import { useStableQuery } from "@/lib/app/stable-query";

import { api } from "../../../../../convex/_generated/api";
import { WatchList } from "../spotted";

export function WatchesSheet({ open, onClose }: { open: boolean; onClose: () => void }) {
  return (
    <Sheet open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <SheetPopup side="right" className="w-full max-w-lg bg-background">
        <SheetTitle className="sr-only">Watches</SheetTitle>
        <ScrollArea className="min-h-0 flex-1">{open ? <Body /> : null}</ScrollArea>
      </SheetPopup>
    </Sheet>
  );
}

function Body() {
  const { companyId } = useCompany();
  const view = useStableQuery(api.prospectorWatches.view, { companyId });
  if (!view) return <Skeleton className="m-5 h-72 rounded-3xl" aria-label="Loading watches" />;
  return <div className="p-5 pt-12">{view.started ? <WatchList view={view} /> : <p className="text-sm text-muted-foreground">Save a business or import a list first. Watches look for the kinds of business you work with.</p>}</div>;
}
