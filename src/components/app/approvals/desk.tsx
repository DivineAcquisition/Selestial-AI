"use client";

/**
 * The Approvals page as a desk (docs/design-system/08-approvals-desk.md): each decision is the thing itself, the text, the
 * price, the visit, the interview or the offer, with what a yes does under it and the agent as a name tag. What the agent
 * prepared comes from `decision.shows` (convex/lib/deskPreview.ts); without one, its own words are the picture. Every sheet
 * is the same violet glass (../glass.ts): what it is comes from what is on it, not from a colour.
 *
 * Approving still takes a held press, and everything a card said before is here: why it asks, what waiting costs, the
 * visit's run, the objective, and the full record.
 */
import Link from "next/link";
import type { ReactNode } from "react";

import { AgentAvatar } from "@/components/app/agent";
import { FACES, FIGURE, GLASS, PLATE } from "@/components/app/glass";
import { HoldButton } from "@/components/app/hold-button";
import { ReasonPicker, type PickedReason } from "@/components/app/reason-picker";
import { RunTrace } from "@/components/app/run-trace";
import { ChevronDown, LightningIcon, Mail } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/selection";
import { clock, dayName, money, until, whenLabel } from "@/lib/app/format";
import { cn } from "@/lib/utils";

import type { DeskItem } from "../../../../convex/lib/deskPreview";
import type { Decision, RecordRef } from "../../../../convex/overview";

/** A person on the desk: their initials, in the same tone every time. */
function Initials({ name, className }: { name: string; className?: string }) {
  const face = FACES[Array.from(name).reduce((sum, letter) => sum + letter.charCodeAt(0), 0) % FACES.length];
  const letters = name.split(/\s+/).filter(Boolean).map((word) => Array.from(word)[0]).slice(0, 2).join("").toUpperCase();
  return (
    <span aria-hidden className={cn("grid size-11 shrink-0 place-items-center rounded-full text-sm font-bold", face, className)}>
      {letters}
    </span>
  );
}

const paper = cn("rounded-[1.6rem] p-5 text-strong motion-safe:transition-transform motion-safe:duration-300 lg:group-hover/desk:rotate-0", GLASS);
/** Which way a sheet lies. It straightens when someone reaches for it. */
const TILT = ["lg:-rotate-[1.1deg]", "lg:rotate-[1deg]", "lg:-rotate-[.7deg]"];
const plate = cn(PLATE, "px-3.5 py-3");

function Sheet({ item, timezone }: { item: DeskItem; timezone: string }): ReactNode {
  switch (item.kind) {
    case "message":
      return (
        <>
          <div className="flex items-center gap-3">
            <Initials name={item.to} />
            <p className="min-w-0 text-[15px] leading-tight text-muted-foreground">
              <strong className="block truncate text-lg font-semibold text-strong">{item.to}</strong>
              {item.channel === "email" ? "Email" : "Text message"}
            </p>
          </div>
          {item.asked ? (
            <p className="mt-4 w-fit max-w-[92%] rounded-[1.3rem] rounded-bl-md bg-white/85 ring-1 ring-brand-500/12 dark:bg-white/10 px-4 py-3 text-base leading-snug wrap-break-word">
              <span className="sr-only">{item.to} wrote: </span>
              {item.asked}
            </p>
          ) : null}
          {item.channel === "email" ? (
            <div className={cn(PLATE, "mt-4 p-4")}>
              {item.subject ? (
                <p className="flex items-start gap-2 text-base leading-snug font-semibold">
                  <Mail className="mt-0.5 size-4.5 shrink-0 text-brand-600 dark:text-brand-300" aria-hidden />
                  {item.subject}
                </p>
              ) : null}
              <p className={cn("max-h-72 overflow-y-auto text-base leading-relaxed whitespace-pre-line wrap-break-word", item.subject && "mt-2")} tabIndex={0} role="group" aria-label="The email">
                {item.body}
              </p>
            </div>
          ) : (
            <p className="mt-2.5 ms-auto w-fit max-w-[94%] rounded-[1.3rem] rounded-br-md bg-[linear-gradient(165deg,#7a50f5,#4a20c8)] px-4 py-3 text-[17px] leading-snug whitespace-pre-line text-white shadow-[0_14px_22px_-14px_rgb(74_32_200/.8)] wrap-break-word">{item.body}</p>
          )}
        </>
      );
    case "price":
      return (
        <>
          <p className="text-base leading-tight font-semibold">
            {item.who}
            <span className="block font-normal">{item.what}</span>
          </p>
          {item.wasCents !== null && item.wasCents !== item.totalCents ? <p className="mt-4 font-heading text-4xl leading-none font-semibold tracking-[-0.05em] text-muted-foreground line-through">{money(item.wasCents)}</p> : null}
          <p className={cn("font-heading text-[clamp(3.25rem,17cqw,5.5rem)] leading-none font-bold tracking-[-0.06em]", FIGURE, item.wasCents === null ? "mt-6" : "mt-1")}>{money(item.totalCents)}</p>
          {item.per ? <p className="mt-2 text-base font-medium">{item.per === "visit" ? "per visit" : item.per}</p> : null}
        </>
      );
    case "visit":
      return (
        <>
          <p className="text-base leading-tight font-semibold">
            {dayName(item.startsAt, timezone)}
            <span className={cn("mt-1 block font-heading text-[2.6rem] leading-none font-bold tracking-[-0.05em]", FIGURE)}>{clock(item.startsAt, timezone)}</span>
          </p>
          <p className="mt-2 text-base">
            {item.customer} · {item.service}
          </p>
          {item.cleaner ? (
            <div className={cn(plate, "mt-4 flex items-center gap-3")}>
              <Initials name={item.cleaner} className="size-12 text-base" />
              <p className="min-w-0 flex-1 text-[15px] leading-tight">
                <strong className="block truncate text-lg font-semibold">{item.cleaner}</strong>
                until {clock(item.endsAt, timezone)}
              </p>
              {item.payCents !== null ? <span className="font-heading text-2xl font-bold tracking-[-0.04em]">{money(item.payCents)}</span> : null}
            </div>
          ) : null}
          {item.answerMinutes ? <p className="mt-2.5 text-[15px]">Has {item.answerMinutes >= 120 ? `${Math.round(item.answerMinutes / 60)} hours` : `${item.answerMinutes} minutes`} to answer.</p> : null}
        </>
      );
    case "interview":
      return (
        <>
          <div className="flex items-center gap-3">
            <Initials name={item.who} className="size-14 text-lg" />
            <p className="min-w-0 text-base leading-tight">
              <strong className="block font-heading text-2xl font-semibold tracking-[-0.035em]">{item.who}</strong>
              picks one of these
            </p>
          </div>
          <ul className="mt-4 grid grid-cols-2 gap-2">
            {item.times.map((time) => (
              <li key={time} className={cn(plate, "text-center text-[15px] leading-tight")}>
                {dayName(time, timezone)}
                <strong className="block text-lg font-semibold">{clock(time, timezone)}</strong>
              </li>
            ))}
          </ul>
          {item.times.length === 0 ? <p className={cn(plate, "mt-4 text-base")}>No open interview times right now. Add some first.</p> : null}
        </>
      );
    case "offer":
      return (
        <>
          <p className="text-base leading-tight font-semibold">Offer for {item.who}</p>
          <p className={cn("mt-5 font-heading text-[2.7rem] leading-[1.02] font-bold tracking-[-0.05em] text-balance", FIGURE)}>{item.pay}</p>
          <p className="mt-3 text-base">
            {item.role}, {item.engagement === "contractor" ? "independent contractor" : "employee"}
          </p>
        </>
      );
    case "person":
      return (
        <>
          <Initials name={item.who} className="size-16 text-xl" />
          <p className="mt-4 font-heading text-3xl leading-tight font-semibold tracking-[-0.04em]">{item.who}</p>
          {item.line ? <p className={cn(plate, "mt-4 text-base leading-snug")}>{item.line}</p> : null}
        </>
      );
  }
}

/** The held button says what a yes does to this thing. */
const YES: Record<DeskItem["kind"], string> = { message: "Hold to send", price: "Hold to approve", visit: "Hold to approve", interview: "Hold to invite", offer: "Hold to send", person: "Hold to approve" };

export function DeskCard({
  decision,
  index,
  now,
  timezone,
  busy,
  error,
  onApprove,
  onSkip,
  onOpen,
  selected,
  onSelect,
  focused,
  skipRequest = 0,
}: {
  decision: Decision;
  /** Its place on the desk, which decides how its sheet lies. */
  index: number;
  now: number;
  timezone: string;
  busy?: boolean;
  error?: string | null;
  onApprove: (decision: Decision) => void;
  onSkip: (decision: Decision, picked: PickedReason) => Promise<unknown>;
  onOpen: (ref: RecordRef) => void;
  selected: boolean;
  onSelect: (selected: boolean) => void;
  focused: boolean;
  skipRequest?: number;
}) {
  const due = until(decision.deadline, now);
  const proposal = decision.ref.kind === "approval";
  const item = decision.shows ?? null;
  return (
    <article data-decision={decision.ref.id} aria-current={focused || undefined} className={cn("group/desk @container live-enter flex h-full flex-col rounded-[2rem] p-1", focused && "ring-2 ring-brand-500/70 ring-offset-4 ring-offset-background")}>
      <header className="mb-3 flex min-h-9 flex-wrap items-center justify-between gap-x-3 gap-y-1 px-1.5">
        <span className="flex min-w-0 items-center gap-2.5">
          {proposal ? <Checkbox checked={selected} onCheckedChange={onSelect} aria-label={`Select "${decision.title}"`} /> : null}
          <AgentAvatar agent={decision.agent} state="needs_you" size="sm" />
          <span className="text-[15px] font-semibold whitespace-nowrap text-strong">
            {decision.agentName}
            <span className="sr-only"> {proposal ? "proposes" : "handed this to you"}</span>
          </span>
        </span>
        <span className={cn("shrink-0 text-right text-sm font-medium", due.late ? "text-destructive-foreground" : due.soon ? "font-semibold text-state-selected-ink" : "text-muted-foreground")}>{due.late ? due.text : `Decide ${whenLabel(decision.deadline, now, timezone)}`}</span>
      </header>

      <div data-desk-sheet={item?.kind ?? "words"} className={cn(paper, TILT[index % TILT.length], "flex min-h-60 flex-1 flex-col justify-center", selected && "outline-3 outline-offset-2 outline-brand-500")}>
        {item ? (
          <>
            <h3 className="sr-only">{decision.title}</h3>
            <Sheet item={item} timezone={timezone} />
          </>
        ) : (
          <>
            <h3 className="font-heading text-[1.7rem] leading-[1.1] font-semibold tracking-[-0.035em] text-balance wrap-break-word">{decision.title}</h3>
            {decision.context.length > 0 ? (
              <dl className="mt-4 grid gap-2">
                {decision.context.map((fact) => {
                  const ref = fact.ref;
                  return (
                    <div key={`${fact.label}:${fact.value}`} className={cn(PLATE, "px-3.5 py-2.5 text-[15px] leading-snug")}>
                      <dt>{fact.label}</dt>
                      <dd className="font-semibold wrap-break-word">
                        {ref ? (
                          <button type="button" onClick={() => onOpen(ref)} className="text-left underline underline-offset-2 focus-visible:outline-2 focus-visible:outline-current">
                            {fact.value}
                          </button>
                        ) : (
                          fact.value
                        )}
                      </dd>
                    </div>
                  );
                })}
              </dl>
            ) : null}
          </>
        )}
      </div>

      <div className="mt-4 grid gap-2.5 px-1">
        {proposal ? (
          <p className="text-[15px] leading-snug whitespace-pre-line [overflow-wrap:anywhere] text-strong" data-authorizes>
            <span className="font-semibold">A yes means: </span>
            {decision.authorizes ?? `${decision.agentName} carries out exactly this, and nothing else.`}
          </p>
        ) : (
          <p className="text-[15px] leading-snug text-strong">{decision.situation}</p>
        )}

        {error ? (
          <p role="alert" className="rounded-xl border border-destructive/30 bg-destructive/5 px-3 py-2 text-sm text-destructive-foreground">
            {error}
          </p>
        ) : null}

        {proposal ? (
          <>
            <HoldButton label={item ? YES[item.kind] : "Hold to approve"} holdingLabel="Keep holding" busy={busy} onConfirm={() => onApprove(decision)} className="h-13 w-full rounded-2xl text-[17px] font-semibold max-sm:h-13" />
            <div className="flex flex-wrap gap-2.5 [&>*]:flex-1 [&_[data-slot=button]]:min-h-11 [&_[data-slot=button]]:w-full [&_[data-slot=button]]:rounded-2xl [&_[data-slot=button]]:text-base">
              <Button variant="outline" onClick={() => onOpen(decision.ref)}>
                Change it
              </Button>
              {decision.reasons ? (
                <div className="has-[form]:basis-full">
                  <ReasonPicker
                    key={skipRequest}
                    startOpen={skipRequest > 0}
                    label="Skip"
                    question="Why skip it? Optional, but it tells the agent what to avoid."
                    reasons={decision.reasons.skip}
                    confirm="Skip"
                    required={false}
                    variant="outline"
                    onSubmit={(picked) => onSkip(decision, picked)}
                  />
                </div>
              ) : null}
            </div>
            <details className="group/why text-[15px]">
              <summary className="flex min-h-11 cursor-pointer list-none items-center gap-1.5 rounded-lg font-medium text-muted-foreground hover:text-strong focus-visible:outline-2 focus-visible:outline-brand-500 [&::-webkit-details-marker]:hidden">
                Why {decision.agentName} asks
                <ChevronDown className="size-4 transition-transform group-open/why:rotate-180 motion-reduce:transition-none" aria-hidden />
              </summary>
              <div className="grid gap-3 pb-2 leading-relaxed text-foreground">
                {item ? <p className="font-medium text-strong">{decision.title}</p> : null}
                <p className="wrap-break-word">{decision.situation}</p>
                {decision.objective ? (
                  <p>
                    For your objective{" "}
                    <Link href={`/app/objectives/${decision.objective.id}`} className="font-medium text-brand-600 underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brand-500">
                      {decision.objective.title}
                    </Link>
                  </p>
                ) : null}
                {decision.run.length > 0 ? <RunTrace steps={decision.run} compact /> : null}
                <p>
                  <span className="font-semibold">If you wait: </span>
                  {decision.ifWaiting ?? "it expires at the deadline. It is never treated as approved."}
                </p>
              </div>
            </details>
          </>
        ) : (
          <Button variant="primary" className="h-13 rounded-2xl text-[17px]" onClick={() => onOpen(decision.ref)}>
            <LightningIcon aria-hidden />
            Decide
          </Button>
        )}
      </div>
    </article>
  );
}
