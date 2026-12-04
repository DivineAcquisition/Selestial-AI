"use client";

import { useState } from "react";

import { ArrowLeft, LifeBuoy } from "@/components/icons";

import type { Id } from "../../../../convex/_generated/dataModel";
import { HelpBoundary } from "./boundary";
import type { HelpView } from "./context";
import { HelpBody, useHelpOverview, viewTitle } from "./hub";

/**
 * Help & Support on the locked-account screen. A company locked for an unpaid plan still reaches Selestial's
 * team: report a problem, ask a question, read replies. Nothing here charges or needs credits.
 */
export function LockedHelp({ companyId, isOwner }: { companyId: Id<"companies">; isOwner: boolean }) {
  const overview = useHelpOverview(companyId);
  const [view, setView] = useState<HelpView>({ name: "home" });
  return (
    <section className="rounded-3xl border border-border bg-card p-6" aria-labelledby="locked-help">
      <div className="flex items-center gap-2">
        {view.name !== "home" ? (
          <button type="button" onClick={() => setView(view.name === "request" ? { name: "requests" } : { name: "home" })} aria-label="Back" className="-ml-1.5 inline-flex size-8 items-center justify-center rounded-lg text-muted-foreground hover:bg-muted hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500">
            <ArrowLeft className="size-4" aria-hidden />
          </button>
        ) : (
          <LifeBuoy className="size-4 text-brand-300" aria-hidden />
        )}
        <h2 id="locked-help" className="text-sm font-semibold text-strong">
          {view.name === "home" ? "Help & Support" : viewTitle(view)}
        </h2>
      </div>
      {view.name === "home" ? <p className="mt-1 text-sm text-muted-foreground">Questions about the lock, your plan or anything else: our team is here while your account is locked.</p> : null}
      <div className="mt-4">
        <HelpBoundary compact>
          <HelpBody companyId={companyId} overview={overview} view={view} go={setView} isOwner={isOwner} role={isOwner ? "owner" : null} compact page={null} assistant={false} />
        </HelpBoundary>
      </div>
    </section>
  );
}
