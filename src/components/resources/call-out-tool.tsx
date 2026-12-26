"use client";

import { useId, useState } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { CopyButton, PrintButton, quietTool, solidTool } from "@/components/resources/actions";
import { CoveredDay } from "@/components/resources/art";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { BLANK_IDS, BLANKS, filled, NO_BLANKS, planText, STEPS, type Blank, type Blanks, type Message } from "@/lib/resources/call-out";
import { cn } from "@/lib/utils";

const TO: Record<Message["to"], { label: string; bubble: string }> = {
  cleaner: { label: "Text to the cleaner", bubble: "bg-[#ffe3d9] text-[#4a1710]" },
  backup: { label: "Text to a backup", bubble: "bg-[#d6f3e3] text-[#0b3a2b]" },
  customer: { label: "Text to the customer", bubble: "bg-[#e9e1ff] text-[#23104f]" },
};

/** The words, with anything still to fill in marked so it can't be missed. */
function Words({ text }: { text: string }) {
  return text.split(/(\[[^\]]+\])/).map((part, index) =>
    part.startsWith("[") ? (
      <mark key={index} className="rounded bg-white/80 px-0.5 font-semibold text-inherit">
        {part}
      </mark>
    ) : (
      part
    ),
  );
}

const ID = "cleaner-call-out-plan";

export function CallOutTool() {
  const [blanks, setBlanks] = useState<Blanks>(NO_BLANKS);
  const id = useId();
  const fill = (blank: Blank, value: string) => {
    setBlanks((before) => ({ ...before, [blank]: value }));
    trackResourceUsed(ID);
  };
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start lg:gap-7 print:block">
      <div className="grid gap-5 rounded-3xl p-5 sm:p-6 lg:sticky lg:top-24 print:hidden" style={agentWash("dispatch")}>
        <CoveredDay className="max-sm:hidden" />
        <form onSubmit={(event) => event.preventDefault()} aria-label="Fill in today’s names">
          <p className="font-heading text-xl leading-tight font-semibold tracking-tight">Fill in today and the texts write themselves</p>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-1">
            {BLANK_IDS.map((blank) => (
              <div key={blank} className={cn("grid gap-1", blank === "company" && "col-span-2 lg:col-span-1")}>
                <label htmlFor={`${id}-${blank}`} className="text-sm font-semibold">
                  {BLANKS[blank].label}
                </label>
                <input id={`${id}-${blank}`} value={blanks[blank]} maxLength={60} autoComplete="off" placeholder={`Like ${BLANKS[blank].example}`} onChange={(event) => fill(blank, event.target.value)} className="h-11 w-full rounded-xl bg-white px-3 text-base font-medium text-strong ring-1 ring-[#2b1900]/25 outline-none placeholder:font-normal placeholder:text-[#6d6577] focus:ring-2 focus:ring-[#2b1900]" />
              </div>
            ))}
          </div>
        </form>
        <div className="flex flex-wrap gap-2">
          <PrintButton resource={ID} label="Print the plan" className={solidTool} />
          <CopyButton resource={ID} text={() => planText(blanks)} label="Copy it all" className={quietTool} />
        </div>
        <p className="text-[13px] leading-snug">Names stay on this device. Nothing is sent from here: copy a text and send it from your own phone.</p>
      </div>
      <ol className="grid min-w-0 gap-4 print:gap-3">
        {STEPS.map((step, index) => (
          <li key={step.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 rounded-3xl bg-white p-4 ring-1 ring-[#2b1900]/10 sm:gap-x-5 sm:p-6 print:break-inside-avoid print:p-0 print:ring-0">
            <span aria-hidden className="flex size-10 items-center justify-center rounded-2xl bg-[#ffc861] font-heading text-xl font-semibold text-[#2b1900] sm:size-12 sm:text-2xl print:size-6 print:text-sm">
              {index + 1}
            </span>
            <div className="min-w-0">
              <p className="text-sm font-semibold text-[#8a4b00]">{step.clock}</p>
              <h3 className="font-heading text-xl leading-tight font-semibold tracking-tight text-strong sm:text-2xl print:text-base">{step.title}</h3>
              <p className="mt-1.5 max-w-[60ch] text-[15px] leading-relaxed text-muted-foreground print:text-xs">{step.body}</p>
            </div>
            {step.messages.length ? (
              <ul className="col-span-2 mt-4 grid gap-4 sm:col-span-1 sm:col-start-2 print:mt-1 print:gap-1">
                {step.messages.map((message) => (
                  <li key={message.id} data-message={message.id} className="grid gap-2">
                    <p className="text-sm font-semibold text-strong print:text-xs">
                      {message.when} <span className="font-normal text-muted-foreground">· {TO[message.to].label}</span>
                    </p>
                    <p className={cn("max-w-[34rem] rounded-2xl rounded-es-md px-4 py-3 text-[15px] leading-relaxed print:rounded-none print:bg-white print:p-0 print:text-xs", TO[message.to].bubble)}>
                      <Words text={filled(message.text, blanks)} />
                    </p>
                    <CopyButton resource={ID} text={() => filled(message.text, blanks)} label="Copy text" className={cn(quietTool, "justify-self-start")} />
                  </li>
                ))}
              </ul>
            ) : null}
          </li>
        ))}
      </ol>
    </div>
  );
}
