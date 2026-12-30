"use client";

/**
 * A white panel with the money, and a ribbon falling to a card for each place it goes, as thick as the amount. The ribbons are
 * measured from the cards, so they meet at any width; on a phone they are one trunk beside the cards. A ribbon says nothing the
 * cards don't also say in words.
 */
import { useState, type ReactNode } from "react";

import { Glass, TRACE, WHITE } from "@/components/app/white-glass";
import { columnsFor } from "@/lib/app/pay-flow";
import { cn } from "@/lib/utils";

import { NARROW, Ribbons, useCardBoxes, type RibbonFor } from "../pay-ribbons";

/** White enough that a ribbon under it doesn't show through. */
const SOLID = "bg-white/95 dark:bg-[#1c1929]";

export function RibbonFlow({ flows, label, most, least, panel, traced, children }: { flows: readonly RibbonFor[]; /** What the cards are, for a screen reader. */ label: string; /** The most cards side by side. */ most?: number; /** The narrowest a card may be. */ least?: number; panel: (wide: boolean) => ReactNode; /** The panel is what to press next. */ traced?: boolean; children: (card: (id: string) => (el: HTMLElement | null) => void, wide: boolean) => ReactNode }) {
  const [room, setRoom] = useState(0);
  const { wrap, at, card } = useCardBoxes(flows.map((f) => `${f.id}${f.look}${f.cents}`).join());
  if (at.w !== room) setRoom(at.w);
  const wide = room >= NARROW, columns = Math.min(most ?? flows.length, columnsFor(room, flows.length, least));
  return (
    <div ref={wrap} className={cn("relative grid grid-cols-[minmax(0,1fr)]", wide ? "gap-y-32" : "gap-y-5")}>
      <Ribbons at={at} from="panel" flows={flows} />
      <Glass ref={card("panel")} trace={traced} className={cn("relative z-10", SOLID, wide ? "px-7 py-5" : "p-4.5")}>{panel(wide)}</Glass>
      <ul aria-label={label} className={cn("grid", wide ? "justify-center gap-x-3.5 gap-y-9" : "gap-2.5 pl-16")} style={wide ? { gridTemplateColumns: `repeat(${columns}, minmax(0, ${columns < 3 ? "24rem" : "1fr"}))` } : undefined}>
        {children(card, wide)}
      </ul>
    </div>
  );
}

export function FlowCard({ ref, trace, className, children }: { ref: (el: HTMLElement | null) => void; trace?: boolean; className?: string; children: ReactNode }) {
  return <li ref={ref} className={cn("relative z-10 min-w-0 rounded-3xl", WHITE, SOLID, trace && TRACE, className)}>{children}</li>;
}
