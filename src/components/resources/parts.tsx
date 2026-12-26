"use client";

import { useId } from "react";

import { FLOORS } from "@/components/resources/art";
import { dollars, type Spec } from "@/lib/resources/numbers";
import { cn } from "@/lib/utils";

/** One box of a calculator. Label, box and hint line up across a row, however many lines each takes. */
export function NumberBox({ spec, value, error, onChange }: { spec: Spec; value: string; error?: string; onChange: (value: string) => void }) {
  const id = useId();
  const { label, hint, kind } = spec;
  return (
    <div className="row-span-3 grid min-w-0 grid-rows-subgrid gap-1.5">
      <label htmlFor={id} className="self-end text-[15px] leading-snug font-semibold text-strong">
        {label}
      </label>
      <div className={cn("flex h-12 items-center rounded-xl bg-white px-3.5 text-lg font-semibold text-strong ring-1 focus-within:ring-2", error ? "ring-[#c22f36] focus-within:ring-[#c22f36]" : "ring-[#1a1430]/20 focus-within:ring-[#6838ef]")}>
        {kind === "money" ? <span aria-hidden className="pe-1 text-muted-foreground">$</span> : null}
        <input id={id} value={value} onChange={(event) => onChange(event.target.value)} inputMode={kind === "count" || kind === "area" ? "numeric" : "decimal"} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={`${id}-hint`} className="h-full w-full min-w-0 bg-transparent outline-none" />
        {kind === "percent" ? <span aria-hidden className="ps-1 text-muted-foreground">%</span> : kind === "minutes" ? <span aria-hidden className="ps-1 text-sm font-medium text-muted-foreground">min</span> : null}
      </div>
      <p id={`${id}-hint`} className={cn("text-[13px] leading-snug", error ? "font-medium text-[#a3242b]" : "text-muted-foreground")}>
        {error ?? hint}
      </p>
    </div>
  );
}

/** Where the money goes, in the drawing's own colors and order: four costs, then the profit. */
export function Breakdown({ lines }: { lines: { label: string; how: string; cents: number }[] }) {
  return (
    <dl className="mt-5 grid gap-px overflow-hidden rounded-2xl bg-[#23104f]/10">
      {lines.map((line, index) => (
        <div key={line.label} className="grid grid-cols-[auto_minmax(0,1fr)_auto] items-start gap-x-3 bg-white/75 px-3.5 py-2.5">
          <span aria-hidden className="mt-1 size-3.5 rounded-[4px] ring-1 ring-[#23104f]/15" style={{ background: FLOORS[index].color }} />
          <dt className="text-[15px] font-semibold">
            {line.label}
            <span className="block text-[13px] leading-snug font-normal">{line.how}</span>
          </dt>
          <dd className="text-[15px] font-semibold tabular-nums">{dollars(line.cents)}</dd>
        </div>
      ))}
    </dl>
  );
}

/** On a phone the answer sits below the boxes, so the price follows the thumb. */
export function StickyPrice({ label, value }: { label: string; value: string }) {
  return (
    <p aria-hidden className="sticky bottom-3 z-10 flex items-center justify-between rounded-2xl bg-[#1a1430] px-5 py-3 text-white shadow-lg lg:hidden">
      <span className="text-sm">{label}</span>
      <span className="font-heading text-2xl font-semibold tabular-nums">{value}</span>
    </p>
  );
}

/** A text to send, with anything still to fill in marked so it can't be missed. */
export function Bubble({ text, className }: { text: string; className?: string }) {
  return (
    <p className={cn("max-w-[34rem] rounded-2xl rounded-es-md px-4 py-3 text-[15px] leading-relaxed print:rounded-none print:bg-white print:p-0 print:text-xs", className)}>
      {text.split(/(\[[^\]]+\])/).map((part, index) =>
        part.startsWith("[") ? (
          <mark key={index} className="rounded bg-white/80 px-0.5 font-semibold text-inherit">
            {part}
          </mark>
        ) : (
          part
        ),
      )}
    </p>
  );
}

/** A name or detail to put in the texts. It stays on the page. */
export function FillIn({ label, example, value, onChange, className }: { label: string; example: string; value: string; onChange: (value: string) => void; className?: string }) {
  const id = useId();
  return (
    <div className={cn("grid gap-1", className)}>
      <label htmlFor={id} className="text-sm font-semibold">
        {label}
      </label>
      <input id={id} value={value} maxLength={60} autoComplete="off" placeholder={`Like ${example}`} onChange={(event) => onChange(event.target.value)} className="h-11 w-full rounded-xl bg-white px-3 text-base font-medium text-strong ring-1 ring-[#1a1430]/25 outline-none placeholder:font-normal placeholder:text-[#6d6577] focus:ring-2 focus:ring-[#1a1430]" />
    </div>
  );
}
