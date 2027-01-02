"use client";

/**
 * The stages of one pipeline (docs/sales/03-pipelines.md): every stage in a row with its count, then only the ones that hold
 * deals, side by side. Pressing a stage shows that one alone, and pressing it again brings the rest back. On a phone one shows
 * at a time. Every stage in the row takes a dropped deal, so an empty one needs no column of its own.
 *
 * The colours run from blue through violet to rose, chosen to stay apart for colour-blind eyes beside each other on both
 * pipelines. A colour is never the only sign: every stage has its name and its count.
 */
import { useCallback, useState, type CSSProperties, type DragEvent, type ReactNode } from "react";

import { ShowMore } from "@/components/app/agentic/more";
import { PRESS } from "@/components/app/glass";
import { OpenButton } from "@/components/app/open-button";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { BoardStage } from "../../../../convex/lib/sales/board";
import type { Place } from "../../../../convex/lib/sales/schema";

/** [on light, on dark]. The same step has the same colour on both pipelines. */
const HUE: Record<Place, readonly [string, string]> = {
  new: ["#5aa9f7", "#6fb4f8"],
  details: ["#3446c8", "#6f7ff0"],
  walkthrough: ["#a3b1ff", "#b9c4ff"],
  ready: ["#8b5ef6", "#9a74f8"],
  sent: ["#7a1fb5", "#b05fe6"],
  changes: ["#e29cf0", "#ecb4f7"],
  agreement: ["#cb49bd", "#d765ca"],
  startup: ["#9c1d63", "#cf4a92"],
  won: ["#2f1185", "#d9d0ff"],
  lost: ["#8a849c", "#a7a1b8"],
};
const stageHue = (place: Place) => ({ "--on-light": HUE[place][0], "--on-dark": HUE[place][1] }) as CSSProperties;
const HUES = "[--stage:var(--on-light)] dark:[--stage:var(--on-dark)]";
const CAP = "block h-1.5 rounded-full bg-(--stage)";

export function StageColumns<Row extends { _id: string; place: Place }>({ stages, rows, narrowed, card, onDrop, dragging }: { stages: readonly BoardStage[]; rows: readonly Row[]; /** A search is on, so an empty stage may only be hiding its deals. */ narrowed: boolean; card: (row: Row) => ReactNode; onDrop: (place: Place) => void; dragging: boolean }) {
  const [over, setOver] = useState<Place | null>(null);
  const [chosen, setChosen] = useState<Place | null>(null);
  const at = (place: Place) => rows.filter((row) => row.place === place);
  // On a phone: the stage someone chose, or the one waiting on a yes, or the first that has anything.
  const shown = (chosen && stages.some((stage) => stage.id === chosen) ? chosen : null) ?? (at("sent").length ? "sent" : (stages.find((stage) => at(stage.id).length)?.id ?? "new"));
  // On a computer: the stage someone pressed, alone, or every one that has anything.
  const columns = chosen ? [chosen] : stages.filter((stage) => at(stage.id).length).map((stage) => stage.id);
  const alone = columns.length === 1;
  // Which ways there are more stages than fit. Measured as the row scrolls and as the page changes size.
  const [row, setRow] = useState<HTMLDivElement | null>(null);
  const [more, setMore] = useState({ before: false, after: false });
  const measure = useCallback((el: HTMLDivElement | null) => {
    const now = { before: !!el && el.scrollLeft > 8, after: !!el && el.scrollLeft + el.clientWidth < el.scrollWidth - 8 };
    setMore((was) => (was.before === now.before && was.after === now.after ? was : now));
  }, []);
  const watch = useCallback((el: HTMLDivElement | null) => {
    setRow(el);
    if (!el) return;
    const observer = new ResizeObserver(() => measure(el));
    observer.observe(el);
    return () => observer.disconnect();
  }, [measure]);
  const slide = (way: 1 | -1) => row?.scrollBy({ left: way * row.clientWidth * 0.7, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  const drop = (place: Place) => ({
    onDragOver: (event: DragEvent) => {
      if (!dragging) return;
      event.preventDefault();
      setOver(place);
    },
    onDragLeave: () => setOver((current) => (current === place ? null : current)),
    onDrop: (event: DragEvent) => {
      event.preventDefault();
      setOver(null);
      onDrop(place);
    },
  });
  const tile = (stage: BoardStage, on: boolean, press: () => void) => {
    const count = at(stage.id).length;
    return (
      <OpenButton key={stage.id} aria-pressed={on} title={stage.means} onClick={press} style={stageHue(stage.id)} {...drop(stage.id)} className={cn(HUES, PRESS, "min-w-0 rounded-2xl px-1.5 pt-2 pb-2.5 text-center", (on || over === stage.id) && "ring-2 ring-(--stage) ring-inset")}>
        <span aria-hidden className={cn(CAP, "mx-auto w-8")} />
        <span className={cn("mt-2 block text-xl leading-none font-semibold tabular-nums", count ? "text-strong" : "text-muted-foreground")}>{count}</span>
        <span className={cn("mt-1 block truncate text-xs font-semibold", count ? "text-strong" : "text-muted-foreground")}>{stage.label}</span>
      </OpenButton>
    );
  };
  return (
    <>
      <div role="group" aria-label="Stage to show" className="mb-4 grid grid-cols-3 gap-1.5 @3xl/main:hidden">
        {stages.map((stage) => tile(stage, stage.id === shown, () => setChosen(stage.id)))}
      </div>
      {/* While a deal is held the row stays in view, however far down the page it was picked up. */}
      <div role="group" aria-label="Stage to show" data-stage-row className={cn("mb-4 hidden gap-2 @3xl/main:grid", dragging && "sticky top-16 z-20")} style={{ gridTemplateColumns: `repeat(${stages.length}, minmax(0, 1fr))` }}>
        {stages.map((stage) => tile(stage, stage.id === chosen, () => setChosen((current) => (current === stage.id ? null : stage.id))))}
      </div>
      <div className="relative">
        {/* Room for a readable card, never less; past the page's width the stages scroll inside it. */}
        <div
          ref={watch}
          onScroll={(event) => measure(event.currentTarget)}
          data-stages
          className={cn("grid @3xl/main:-mx-1.5 @3xl/main:snap-x @3xl/main:scroll-px-1.5 @3xl/main:[grid-template-columns:var(--stages)] @3xl/main:gap-3 @3xl/main:overflow-x-auto @3xl/main:px-1.5 @3xl/main:pb-4", more.after && "@3xl/main:[mask-image:linear-gradient(90deg,#000_calc(100%-4rem),transparent)]")}
          style={{ "--stages": alone ? "minmax(0,1fr)" : `repeat(${Math.max(1, columns.length)}, minmax(11rem,1fr))` } as CSSProperties}
        >
          {stages.map((stage) => {
            const here = at(stage.id);
            const column = columns.includes(stage.id);
            if (!column && stage.id !== shown) return null;
            return (
              <section
                key={stage.id}
                aria-labelledby={`stage-${stage.id}`}
                title={stage.means}
                style={stageHue(stage.id)}
                {...drop(stage.id)}
                className={cn(HUES, "@container/stage min-w-0 snap-start content-start gap-2 rounded-2xl", stage.id === shown ? "grid" : "hidden", column ? "@3xl/main:grid" : "@3xl/main:hidden", over === stage.id && "ring-2 ring-(--stage)")}
              >
                <span aria-hidden className={cn(CAP, "hidden @3xl/main:block")} />
                <div className="flex flex-wrap items-baseline gap-x-2 px-1">
                  <h2 id={`stage-${stage.id}`} className="text-base leading-tight font-semibold tracking-[-0.02em] text-strong">{stage.label}</h2>
                  {/* What a deal here waits for, where one stage is shown by itself. */}
                  <p className={cn("text-sm leading-snug text-muted-foreground", stage.id !== chosen && "@3xl/main:hidden")}>{stage.means}</p>
                </div>
                {here.length ? <ShowMore as="ul" className={cn("grid gap-2", alone && "@3xl/main:grid-cols-2 @5xl/main:grid-cols-3")} first={8} noun="deals" items={here} itemKey={(row) => row._id} render={card} /> : <p className="px-1 pb-2 text-sm text-fg-secondary">{narrowed ? "No matching deals at this stage." : "Nothing here."}</p>}
              </section>
            );
          })}
        </div>
        {more.before ? <Slide label="Earlier stages" className="left-0" onClick={() => slide(-1)} icon={<ChevronLeft className="size-5" aria-hidden />} /> : null}
        {more.after ? <Slide label="Later stages" className="right-0" onClick={() => slide(1)} icon={<ChevronRight className="size-5" aria-hidden />} /> : null}
      </div>
    </>
  );
}

const Slide = ({ label, icon, className, onClick }: { label: string; icon: ReactNode; className: string; onClick: () => void }) => (
  <OpenButton aria-label={label} onClick={onClick} className={cn("absolute top-20 z-10 hidden size-11 place-items-center rounded-full text-brand-300 @3xl/main:grid", PRESS, className)}>
    {icon}
  </OpenButton>
);
