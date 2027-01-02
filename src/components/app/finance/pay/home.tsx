"use client";

/**
 * Finance › Team Pay, the front page: where this month's pay is. A ribbon falls from everything owed and paid to each place it
 * can be: to check, ready, on its way, held up, paid. The amounts on the cards add up to the panel. Nothing is paid from here:
 * each card opens the page where that is done.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Modal } from "@/components/app/modal";
import { OpenButton } from "@/components/app/open-button";
import { Answer, FIGURE, FOCUS, PAPER, RoundPress } from "@/components/app/white-glass";
import { CheckCircle2, ChevronRight, Clock, HandCoinsIcon, Hourglass, Plus, Search, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, usd } from "@/lib/app/finance";
import { monthName, monthStart } from "@/lib/app/pay-books";
import { runAnswer } from "@/lib/app/pay-flow";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { PayNote, Sandbox } from "../ach-parts";
import { jobs, PayFace } from "../pay-shared";
import type { RibbonLook } from "../pay-ribbons";
import { goTo, needsBank, stagesOf, stillOwed, USUAL_DAYS, usePay, whyWaiting, type PayNav } from "./data";
import { PaymentDialog } from "./dialogs";
import { FlowCard, RibbonFlow } from "./flow";
import { brief, Faces, first, people } from "./look";
import { MoreLinks } from "./more";

type Part = { id: string; title: string; icon: LucideIcon; cents: number; line: string; note: string; act: string; go: () => void; look: RibbonLook; bad?: boolean };

export function PayHome({ nav }: { nav: PayNav }) {
  const { companyId } = useCompany();
  const pay = usePay(null);
  const seen = useQuery(api.teamPay.overview, { companyId, filter: "review" });
  const [recording, setRecording] = useState(false);
  if (!pay || !seen) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-72 rounded-xl" /><Skeleton className="h-32 rounded-3xl" /><Skeleton className="h-60 rounded-3xl" /></div>;
  const { able, moving, data, banks, connect, today } = pay;
  const month = monthName(today);
  const readyCents = able.reduce((s, w) => s + w.readyCents, 0);
  // Someone who can be paid may still have a job that is paused: that part is held up too. What waits for approval is "to check".
  const heldOf = (w: (typeof data.contractors)[number]) => Math.max(0, stillOwed(w) - w.pendingReviewCents - (able.includes(w) ? w.readyCents : 0));
  const held = data.contractors.filter((w) => heldOf(w) > 0), heldCents = held.reduce((s, w) => s + heldOf(w), 0);
  const look = seen.rows.find((r) => r.flags.length);
  const missing = seen.totals.reviewMissing;
  const one = held.length === 1 ? held[0] : null;
  const parts: Part[] = [
    ...(seen.counts.review ? [{ id: "check", title: "To check", icon: Search, cents: seen.totals.reviewCents, line: jobs(seen.counts.review), note: look ? `${first(look.cleaner)}: ${look.flags[0]}` : missing ? `${missing} can't be worked out yet` : "nothing unusual", act: seen.counts.review === 1 ? "Check it" : "Check them", go: () => goTo(nav, { view: "check" }), look: "solid" as const }] : []),
    ...(readyCents ? [{ id: "ready", title: "Ready", icon: HandCoinsIcon, cents: readyCents, line: people(able.length), note: `approved, through ${calendarDate(data.period.to, false)}`, act: able.length === 1 ? `Pay ${first(able[0].name)}` : "Pay them", go: () => goTo(nav, { view: "run", ...USUAL_DAYS }), look: "solid" as const }] : []),
    ...(seen.totals.startedCents ? [{ id: "going", title: "On its way", icon: Clock, cents: seen.totals.startedCents, line: people(seen.totals.startedPeople), note: moving ? runAnswer(stagesOf(moving), moving.status === "scheduled" ? moving.scheduledWords : null) : "confirm each one when it arrives", act: "See where it is", go: () => (moving ? goTo(nav, { view: "runs", run: moving.batchId }) : goTo(nav, { view: "check", filter: "started" })), look: "solid" as const }] : []),
    ...(heldCents ? [{ id: "held", title: "Held up", icon: Hourglass, cents: heldCents, line: one ? one.name : people(held.length), note: whyWaiting(held[0], pay.byBank ? banks.get(held[0].cleanerId) : undefined), act: one && needsBank(connect, one) ? "Send the link" : "See why", go: () => (one && needsBank(connect, one) ? goTo(nav, { view: "bank" }) : one ? goTo(nav, { view: "person", cleaner: one.cleanerId }) : goTo(nav, { view: "people" })), look: "waiting" as const, bad: true }] : []),
    ...(seen.totals.paidThisMonthCents ? [{ id: "paid", title: "Paid", icon: CheckCircle2, cents: seen.totals.paidThisMonthCents, line: people(seen.totals.paidThisMonthPeople), note: seen.totals.paidThisMonthComplete ? `in ${month} so far, confirmed by you` : `the newest payments in ${month}; there are more than fit here`, act: "See the runs", go: () => goTo(nav, { view: "runs" }), look: "solid" as const }] : []),
  ];
  const total = parts.reduce((s, p) => s + p.cents, 0);
  const next = parts.find((p) => p.id === "ready") ?? parts.find((p) => p.id === "check") ?? parts.find((p) => p.id === "held");
  const names = data.contractors.map((w) => w.name), everyone = data.contractors.length + data.others.length;
  const others = seen.owed.filter((o) => data.others.some((x) => x.cleanerId === o.cleanerId));
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer
        over={<span className="flex items-center gap-2">Team pay {connect?.sandbox || (data.routes.live.ok && data.routes.sandbox) ? <Sandbox /> : null}</span>}
        title={parts.length ? `Where ${month}’s pay is.` : others.length ? "No contractor is owed anything." : "Nobody is owed anything."}
        actions={
          <>
            <RoundPress icon={Search} label="Find someone" onPress={() => goTo(nav, { view: "people" })} />
            {seen.owed.length ? <Button variant="outline" size="lg" onClick={() => setRecording(true)}><Plus aria-hidden /> Record a payment</Button> : null}
          </>
        }
      />
      {seen.noPay.length ? <PayNote title={`${seen.noPay.map((c) => c.name).slice(0, 3).join(", ")}${seen.noPay.length > 3 ? ` and ${seen.noPay.length - 3} more` : ""} ${seen.noPay.length === 1 ? "has" : "have"} no pay set`} action={<Button size="sm" variant="secondary" onClick={() => goTo(nav, { view: "person", cleaner: seen.noPay[0].id })}>Set pay</Button>}>Their jobs can&apos;t be worked out until you set how they&apos;re paid.</PayNote> : null}
      {data.partial ? <PayNote title="There is more pay than fits here">Some older records aren&apos;t in these figures. What is owed is never lost: pay or approve some of it, or look someone up.</PayNote> : null}
      {parts.length ? (
        <RibbonFlow
          label={`Where ${month}'s pay is`}
          flows={parts.map((p) => ({ id: p.id, cents: Math.max(p.cents, 1), look: p.look }))}
          panel={(wide) => (
            <div className="flex items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-sm text-muted-foreground">Owed and paid, {month} so far</p>
                <p className={cn(FIGURE, "mt-1.5", wide ? "text-[2.7rem]" : "text-[2rem]")}>{usd(total)}</p>
              </div>
              {everyone ? (
                <OpenButton onClick={() => goTo(nav, { view: "people" })} className={cn("flex shrink-0 items-center gap-3 rounded-2xl p-1.5 text-left hover:bg-brand-500/[.06]", FOCUS)}>
                  <Faces names={names} most={wide ? 5 : 3} size={wide ? "md" : "sm"} />
                  <span className={wide ? undefined : "sr-only"}>
                    <span className="block text-[0.95rem] font-semibold text-strong">{everyone} on your team</span>
                    <span className="block text-[13px] text-muted-foreground">{calendarDate(monthStart(today), false)} to today</span>
                  </span>
                </OpenButton>
              ) : null}
            </div>
          )}
        >
          {(card, wide) => parts.map((p) => <PartCard key={p.id} ref={card(p.id)} part={p} wide={wide} next={p === next} />)}
        </RibbonFlow>
      ) : (
        <div className={cn(PAPER, "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-6")}>
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground"><span className="block text-base font-semibold text-strong">{others.length ? "Contractor pay is settled." : "All settled."}</span>When a job is finished, each cleaner&apos;s pay for it comes here for you to check.</p>
          {pay.runs.length ? <Button variant="outline" onClick={() => goTo(nav, { view: "runs" })}>See past runs</Button> : null}
        </div>
      )}
      {others.length ? <p className="text-sm leading-snug text-muted-foreground"><span className="font-medium text-strong">Not part of contractor pay:</span> {others.map((o, i) => <span key={o.cleanerId}>{i ? ", " : ""}<OpenButton onClick={() => goTo(nav, { view: "person", cleaner: o.cleanerId })} className={cn("rounded font-medium text-brand-300 underline-offset-4 hover:underline", FOCUS)}>{o.cleaner}</OpenButton> {usd(o.cents)}</span>)}. Employees go through your payroll, and supplied workers through their company.</p> : null}
      <MoreLinks pay={pay} nav={nav} />
      {recording ? <RecordDialog owed={seen.owed} onClose={() => setRecording(false)} /> : null}
    </div>
  );
}

function PartCard({ ref, part: p, wide, next }: { ref: (el: HTMLElement | null) => void; part: Part; wide: boolean; next: boolean }) {
  const Icon = p.icon;
  if (!wide)
    return (
      <FlowCard ref={ref} trace={next}>
        <OpenButton onClick={p.go} aria-label={`${p.title}: ${usd(p.cents)}. ${p.act}`} className={cn("flex w-full items-center gap-3 rounded-3xl px-4.5 py-4 text-left", FOCUS)}>
          <span className="min-w-0 flex-1">
            <span className={cn("block text-sm font-semibold", p.bad ? "text-destructive-foreground" : "text-muted-foreground")}>{p.title}</span>
            <span className={cn(FIGURE, "mt-1.5 block text-2xl")}>{usd(p.cents)}</span>
            <span className="mt-2 block text-sm font-semibold text-strong">{p.line}</span>
            <span className="line-clamp-2 block text-[13px] leading-snug text-muted-foreground">{p.note}</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-brand-300" aria-hidden />
        </OpenButton>
      </FlowCard>
    );
  return (
    <FlowCard ref={ref} trace={next} className="flex flex-col p-5">
      <h2 className={cn("flex items-center justify-between text-base font-semibold tracking-[-0.02em]", p.bad ? "text-destructive-foreground" : "text-strong")}>{p.title}<Icon aria-hidden className="size-5 text-brand-300" /></h2>
      <p className={cn(FIGURE, "mt-3.5 text-[2.1rem]")}>{brief(p.cents)}</p>
      <p className="mt-3.5 truncate text-[0.95rem] font-semibold text-strong">{p.line}</p>
      <p className="mb-4 line-clamp-2 text-[13px] leading-snug text-muted-foreground">{p.note}</p>
      <Button variant={next ? "primary" : "outline"} size="lg" className="mt-auto w-full" onClick={p.go}>{p.act}</Button>
    </FlowCard>
  );
}

/** A payment the Owner made by hand: who it was to, then the jobs it covers. */
function RecordDialog({ owed, onClose }: { owed: readonly { cleanerId: Id<"cleaners">; cleaner: string; cents: number; count: number }[]; onClose: () => void }) {
  const [who, setWho] = useState<Id<"cleaners"> | null>(owed.length === 1 ? owed[0].cleanerId : null);
  if (who) return <PaymentDialog cleanerId={who} open onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title="Who did you pay?" description="Selestial doesn't send this money. Pay the way you usually do, then record it here.">
      <ul className="max-h-[60vh] divide-y divide-border overflow-y-auto rounded-xl border border-border">
        {owed.map((o) => (
          <li key={o.cleanerId}>
            <button type="button" onClick={() => setWho(o.cleanerId)} className={cn("flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-brand-500/[.05]", FOCUS)}>
              <PayFace name={o.cleaner} />
              <span className="min-w-0 flex-1"><span className="block truncate text-[0.95rem] font-semibold text-strong">{o.cleaner}</span><span className="block text-[13px] text-muted-foreground">{jobs(o.count)}</span></span>
              <span className="font-semibold text-strong tabular-nums">{usd(o.cents)}</span>
              <ChevronRight className="size-4 text-brand-300" aria-hidden />
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
}
