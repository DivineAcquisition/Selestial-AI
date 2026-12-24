"use client";

import { Button } from "@/components/ui/button";
import { Sheet, SheetHeader, SheetPanel, SheetPopup, SheetTitle } from "@/components/ui/sheet";
import { bothOf, type DraftState } from "@/lib/app/studio/draft";

import { changesBetween } from "../../../../../convex/lib/workflows/custom/describe";
import { ChangeList } from "./changes";

/** Two versions of one draft. Neither is written over until a person chooses. */
export function ConflictSheet({ state, open, onOpenChange, onResolve }: { state: DraftState; open: boolean; onOpenChange: (open: boolean) => void; onResolve: (which: "mine" | "theirs" | "both") => void }) {
  const theirs = state.conflict;
  if (!theirs) return null;
  const who = theirs.via === "ai" ? "Selestial" : theirs.by;
  const both = bothOf(state);
  const pick = (which: "mine" | "theirs" | "both") => {
    onResolve(which);
    onOpenChange(false);
  };
  return (
    <Sheet open={open} onOpenChange={onOpenChange}>
      <SheetPopup side="right" className="max-w-xl">
        <SheetHeader>
          <SheetTitle>Two versions of this draft</SheetTitle>
          <p className="text-sm text-muted-foreground">{who} saved a change while yours was still unsaved. Both are kept until you choose, and Undo brings back the other.</p>
        </SheetHeader>
        <SheetPanel className="grid content-start gap-6">
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold text-strong">Your unsaved changes</h3>
            <ChangeList changes={changesBetween(state.saved.draft.definition, state.now.definition)} />
          </section>
          <section className="grid gap-2">
            <h3 className="text-sm font-semibold text-strong">What {who} changed</h3>
            <ChangeList changes={changesBetween(state.saved.draft.definition, theirs.draft.definition)} />
          </section>
          <div className="flex flex-wrap gap-2 border-t border-border pt-4">
            {both ? (
              <Button variant="primary" onClick={() => pick("both")}>
                Keep both
              </Button>
            ) : null}
            <Button variant="outline" onClick={() => pick("mine")}>
              Keep mine
            </Button>
            <Button variant="outline" onClick={() => pick("theirs")}>
              Keep {who === "Selestial" ? "Selestial’s" : "theirs"}
            </Button>
          </div>
          {both ? null : <p className="text-xs text-muted-foreground">They change the same thing, so they can’t be combined.</p>}
        </SheetPanel>
      </SheetPopup>
    </Sheet>
  );
}
