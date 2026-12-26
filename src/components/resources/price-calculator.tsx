"use client";

import { useState } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { RotateCcw } from "@/components/icons";
import { CopyButton, PrintButton } from "@/components/resources/actions";
import { quietTool, solidTool, toolButton } from "@/components/resources/styles";
import { PriceHouse } from "@/components/resources/art";
import { Breakdown, NumberBox, StickyPrice } from "@/components/resources/parts";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { dollars, shortDollars } from "@/lib/resources/numbers";
import { EXAMPLE, FIELD, priceFor, priceText, workingFor, type PriceAnswer, type PriceField, type PriceForm } from "@/lib/resources/price";
import { cn } from "@/lib/utils";

const GROUPS: { title: string; fields: PriceField[] }[] = [
  { title: "The clean", fields: ["people", "hours", "pay", "payroll"] },
  { title: "Getting there", fields: ["driveMinutes", "driveCost"] },
  { title: "Everything else", fields: ["supplies", "overhead", "margin", "current"] },
];

const SAME = (form: PriceForm) => (Object.keys(EXAMPLE) as PriceField[]).every((field) => form[field] === EXAMPLE[field]);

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
                <NumberBox key={field} spec={FIELD[field]} value={form[field]} error={errors[field]} onChange={(value) => change(field, value)} />
              ))}
            </div>
          </fieldset>
        ))}
        <StickyPrice label="Charge about" value={answer ? shortDollars(answer.priceCents) : "–"} />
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
            <Breakdown lines={[...working, { label: "Your profit", how: `${answer.marginPercent}% of the price (a ${answer.markupPercent}% markup on cost)`, cents: answer.profitCents }]} />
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
