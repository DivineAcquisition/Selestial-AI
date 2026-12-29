"use client";

/**
 * The stages of one pipeline, side by side, each in its own colour (docs/sales/03-pipelines.md). A stage with nothing in it
 * folds to a slim strip, so nine stages fit where only some hold work, and it still takes a deal dropped on it. On a phone
 * the stages are buttons and one shows at a time.
 *
 * The colours run from blue through violet to rose, chosen to stay apart for colour-blind eyes beside each other on both
 * pipelines. A colour is never the only sign: every stage has its name and its count.
 */
import { useCallback, useState, type CSSProperties, type ReactNode } from "react";

import { ShowMore } from "@/components/app/agentic/more";
import { ChevronLeft, ChevronRight } from "@/components/icons";
import { cn } from "@/lib/utils";
import type { BoardStage } from "../../../../convex/lib/sales/board";
import type { Place } from "../../../../convex/lib/sales/schema";

/** [on light, on dark, and the tint of its glass on light where the colour itself would tint it grey]. The same step has the same colour on both pipelines. */
const HUE: Record<Place, readonly [string, string, string?]> = {
  new: ["#5aa9f7", "#6fb4f8"],
  details: ["#3446c8", "#6f7ff0", "#5b74f2"],
  walkthrough: ["#a3b1ff", "#b9c4ff"],
  ready: ["#8b5ef6", "#9a74f8"],
  sent: ["#7a1fb5", "#b05fe6", "#a24be0"],
  changes: ["#e29cf0", "#ecb4f7"],
  agreement: ["#cb49bd", "#d765ca"],
  startup: ["#9c1d63", "#cf4a92", "#dc4f97"],
  won: ["#2f1185", "#d9d0ff", "#6b3df0"],
  lost: ["#8a849c", "#a7a1b8"],
};
export const stageHue = (place: Place): CSSProperties => ({ "--on-light": HUE[place][0], "--on-dark": HUE[place][1], "--tint": HUE[place][2] ?? HUE[place][0] }) as CSSProperties;

const HUES = "[--stage:var(--on-light)] [--glass:var(--tint)] dark:[--stage:var(--on-dark)] dark:[--glass:var(--on-dark)]";
const GLASS = "bg-[linear-gradient(172deg,color-mix(in_srgb,var(--glass)_7%,var(--card)),color-mix(in_srgb,var(--glass)_22%,var(--card)))] shadow-[inset_0_0_0_1px_color-mix(in_srgb,var(--stage)_30%,transparent),0_18px_28px_-26px_color-mix(in_srgb,var(--stage)_80%,transparent)]";
const INK = "text-[color-mix(in_srgb,var(--stage)_45%,var(--strong))]";
const CAP = "h-1.5 rounded-full bg-(--stage)";

export function StageColumns<Row extends { _id: string; place: Place }>({ stages, rows, narrowed, card, onDrop, dragging }: { stages: readonly BoardStage[]; rows: readonly Row[]; /** A search is on, so an empty stage may only be hiding its deals. */ narrowed: boolean; card: (row: Row) => ReactNode; onDrop: (place: Place) => void; dragging: boolean }) {
  const [over, setOver] = useState<Place | null>(null);
  const [chosen, setChosen] = useState<Place | null>(null);
  const at = (place: Place) => rows.filter((row) => row.place === place);
  // On a phone: the stage someone chose, or the one waiting on a yes, or the first that has anything.
  const shown = (chosen && stages.some((stage) => stage.id === chosen) ? chosen : null) ?? (at("sent").length ? "sent" : (stages.find((stage) => at(stage.id).length)?.id ?? "new"));
  const none = rows.every((row) => !stages.some((stage) => stage.id === row.place));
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
  const empty = narrowed ? "No matching deals at this stage." : "Nothing here.";
  return (
    <>
      <div role="group" aria-label="Stage to show" className="mb-3 grid grid-cols-3 gap-1.5 @3xl/main:hidden">
        {stages.map((stage) => {
          const on = stage.id === shown;
          return (
            <button key={stage.id} type="button" aria-pressed={on} onClick={() => setChosen(stage.id)} style={stageHue(stage.id)} className={cn(HUES, GLASS, INK, "min-w-0 rounded-2xl px-1.5 pt-1.5 pb-2.5 text-center focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500", on && "ring-2 ring-(--stage) ring-inset")}>
              <span aria-hidden className={cn(CAP, "mx-auto block w-8", !on && "opacity-60")} />
              <span className="mt-2 block text-xl leading-none font-semibold tabular-nums">{at(stage.id).length}</span>
              <span className="mt-1 block truncate text-xs font-semibold">{stage.label}</span>
            </button>
          );
        })}
      </div>
      <div className="relative">
      {/* Room for a slim strip or a readable card, never less; past the page's width the stages scroll inside it. */}
      <div
        ref={watch}
        onScroll={(event) => measure(event.currentTarget)}
        data-stages
        className={cn("grid @3xl/main:-mx-1.5 @3xl/main:snap-x @3xl/main:scroll-px-1.5 @3xl/main:[grid-template-columns:var(--stages)] @3xl/main:gap-2 @3xl/main:overflow-x-auto @3xl/main:px-1.5 @3xl/main:pb-4", more.after && "@3xl/main:[mask-image:linear-gradient(90deg,#000_calc(100%-4rem),transparent)]")}
        style={{ "--stages": stages.map((stage) => (none ? "minmax(6.5rem,1fr)" : at(stage.id).length ? "minmax(11rem,1fr)" : "3.25rem")).join(" ") } as CSSProperties}
      >
        {stages.map((stage) => {
          const here = at(stage.id);
          const slim = !here.length && !none;
          return (
            <section
              key={stage.id}
              aria-labelledby={`stage-${stage.id}`}
              data-slim={slim || undefined}
              title={stage.means}
              style={stageHue(stage.id)}
              onDragOver={(event) => {
                if (!dragging) return;
                event.preventDefault();
                setOver(stage.id);
              }}
              onDragLeave={() => setOver((current) => (current === stage.id ? null : current))}
              onDrop={(event) => {
                event.preventDefault();
                setOver(null);
                onDrop(stage.id);
              }}
              className={cn(HUES, GLASS, "@container/stage min-w-0 snap-start content-start gap-2 rounded-[1.5rem] p-2.5 transition-shadow", stage.id === shown ? "grid" : "hidden @3xl/main:grid", over === stage.id && "ring-[2.5px] ring-(--stage) ring-inset")}
            >
              <span aria-hidden className={cn(CAP, "hidden @3xl/main:block")} />
              <h2 id={`stage-${stage.id}`} className={cn("flex items-baseline justify-between gap-2 px-1 pt-0.5 text-base leading-tight font-semibold tracking-[-0.02em]", INK, slim && "@3xl/main:h-44 @3xl/main:flex-row-reverse @3xl/main:items-center @3xl/main:justify-end @3xl/main:gap-3 @3xl/main:px-0 @3xl/main:[writing-mode:vertical-rl]", none && "@3xl/main:flex-col @3xl/main:gap-1")}>
                {stage.label} <span className={cn("text-xl leading-none tabular-nums", slim && "@3xl/main:[writing-mode:horizontal-tb]")}>{here.length}</span>
              </h2>
              {/* What a deal here waits for: said once on a phone, and on a pipeline with nothing in it yet. */}
              <p className={cn("px-1 text-sm leading-snug text-muted-foreground", !none && "@3xl/main:hidden")}>{stage.means}</p>
              {here.length ? <ShowMore as="ul" className="grid gap-2" first={8} noun="deals" items={here} itemKey={(row) => row._id} render={card} /> : <p className={cn("px-1 pb-2 text-sm text-fg-secondary", (slim || none) && "@3xl/main:sr-only")}>{empty}</p>}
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
  <button type="button" aria-label={label} onClick={onClick} className={cn("absolute top-24 z-10 hidden size-11 place-items-center rounded-full border border-brand-500/25 bg-card text-brand-600 shadow-[0_12px_24px_-10px_rgb(74_32_200/.6)] hover:bg-brand-soft focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500 dark:text-brand-200 @3xl/main:grid", className)}>
    {icon}
  </button>
);
