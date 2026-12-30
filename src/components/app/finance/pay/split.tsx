"use client";

/** Where one job's money goes: what the customer pays, falling to each cleaner on it and to the company. */
import { FIGURE } from "@/components/app/white-glass";
import { usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { Ribbons, useCardBoxes, type RibbonFor } from "../pay-ribbons";
import { first } from "./look";

export type Split = { priceCents: number; tipCents: number; crew: { earningId: string; name: string; cents: number }[]; keepCents: number };
const PLATE = "relative z-10 rounded-2xl bg-[#f7f5fd] dark:bg-[#26213a]";

export function SplitRibbons({ split: s, mine, how }: { split: Split; mine: string; /** How this cleaner's pay was worked out, in words. */ how: string }) {
  const crew = [...s.crew].sort((a, b) => Number(b.earningId === mine) - Number(a.earningId === mine)), keep = s.keepCents;
  const flows: RibbonFor[] = [...crew.filter((c) => c.cents > 0).map((c) => ({ id: c.earningId, cents: c.cents, look: "solid" as const })), ...(keep > 0 ? [{ id: "keep", cents: keep, look: "solid" as const }] : [])];
  const { wrap, at, card } = useCardBoxes(flows.map((f) => `${f.id}${f.cents}`).join());
  const few = crew.length === 1;
  return (
    <div ref={wrap} className="relative grid gap-y-18 @2xl/main:gap-y-24">
      <Ribbons at={at} from="panel" flows={flows} falling />
      <div ref={card("panel")} className={cn(PLATE, "flex flex-wrap items-center justify-between gap-x-4 gap-y-1 px-4.5 py-4")}>
        <p className="text-[0.95rem] text-muted-foreground">The customer pays{s.tipCents ? <span className="block text-[13px]">{usd(s.priceCents)} job, {usd(s.tipCents)} tip</span> : null}</p>
        <p className={cn(FIGURE, "text-[1.6rem] @2xl/main:text-[2.1rem]")}>{usd(s.priceCents + s.tipCents)}</p>
      </div>
      <ul aria-label="Where it goes" className="grid grid-cols-2 gap-3" style={few ? undefined : { gridTemplateColumns: "repeat(auto-fit, minmax(8.5rem, 1fr))" }}>
        {crew.map((c) => (
          <li key={c.earningId} ref={card(c.earningId)} className={cn(PLATE, "min-w-0 px-4 py-3.5")}>
            <p className="truncate text-[0.95rem] font-semibold text-strong">{first(c.name)} gets</p>
            <p className={cn(FIGURE, "mt-2 text-[1.6rem] @2xl/main:text-[2.1rem]")}>{usd(c.cents)}</p>
            <p className="mt-2 text-[13px] leading-snug text-muted-foreground">{c.earningId === mine ? how : "on the same job"}</p>
          </li>
        ))}
        <li ref={card("keep")} className={cn(PLATE, "min-w-0 px-4 py-3.5")}>
          <p className="text-[0.95rem] font-semibold text-strong">{keep < 0 ? "It costs you" : "You keep"}</p>
          <p className={cn(FIGURE, "mt-2 text-[1.6rem] @2xl/main:text-[2.1rem]", keep < 0 && "text-destructive-foreground dark:text-destructive-foreground")}>{usd(Math.abs(keep))}</p>
          <p className="mt-2 text-[13px] leading-snug text-muted-foreground">{keep < 0 ? "more than the job brings in" : "before your other costs"}</p>
        </li>
      </ul>
    </div>
  );
}
