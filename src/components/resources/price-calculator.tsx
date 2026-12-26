"use client";

import { useId, useState } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { RotateCcw } from "@/components/icons";
import { CopyButton, PrintButton, quietTool, solidTool, toolButton } from "@/components/resources/actions";
import { FLOORS, PriceHouse } from "@/components/resources/art";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { dollars, EXAMPLE, FIELD, priceFor, priceText, shortDollars, workingFor, type PriceAnswer, type PriceField, type PriceForm } from "@/lib/resources/price";
import { cn } from "@/lib/utils";

const GROUPS: { title: string; fields: PriceField[] }[] = [
  { title: "The clean", fields: ["people", "hours", "pay", "payroll"] },
  { title: "Getting there", fields: ["driveMinutes", "driveCost"] },
  { title: "Everything else", fields: ["supplies", "overhead", "margin", "current"] },
];

const SAME = (form: PriceForm) => (Object.keys(EXAMPLE) as PriceField[]).every((field) => form[field] === EXAMPLE[field]);

function Box({ field, value, error, onChange }: { field: PriceField; value: string; error?: string; onChange: (value: string) => void }) {
  const id = useId();
  const { label, hint, kind } = FIELD[field];
  return (
    <div className="row-span-3 grid min-w-0 grid-rows-subgrid gap-1.5">
      <label htmlFor={id} className="self-end text-[15px] leading-snug font-semibold text-strong">
        {label}
      </label>
      <div className={cn("flex h-12 items-center rounded-xl bg-white px-3.5 text-lg font-semibold text-strong ring-1 focus-within:ring-2", error ? "ring-[#c22f36] focus-within:ring-[#c22f36]" : "ring-[#1a1430]/20 focus-within:ring-[#6838ef]")}>
        {kind === "money" ? <span aria-hidden className="pe-1 text-muted-foreground">$</span> : null}
        <input id={id} value={value} onChange={(event) => onChange(event.target.value)} inputMode={kind === "count" ? "numeric" : "decimal"} autoComplete="off" aria-invalid={error ? true : undefined} aria-describedby={`${id}-hint`} className="h-full w-full min-w-0 bg-transparent outline-none" />
        {kind === "percent" ? <span aria-hidden className="ps-1 text-muted-foreground">%</span> : kind === "minutes" ? <span aria-hidden className="ps-1 text-sm font-medium text-muted-foreground">min</span> : null}
      </div>
      <p id={`${id}-hint`} className={cn("text-[13px] leading-snug", error ? "font-medium text-[#a3242b]" : "text-muted-foreground")}>
        {error ?? hint}
      </p>
    </div>
  );
}

function Today({ answer }: { answer: PriceAnswer }) {
  const { current } = answer;
  if (!current) return null;
  const short = answer.priceCents - current.priceCents;
  return (
    <p className={cn("rounded-2xl px-4 py-3 text-[15px] leading-snug font-medium", current.profitCents < 0 ? "bg-[#7d151b] text-white" : "bg-white/70")}>
      {current.profitCents < 0 ? `At ${shortDollars(current.priceCents)} you lose ${dollars(-current.profitCents)} on this visit.` : `At ${shortDollars(current.priceCents)} you keep ${dollars(current.profitCents)}, or ${current.marginPercent}% of the price.`}
      {short > 0 ? ` That’s ${shortDollars(short)} under.` : ""}
    </p>
  );
}

const ID = "house-cleaning-price-calculator";

export function PriceCalculator() {
  const [form, setForm] = useState<PriceForm>(EXAMPLE);
  const change = (field: PriceField, value: string) => {
    setForm((before) => ({ ...before, [field]: value }));
    trackResourceUsed(ID);
  };
  const { answer, errors } = priceFor(form);
  const example = SAME(form);
  const working = answer ? workingFor(answer) : null;
  const parts = answer && working ? [...working.map((line) => line.cents), answer.profitCents] : [0, 0, 0, 0, 0];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:items-start lg:gap-7 print:block">
      <form onSubmit={(event) => event.preventDefault()} aria-label="Your numbers" className="grid gap-6 rounded-3xl bg-[#f4f0ff] p-5 sm:p-7 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[15px] font-medium text-strong">{example ? "These are example numbers. Type over them with yours." : "Your numbers stay on this device."}</p>
          {example ? null : (
            <button type="button" onClick={() => setForm(EXAMPLE)} className={cn(toolButton, "min-h-9 px-2 text-sm text-[#5126c7]")}>
              <RotateCcw aria-hidden />
              Back to the example
            </button>
          )}
        </div>
        {GROUPS.map((group) => (
          <fieldset key={group.title}>
            <legend className="font-heading text-xl font-semibold tracking-tight text-strong">{group.title}</legend>
            <div className="mt-3 grid grid-cols-2 gap-x-3 gap-y-5 sm:gap-x-4">
              {group.fields.map((field) => (
                <Box key={field} field={field} value={form[field]} error={errors[field]} onChange={(value) => change(field, value)} />
              ))}
            </div>
          </fieldset>
        ))}
        {/* On a phone the answer sits below the boxes, so the price follows the thumb. */}
        <p aria-hidden className="sticky bottom-3 z-10 flex items-center justify-between rounded-2xl bg-[#1a1430] px-5 py-3 text-white shadow-lg lg:hidden">
          <span className="text-sm">Charge about</span>
          <span className="font-heading text-2xl font-semibold tabular-nums">{answer ? shortDollars(answer.priceCents) : "–"}</span>
        </p>
      </form>

      <section aria-label="Your price" className="relative overflow-hidden rounded-3xl p-5 sm:p-7 lg:sticky lg:top-24" style={agentWash("sales")}>
        <div className="grid grid-cols-[minmax(0,1fr)_7.5rem] items-end gap-3 sm:grid-cols-[minmax(0,1fr)_10rem]">
          <div role="status" className="self-center">
            <p className="text-sm font-semibold">{example ? "Example: charge about" : "Charge about"}</p>
            {answer ? (
              <>
                <p className="font-heading text-[3.4rem] leading-none font-semibold tracking-[-0.05em] tabular-nums sm:text-[4.25rem]" data-price>
                  {shortDollars(answer.priceCents)}
                </p>
                <p className="mt-2 text-[15px] leading-snug">
                  It costs you {dollars(answer.result.totalCostCents)}. You keep {dollars(answer.profitCents)}.
                </p>
              </>
            ) : (
              <p className="mt-1 text-lg leading-snug font-semibold">Fix the boxes marked in red to see a price.</p>
            )}
          </div>
          <PriceHouse parts={parts} />
        </div>
        {answer && working ? (
          <>
            <dl className="mt-5 grid gap-px overflow-hidden rounded-2xl bg-[#23104f]/10">
              {[...working, { label: "Your profit", how: `${answer.marginPercent}% of the price (a ${answer.markupPercent}% markup on cost)`, cents: answer.profitCents }].map((line, index) => (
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
            <div className="mt-3 grid gap-3">
              <Today answer={answer} />
              <p className="text-sm leading-snug">
                That’s {dollars(answer.perPersonHourCents)} for each hour you pay for, or {dollars(answer.perClockHourCents)} for each hour on the clock.
              </p>
              <div className="flex flex-wrap gap-2 print:hidden">
                <CopyButton resource={ID} text={() => priceText(answer, form.margin)} label="Copy the math" className={solidTool} />
                <PrintButton resource={ID} className={quietTool} />
              </div>
              <p className="text-[13px] leading-snug">An estimate from the numbers you typed, rounded up to the next $5. Sales tax isn’t included.</p>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
