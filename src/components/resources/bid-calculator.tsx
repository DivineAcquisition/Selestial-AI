"use client";

import { useState, useTransition } from "react";

import { continueBid, type ContinueState } from "@/app/resources/bid-actions";
import { agentWash } from "@/components/app/agent-panel";
import { RotateCcw } from "@/components/icons";
import { CopyButton, PrintButton } from "@/components/resources/actions";
import { quietTool, solidTool, toolButton } from "@/components/resources/styles";
import { PriceTower } from "@/components/resources/art";
import { Breakdown, NumberBox, StickyPrice } from "@/components/resources/parts";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { BID_EXAMPLE, BID_FIELD, BID_FIELDS, bidFor, bidText, bidWorking, footWords, type BidField, type BidForm } from "@/lib/resources/bid";
import { dollars, plainHours, shortDollars } from "@/lib/resources/numbers";
import { cn } from "@/lib/utils";

const ID = "commercial-cleaning-bid-calculator";
const GROUPS: { title: string; fields: BidField[] }[] = [
  { title: "The site", fields: ["people", "hours", "visits", "area"] },
  { title: "Your crew’s pay", fields: ["pay", "payroll"] },
  { title: "Every month", fields: ["supplies", "other", "overhead", "margin"] },
];

const CONTINUE_WORDS: Record<Exclude<ContinueState["status"], "idle">, string> = {
  invalid: "Check the boxes marked in red, then try again.",
  limited: "That’s a lot of tries. Wait an hour, or copy the math instead.",
  failed: "That didn’t work just now. Your numbers are still here; copy the math to keep them.",
};

/** Opt-in: pressing it is the only thing here that sends the numbers anywhere, and it says so first. */
function ContinueInSelestial({ form }: { form: BidForm }) {
  const [pending, start] = useTransition();
  const [status, setStatus] = useState<ContinueState["status"]>("idle");
  return (
    <div className="grid gap-2 rounded-2xl bg-white/70 px-4 py-3 print:hidden">
      <button type="button" disabled={pending} onClick={() => start(async () => setStatus((await continueBid(form)).status))} className={cn(quietTool, "w-full sm:w-fit")}>
        {pending ? "Sending your numbers…" : "Continue this bid in Selestial"}
      </button>
      <p className="text-[13px] leading-snug">This sends the numbers above to Selestial so you can turn them into a proposal once you have an account. They’re deleted when you add them, or after a day.</p>
      {status !== "idle" ? <p role="alert" className="text-sm font-medium">{CONTINUE_WORDS[status]}</p> : null}
    </div>
  );
}

export function BidCalculator() {
  const [form, setForm] = useState<BidForm>(BID_EXAMPLE);
  const change = (field: BidField, value: string) => {
    setForm((before) => ({ ...before, [field]: value }));
    trackResourceUsed(ID);
  };
  const { answer, errors } = bidFor(form);
  const example = BID_FIELDS.every((field) => form[field] === BID_EXAMPLE[field]);
  const working = answer ? bidWorking(answer) : null;
  const parts = answer && working ? [...working.map((line) => line.cents), answer.profitCents] : [0, 0, 0, 0, 0];
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,1fr)_minmax(0,27rem)] lg:items-start lg:gap-7 print:block">
      <form onSubmit={(event) => event.preventDefault()} aria-label="The contract" className="grid gap-6 rounded-3xl bg-[#f4f0ff] p-5 sm:p-7 print:hidden">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-[15px] font-medium text-strong">{example ? "These are example numbers. Type over them with yours." : "Your numbers stay on this device."}</p>
          {example ? null : (
            <button type="button" onClick={() => setForm(BID_EXAMPLE)} className={cn(toolButton, "min-h-9 px-2 text-sm text-[#5126c7]")}>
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
                <NumberBox key={field} spec={BID_FIELD[field]} value={form[field]} error={errors[field]} onChange={(value) => change(field, value)} />
              ))}
            </div>
          </fieldset>
        ))}
        <StickyPrice label="Bid about, a month" value={answer ? shortDollars(answer.priceCents) : "–"} />
      </form>

      <section aria-label="Your bid" className="relative overflow-hidden rounded-3xl p-5 sm:p-7 lg:sticky lg:top-24" style={agentWash("sales")}>
        <div className="grid grid-cols-[minmax(0,1fr)_7rem] items-end gap-3 sm:grid-cols-[minmax(0,1fr)_9.5rem]">
          <div role="status" className="self-center">
            <p className="text-sm font-semibold">{example ? "Example: bid about" : "Bid about"}</p>
            {answer ? (
              <>
                <p className="font-heading text-[2.9rem] leading-none font-semibold tracking-[-0.05em] tabular-nums sm:text-[3.6rem]" data-price>
                  {shortDollars(answer.priceCents)}
                </p>
                <p className="font-heading text-lg font-semibold">a month</p>
                <p className="mt-2 text-[15px] leading-snug">
                  It costs you {dollars(answer.totalCostCents)}. You keep {dollars(answer.profitCents)}.
                </p>
              </>
            ) : (
              <p className="mt-1 text-lg leading-snug font-semibold">Fix the boxes marked in red to see a price.</p>
            )}
          </div>
          <PriceTower parts={parts} />
        </div>
        {answer && working ? (
          <>
            <Breakdown lines={[...working, { label: "Your profit", how: `${answer.marginPercent}% of the price (a ${answer.markupPercent}% markup on cost)`, cents: answer.profitCents }]} />
            <div className="mt-3 grid gap-3">
              <p className="rounded-2xl bg-white/70 px-4 py-3 text-[15px] leading-snug font-medium">
                That’s {dollars(answer.perVisitCents)} a visit{answer.area ? `, or ${footWords(answer.area.perFootCents)} a square foot each month` : ""}.
                {answer.area ? ` Each person cleans ${answer.area.feetPerPersonHour.toLocaleString("en-US")} square feet an hour. Time a real visit to see if that’s fair.` : ""}
              </p>
              <p className="text-sm leading-snug">
                {plainHours(answer.visitsPerWeek)} visits a week is {plainHours(answer.visits)} a month, averaged over the year. The price is the same every month.
              </p>
              <div className="flex flex-wrap gap-2 print:hidden">
                <CopyButton resource={ID} text={() => bidText(answer, form.margin)} label="Copy the math" className={solidTool} />
                <PrintButton resource={ID} className={quietTool} />
              </div>
              {example ? null : <ContinueInSelestial form={form} />}
              <p className="text-[13px] leading-snug">An estimate from the numbers you typed, rounded up to the next $5. Sales tax isn’t included.</p>
            </div>
          </>
        ) : null}
      </section>
    </div>
  );
}
