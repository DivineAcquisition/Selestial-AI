"use client";

import { useId, useState } from "react";

import { agentWash } from "@/components/app/agent-panel";
import { CopyButton, PrintButton } from "@/components/resources/actions";
import { quietTool, solidTool } from "@/components/resources/styles";
import { TwoWeeks } from "@/components/resources/art";
import { Bubble, FillIn } from "@/components/resources/parts";
import { trackResourceUsed } from "@/lib/resources/analytics";
import { dayAfter, FOLLOW_UPS, followUpText, NO_QUOTE_BLANKS, QUOTE_BLANK_IDS, QUOTE_BLANKS, quoteFilled, REPLIES, type QuoteBlanks } from "@/lib/resources/follow-up";
import { cn } from "@/lib/utils";

const ID = "cleaning-quote-follow-up";
const DAYS = FOLLOW_UPS.map((step) => step.day);
const COLORS = ["#6f45e6", "#1f74c4", "#c8452a", "#187a5a"];

export function FollowUpTool() {
  const [blanks, setBlanks] = useState<QuoteBlanks>(NO_QUOTE_BLANKS);
  const [sent, setSent] = useState("");
  const id = useId();
  const picked = dayAfter(sent, 0) !== null;
  return (
    <div className="grid gap-5 lg:grid-cols-[minmax(0,22rem)_minmax(0,1fr)] lg:items-start lg:gap-7 print:block">
      <div className="grid gap-5 rounded-3xl p-5 sm:p-6 lg:sticky lg:top-24 print:hidden" style={agentWash("sales")}>
        <TwoWeeks days={DAYS} dates={picked ? Array.from({ length: 14 }, (_, day) => dayAfter(sent, day)?.dayOfMonth ?? null) : undefined} />
        <form onSubmit={(event) => event.preventDefault()} aria-label="Fill in this quote">
          <p className="font-heading text-xl leading-tight font-semibold tracking-tight">Fill it in once. All four texts change.</p>
          <div className="mt-4 grid grid-cols-2 gap-3 lg:grid-cols-1">
            <div className="col-span-2 grid gap-1 lg:col-span-1">
              <label htmlFor={`${id}-sent`} className="text-sm font-semibold">
                Day you sent the quote
              </label>
              <input
                id={`${id}-sent`}
                type="date"
                value={sent}
                onChange={(event) => {
                  setSent(event.target.value);
                  trackResourceUsed(ID);
                }}
                className="h-11 w-full min-w-0 rounded-xl bg-white px-3 text-base font-medium text-strong ring-1 ring-[#1a1430]/25 outline-none focus:ring-2 focus:ring-[#1a1430]"
              />
            </div>
            {QUOTE_BLANK_IDS.map((blank) => (
              <FillIn
                key={blank}
                label={QUOTE_BLANKS[blank].label}
                example={QUOTE_BLANKS[blank].example}
                value={blanks[blank]}
                onChange={(value) => {
                  setBlanks((before) => ({ ...before, [blank]: value }));
                  trackResourceUsed(ID);
                }}
              />
            ))}
          </div>
        </form>
        <div className="flex flex-wrap gap-2">
          <CopyButton resource={ID} text={() => followUpText(blanks, sent)} label="Copy all four" className={solidTool} />
          <PrintButton resource={ID} className={quietTool} />
        </div>
        <p className="text-[13px] leading-snug">What you type stays on this device. Nothing is sent from here: copy a text and send it from your own phone.</p>
      </div>
      <div className="min-w-0">
        <ol className="grid gap-4 print:gap-3">
          {FOLLOW_UPS.map((step, index) => {
            const on = dayAfter(sent, step.day);
            const text = quoteFilled(step.text, blanks);
            return (
              <li key={step.id} data-follow-up={step.id} className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3.5 rounded-3xl bg-white p-4 ring-1 ring-[#23104f]/10 sm:gap-x-5 sm:p-6 print:break-inside-avoid print:p-0 print:ring-0">
                <p className="flex h-14 w-14 flex-col items-center justify-center rounded-2xl text-white sm:h-16 sm:w-16 print:h-auto print:w-12 print:text-black" style={{ background: COLORS[index] }}>
                  <span className="text-[11px] leading-none font-semibold">Day</span>
                  <span className="font-heading text-2xl leading-none font-semibold tabular-nums sm:text-3xl print:text-base">{step.day}</span>
                </p>
                <div className="min-w-0">
                  {on ? (
                    <p className="text-sm font-semibold" style={{ color: COLORS[index] }}>
                      {on.weekday}, {on.date}
                    </p>
                  ) : null}
                  <h3 className="font-heading text-xl leading-tight font-semibold tracking-tight text-strong sm:text-2xl print:text-base">{step.title}</h3>
                  <p className="mt-1 text-[15px] leading-relaxed text-muted-foreground print:text-xs">{step.why}</p>
                </div>
                <div className="col-span-2 mt-4 grid gap-2 sm:col-span-1 sm:col-start-2 print:mt-1">
                  <Bubble text={text} className="bg-[#e9e1ff] text-[#23104f]" />
                  <CopyButton resource={ID} text={text} label="Copy text" className={cn(quietTool, "justify-self-start")} />
                </div>
              </li>
            );
          })}
        </ol>
        <h2 className="mt-12 font-heading text-[1.75rem] leading-tight tracking-tight text-strong sm:text-4xl print:mt-5 print:text-xl">When they answer</h2>
        <p className="mt-2 text-base text-[#4d4862] print:text-xs">Any answer ends the four texts above. From here it’s a conversation.</p>
        <ul className="mt-5 grid gap-4 xl:grid-cols-2 print:block print:space-y-3">
          {REPLIES.map((reply) => {
            const text = quoteFilled(reply.text, blanks);
            return (
              <li key={reply.id} data-reply={reply.id} className="grid content-start gap-2.5 rounded-3xl bg-white p-4 ring-1 ring-[#23104f]/10 sm:p-6 print:break-inside-avoid print:gap-0.5 print:p-0 print:ring-0">
                <h3 className="font-heading text-xl leading-tight font-semibold tracking-tight text-strong print:text-sm">{reply.says}</h3>
                <p className="text-[15px] leading-relaxed text-muted-foreground print:text-xs">{reply.do}</p>
                <Bubble text={text} className="bg-[#e0f8ea] text-[#063527]" />
                <CopyButton resource={ID} text={text} label="Copy text" className={cn(quietTool, "justify-self-start")} />
              </li>
            );
          })}
        </ul>
      </div>
    </div>
  );
}
