"use client";

/**
 * Finance › Team Pay › one person. A ribbon from this month to each place their pay is, and under it the same month as a
 * ledger. How they're paid, why anything waits and how to fix it, their statement, and pausing are one press away.
 */
import { useMutation, useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { FormError, useRun } from "@/components/app/form";
import { InputNotice } from "@/lib/app/request-error";
import { Modal } from "@/components/app/modal";
import { OpenButton } from "@/components/app/open-button";
import { Answer, FIGURE, FOCUS, PRESS, WHITE } from "@/components/app/white-glass";
import { CheckCircle2, ChevronRight, Clock, Copy, FileText, HandCoinsIcon, HistoryIcon, Mail, MessageSquareText, Pause, PercentIcon, Search, Wallet, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Disclosure } from "@/components/ui/fields";
import { Skeleton } from "@/components/ui/skeleton";
import { COPY_REFUSED, copyText } from "@/lib/app/clipboard";
import { calendarDate, moment, todayKey, usd } from "@/lib/app/finance";
import { booksOf, byMethod, monthName, monthStart } from "@/lib/app/pay-books";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { PayNote, STAGE_LOOK } from "../ach-parts";
import { jobs, PayFace } from "../pay-shared";
import type { RibbonLook } from "../pay-ribbons";
import { BookTable } from "./books";
import { goTo, needsBank, USUAL_DAYS, usePay, type PayNav } from "./data";
import { ConfirmPaidDialog, NoteDialog, PaymentDialog, PayMethod, ReasonDialog, SendStatementDialog, type Person } from "./dialogs";
import { FlowCard, RibbonFlow } from "./flow";
import { brief, first } from "./look";
import { PauseDialog, ResumeDialog } from "./pause";

type Payment = Person["payments"][number];
type Spot = { id: string; title: string; icon: LucideIcon; cents: number; note: string; look: RibbonLook; act?: { words: string; go: () => void }; second?: { words: string; go: () => void } };

export function PayPersonPage({ nav }: { nav: PayNav }) {
  const { companyId, timezone } = useCompany();
  const cleanerId = nav.params.get("cleaner") as Id<"cleaners">;
  const c = useQuery(api.teamPay.cleaner, { companyId, cleanerId });
  const pay = usePay(null);
  const cancel = useMutation(api.teamPay.cancelPayment);
  const [open, setOpen] = useState<"pay" | "how" | "statement" | "pause" | "link" | null>(null);
  const [resuming, setResuming] = useState<Id<"payHolds"> | null>(null);
  const [confirming, setConfirming] = useState<Payment | null>(null);
  const [canceling, setCanceling] = useState<Payment | null>(null);
  const [asking, setAsking] = useState<Payment | null>(null);
  const back = { label: "Back to your team", go: () => goTo(nav, { view: "people" }) };
  if (c === undefined || !pay) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-64 rounded-xl" /><Skeleton className="h-32 rounded-3xl" /><Skeleton className="h-80 rounded-2xl" /></div>;
  if (c === null) return <Answer over="Team pay" title="This person isn't on your team." back={back} />;

  const name = first(c.name), today = c.today, month = monthName(today);
  const w = pay.data.contractors.find((x) => x.cleanerId === cleanerId) ?? null, bank = pay.showsBanks ? pay.banks.get(cleanerId) ?? null : null;
  const payable = !w ? "hand" : pay.able.includes(w) ? "run" : pay.readyNow.includes(w) ? "yourself" : "no";
  const review = c.rows.filter((r) => r.status === "calculated" || r.status === "needs_review");
  // What the server says of each: money still with the company's bank isn't "sent", and one that came back isn't paid.
  const payments = c.payments.map((p) => ({ ...p, waiting: p.status === "started" && p.stage !== "started" && p.stage !== "sent", back: p.status === "paid" && p.stage === "returned", date: p.paidOn ?? todayKey(timezone, p.startedAt) }));
  const books = booksOf({ jobs: c.rows, payments: payments.map((p) => ({ id: p.id, status: p.back ? ("canceled" as const) : p.status, amountCents: p.amountCents, date: p.date, method: p.method, waiting: p.waiting })), from: monthStart(today), to: today });
  const mine = payments.filter((p) => p.status === "started" || (p.status === "paid" && !p.back && p.date >= monthStart(today)));
  // A few cards, and the panel still counts them all: past three, the last card is the rest.
  const shown = mine.length > 3 ? mine.slice(0, 2) : mine, rest = mine.slice(shown.length);
  const openJob = (id: Id<"earnings">) => goTo(nav, { view: "check", earning: id, filter: "all" });
  const openPayment = (p: Payment) => (p.batchId ? goTo(nav, { view: "runs", run: p.batchId }) : p.status === "started" ? setConfirming(p) : undefined);
  const spots: Spot[] = [
    ...(c.owedCents ? [{ id: "owed", title: "Owed now", icon: HandCoinsIcon, cents: c.owedCents, note: w && payable === "run" && w.readyCents < c.owedCents ? `${usd(w.readyCents)} is ready` : `${jobs(c.rows.filter((r) => r.owedCents > 0).length)}, approved`, look: payable === "no" ? ("waiting" as const) : ("solid" as const), act: payable === "run" ? { words: `Pay ${name} ${brief(w!.readyCents)}`, go: () => goTo(nav, { view: "run", who: cleanerId, ...USUAL_DAYS }) } : payable === "yourself" ? { words: `Pay ${name} yourself`, go: () => goTo(nav, { view: "run", who: cleanerId, ...USUAL_DAYS }) } : { words: "Record a payment", go: () => setOpen("pay") } }] : []),
    ...(review.length ? [{ id: "check", title: "To check", icon: Search, cents: review.reduce((s, r) => s + (r.totalCents ?? 0), 0), note: review[0].flags[0] ?? jobs(review.length), look: "waiting" as const, act: { words: review.length === 1 ? "Check it" : "Check them", go: () => openJob(review[0].id) } }] : []),
    ...shown.map((p): Spot => p.status === "started"
      ? { id: p.id, title: calendarDate(p.date, false), icon: Clock, cents: p.amountCents, note: p.waiting ? STAGE_LOOK[p.stage]?.label ?? "On its way" : "Sent, not confirmed yet", look: "solid", act: p.batchId ? { words: "See that run", go: () => openPayment(p) } : { words: "It arrived", go: () => setConfirming(p) }, second: p.waiting ? undefined : { words: `Ask ${name}`, go: () => setAsking(p) } }
      : { id: p.id, title: calendarDate(p.date, false), icon: CheckCircle2, cents: p.amountCents, note: `${name} got it`, look: "solid", act: p.batchId ? { words: "See that run", go: () => openPayment(p) } : undefined }),
    ...(rest.length ? [{ id: "rest", title: `${rest.length} more`, icon: HistoryIcon, cents: rest.reduce((s, p) => s + p.amountCents, 0), note: `payments this ${month}, in the list below`, look: "solid" as const }] : []),
  ];
  const total = spots.reduce((s, x) => s + x.cents, 0);
  const facts = [{ label: "How they're paid", value: c.payWords }, ...(bank?.ready && bank.bank ? [{ label: "Bank", value: bank.bank.replace(/^Bank /, "") }] : w?.method ? [{ label: "Paid to", value: `${w.method.label}${w.method.verified ? "" : ", not verified"}` }] : []), ...(c.yearCents === null ? [] : [{ label: `Earned in ${today.slice(0, 4)}`, value: usd(c.yearCents) }])];
  const reasons = w ? [...w.reasons.map((r) => ({ key: r.code, title: r.words, words: r.resolve })), ...(bank && !bank.ready ? [{ key: "bank", title: bank.words, words: `${bank.next ?? ""} You can still pay ${name} yourself and record it.` }] : [])] : [];
  const parts: { icon: LucideIcon; label: string; go: () => void }[] = [
    { icon: FileText, label: "Statement", go: () => setOpen("statement") },
    { icon: PercentIcon, label: "How they're paid", go: () => setOpen("how") },
    ...(c.owedCents ? [{ icon: Wallet, label: "Record a payment", go: () => setOpen("pay") }] : []),
    ...(w?.route === "contractor" ? [{ icon: Pause, label: "Pause their pay", go: () => setOpen("pause") }] : []),
  ];
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer over={c.engagement === "employee" ? "Employee" : c.engagement === "subcontractor" ? "Through a subcontractor company" : "Contractor"} title={<span className="flex items-center gap-3"><PayFace name={c.name} size="md" />{c.name}</span>} back={back} />
      {!c.pay && c.engagement !== "subcontractor" ? <PayNote alert title={`${name} has no pay set`} action={<Button size="sm" variant="secondary" onClick={() => setOpen("how")}>Set it</Button>}>Their jobs can&apos;t be worked out until you set how they&apos;re paid.</PayNote> : null}
      {reasons.map((r) => <PayNote key={r.key} title={r.title} action={r.key === "bank" && w && needsBank(pay.connect, w) ? <Button size="sm" variant="secondary" onClick={() => setOpen("link")}>Send {name} the link</Button> : undefined}>{r.words}</PayNote>)}
      {w?.holds.map((h) => <PayNote key={h.holdId} title={`Paused (${h.scope.toLowerCase()}): ${h.reason}`} action={<Button size="sm" variant="secondary" onClick={() => setResuming(h.holdId)}>Resume</Button>}>{h.reviewer} reviews by {calendarDate(h.reviewOn, false)}{h.overdue ? ", which has passed" : ""}. What&apos;s owed stays owed.</PayNote>)}
      {w?.warnings.map((line) => <p key={line} className="text-[13px] text-muted-foreground">{line}</p>)}
      {spots.length ? (
        <RibbonFlow
          label={`Where ${name}'s pay is`}
          flows={spots.map((s) => ({ id: s.id, cents: Math.max(1, s.cents), look: s.look }))}
          panel={(wide) => (
            <div className="flex flex-wrap items-center justify-between gap-x-8 gap-y-3">
              <div><p className="text-sm text-muted-foreground">Owed and paid, {month} so far</p><p className={cn(FIGURE, "mt-1.5", wide ? "text-[2.7rem]" : "text-[2rem]")}>{usd(total)}</p></div>
              <dl className="flex flex-wrap gap-x-7 gap-y-2">{facts.map((f) => <div key={f.label}><dt className="text-[13px] text-muted-foreground">{f.label}</dt><dd className="text-[0.95rem] font-semibold text-strong tabular-nums">{f.value}</dd></div>)}</dl>
            </div>
          )}
        >
          {(card, wide) => spots.map((s, i) => (
            <FlowCard key={s.id} ref={card(s.id)} trace={i === 0} className={cn("flex", wide ? "flex-col p-5" : "items-center gap-3 px-4.5 py-4")}>
              <div className="min-w-0 flex-1">
                <h2 className="flex items-center justify-between text-[0.95rem] font-semibold tracking-[-0.015em] text-strong">{s.title}{wide ? <s.icon aria-hidden className="size-5 text-brand-300" /> : null}</h2>
                <p className={cn(FIGURE, wide ? "mt-3 text-[2.1rem]" : "mt-2 text-2xl")}>{wide ? brief(s.cents) : usd(s.cents)}</p>
                <p className={cn("line-clamp-2 text-sm leading-snug text-muted-foreground", wide ? "mt-3 mb-4" : "mt-1.5")}>{s.note}</p>
              </div>
              {s.act ? <div className={cn("flex gap-2", wide ? "mt-auto" : "shrink-0 flex-col")}><Button variant={i === 0 ? "primary" : "outline"} size={wide ? "lg" : "sm"} className={wide ? "min-w-0 flex-1" : undefined} onClick={s.act.go}><span className="truncate">{wide ? s.act.words : s.act.words.replace(/^Pay .*/, "Pay")}</span></Button>{s.second ? <Button variant="outline" size={wide ? "lg" : "sm"} onClick={s.second.go}>{s.second.words}</Button> : null}</div> : null}
            </FlowCard>
          ))}
        </RibbonFlow>
      ) : <p className={cn("rounded-3xl px-5 py-6 text-sm text-muted-foreground", WHITE)}><span className="block text-base font-semibold text-strong">{name} isn&apos;t owed anything.</span>Their next finished job shows here.</p>}
      <nav aria-label={`More about ${name}'s pay`} className="flex flex-wrap gap-2">
        {parts.map(({ icon: Icon, label, go }) => <OpenButton key={label} onClick={go} className={cn("inline-flex min-h-10 items-center gap-2 rounded-xl px-3.5 text-sm font-semibold text-strong pointer-coarse:min-h-11", PRESS)}><Icon aria-hidden className="size-4 text-brand-300" /> {label}</OpenButton>)}
      </nav>
      <section aria-labelledby="pay-month" className="grid gap-3">
        <h2 id="pay-month" className="text-xl font-semibold tracking-[-0.03em] text-strong">{name}’s {month}</h2>
        <BookTable books={books} title={month} onOpen={(l) => { if (l.kind === "job") openJob(l.id as Id<"earnings">); else { const p = c.payments.find((x) => x.id === l.id); if (p) openPayment(p); } }} />
        {review.length ? <p className="text-[13px] text-muted-foreground">{jobs(review.length)} still to check {review.length === 1 ? "isn't" : "aren't"} counted until you approve {review.length === 1 ? "it" : "them"}.</p> : null}
      </section>
      <Disclosure title="Every job and payment" summary={`${jobs(c.rows.length)} in 120 days, ${c.payments.length} payment${c.payments.length === 1 ? "" : "s"}`}>
        <div className="grid gap-5 pt-1 pb-2 @4xl/main:grid-cols-2">
          <section aria-label="Jobs" className="grid content-start gap-1.5">
            <h3 className="text-sm font-semibold text-strong">Jobs</h3>
            {c.rows.length ? <ul>{c.rows.map((r) => (
              <li key={r.id} className="border-t border-[#ece9f5] first:border-t-0 dark:border-white/10">
                <OpenButton onClick={() => openJob(r.id)} className={cn("flex w-full items-center gap-3 rounded-lg px-1.5 py-2.5 text-left text-sm hover:bg-brand-500/[.05]", FOCUS)}><span className="min-w-0 flex-1"><span className="block truncate font-medium text-strong">{r.service}, {r.day}</span><span className="block text-[13px] text-muted-foreground">{r.statusWords}</span></span><span className="font-medium text-strong tabular-nums">{r.totalCents === null ? "Not worked out" : usd(r.totalCents)}</span><ChevronRight aria-hidden className="size-3.5 text-brand-300" /></OpenButton>
              </li>))}</ul> : <p className="text-sm text-muted-foreground">No finished jobs yet.</p>}
          </section>
          <section aria-label="Payments" className="grid content-start gap-1.5">
            <h3 className="text-sm font-semibold text-strong">Payments</h3>
            {payments.length ? <ul>{payments.map((p) => (
              <li key={p.id} className="flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-[#ece9f5] px-1.5 py-2.5 text-sm first:border-t-0 dark:border-white/10">
                <span className="min-w-0 flex-1 basis-40"><span className="block font-medium text-strong tabular-nums">{usd(p.amountCents)} by {byMethod(p.method)}, {jobs(p.jobs)}</span><span className="block text-[13px] text-muted-foreground">{p.back ? `Came back after you confirmed it ${calendarDate(p.paidOn)}. It is owed again` : p.status === "paid" ? `Paid ${calendarDate(p.paidOn)}` : p.status === "started" ? `Started ${moment(p.startedAt, timezone)}, ${p.waiting ? "not sent yet" : "not confirmed"}` : `Canceled: ${p.canceled}`}{p.reference ? `, ${p.reference}` : ""}</span></span>
                {p.status === "started" && !p.waiting ? <><Button size="sm" variant="secondary" onClick={() => setConfirming(p)}>It arrived</Button>{p.sent ? null : <Button size="sm" variant="ghost" onClick={() => setCanceling(p)}>Cancel</Button>}</> : null}
                {p.batchId ? <Button size="sm" variant="ghost" onClick={() => openPayment(p)}>Its run</Button> : null}
              </li>))}</ul> : <p className="text-sm text-muted-foreground">No payments yet.</p>}
          </section>
        </div>
      </Disclosure>

      {open === "link" ? <NoteDialog about={{ kind: "bank", cleanerId }} title={`Send ${name} the link`} onClose={() => setOpen(null)} /> : null}
      {open === "pay" ? <PaymentDialog cleanerId={cleanerId} open onClose={() => setOpen(null)} /> : null}
      {open === "how" ? <Modal open onClose={() => setOpen(null)} title={`How ${name} is paid`} description="Jobs already worked keep the pay they were worked out with."><PayMethod cleaner={c} /></Modal> : null}
      {open === "statement" ? <StatementDialog person={c} onClose={() => setOpen(null)} /> : null}
      {open === "pause" && w ? <PauseDialog worker={w} onClose={() => setOpen(null)} onDone={() => setOpen(null)} /> : null}
      {resuming ? <ResumeDialog hold={{ holdId: resuming, name: c.name }} onClose={() => setResuming(null)} /> : null}
      {confirming ? <ConfirmPaidDialog payment={confirming} cleaner={c.name} onClose={() => setConfirming(null)} /> : null}
      {asking ? <NoteDialog about={{ kind: "receipt", paymentId: asking.id }} title={`Ask ${name} if it arrived`} onClose={() => setAsking(null)} /> : null}
      <ReasonDialog open={canceling !== null} onClose={() => setCanceling(null)} title={canceling ? `Cancel the ${usd(canceling.amountCents)} payment` : "Cancel payment"} description="For a payment that didn't go through. The jobs it covered go back to approved, not paid." label="What happened" action="Cancel the payment" onSubmit={(reason) => cancel({ companyId, paymentId: canceling!.id, reason })} />
    </div>
  );
}

/** Their private page of jobs, pay and payments: text it, email it, or copy it. */
function StatementDialog({ person: c, onClose }: { person: Person; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const issue = useMutation(api.teamPay.issueStatement);
  const { busy, error, run } = useRun();
  const [send, setSend] = useState<null | "sms" | "email">(null);
  const [copied, setCopied] = useState(false);
  if (send) return <SendStatementDialog cleanerId={c.id} channel={send} onClose={onClose} />;
  return (
    <Modal open onClose={onClose} title={`${first(c.name)}'s statement`} description="A private page showing only their own jobs, pay and payments for the last 90 days.">
      {!c.statement.configured ? <p className="text-sm text-muted-foreground">Private links aren&apos;t switched on for this deployment yet.</p> : (
        <div className="grid gap-3">
          <div className="flex flex-wrap gap-2">
            <Button variant="primary" disabled={!c.channels.sms.address} onClick={() => setSend("sms")}><MessageSquareText aria-hidden /> Text it</Button>
            <Button variant="outline" disabled={!c.channels.email.address} onClick={() => setSend("email")}><Mail aria-hidden /> Email it</Button>
            <Button variant="outline" loading={busy} onClick={() => void run(async () => {
              const url = c.statement.url ?? (await issue({ companyId, cleanerId: c.id })).url;
              if (!(await copyText(url))) throw new InputNotice(COPY_REFUSED);
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            })}><Copy aria-hidden /> {copied ? "Copied" : "Copy link"}</Button>
            {c.statement.url ? <Button variant="ghost" disabled={busy} onClick={() => void run(() => issue({ companyId, cleanerId: c.id }))}>New link</Button> : null}
          </div>
          {c.statement.expiresAt ? <p className="text-[13px] text-muted-foreground">The current link works until {moment(c.statement.expiresAt, timezone)}. Making a new one closes it.</p> : null}
          <FormError message={error} />
        </div>
      )}
    </Modal>
  );
}
