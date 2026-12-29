"use client";

/**
 * Finance › Team Pay › Pay run (docs/finance/pay-run-page.md). The answer first: what the company has, and a ribbon to each
 * person as thick as their pay. When nobody new is ready, the page follows the run under way instead. Everything else is one
 * press away: a card opens the person, and the small links hold autopay, past runs, the numbers, bank transfers and the
 * reminder. Pressing Pay chooses those people and opens the review; nothing is chosen, approved or sent before that, and the
 * server checks the money again before each run. The reminder never pays anything.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { GLASS } from "@/components/app/glass";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { Modal } from "@/components/app/modal";
import { VioletPanel, onViolet, onVioletQuiet } from "@/components/app/one-answer";
import { OpenButton } from "@/components/app/open-button";
import { SmallHeadline, SmallLinks, type SmallLink } from "@/components/app/small-page";
import { useNow } from "@/components/app/use-now";
import { BarChart3, Bell, CalendarIcon, ChevronDown, Clock, ExternalLink, RefreshCw, Wallet } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { RadioGroup } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { moment, todayKey, usd } from "@/lib/app/finance";
import { CARDS, columnsFor, runAnswer, underWay } from "@/lib/app/pay-flow";
import { cn } from "@/lib/utils";

import { api } from "../../../../convex/_generated/api";
import type { Id } from "../../../../convex/_generated/dataModel";
import { PayNote, Sandbox, STAGE_LOOK } from "./ach-parts";
import { runFee } from "../../../../convex/lib/finance/connectFees";
import { connectNote, ConnectSetup, useBackFromBank, useConnectSetup, type ConnectView } from "./connect-setup";
import { AchSetup, stepsLeft, useAchRefresh, useAchSetup, type AchSetupView, type ContractorBank as Bank } from "./ach-setup";
import { Autopay } from "./autopay";
import { PayPerson } from "./pay-person";
import { NARROW, Ribbons, useCardBoxes, type RibbonFor } from "./pay-ribbons";
import { PayReview, type Chosen, type Route } from "./pay-review";
import { Ask, PayRuns, type Asking, type Batch } from "./pay-runs";
import { addDays, jobs, PayFace, PaySheet, periodWords, quiet, type PayView, type Period, type Worker } from "./pay-shared";

type Part = "autopay" | "runs" | "numbers" | "setup";

/** Whole dollars in a headline or a button, cents only when there are any. The exact amount is on the card and in the review. */
const brief = (cents: number) => (cents % 100 ? usd(cents) : usd(cents).replace(/\.00$/, ""));
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const stageOf = (r: Batch["recipients"][number]) => r.transfer?.stage ?? (r.status === "paid" ? "receipt_confirmed" : r.status === "canceled" ? "canceled" : "started");

export function PayRelease({ period, onPeriod }: { period: Period | null; onPeriod: (period: Period) => void }) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const today = todayKey(timezone);
  const chosen = period ?? { from: addDays(today, -14), to: addDays(today, -1) };
  const data = useQuery(api.payRelease.view, now ? { companyId, ...chosen, asOf: now } : "skip");
  const setup = useAchSetup();
  const connect = useConnectSetup();
  const back = useBackFromBank();
  const runs = useQuery(api.payRelease.batches, { companyId });
  const autopay = useQuery(api.payAutopay.panel, now ? { companyId, asOf: now } : "skip");
  // Nobody is ever chosen for the Owner: this is empty until they press Pay, and resuming a pause chooses nobody.
  const [review, setReview] = useState<{ people: Chosen[]; start?: Route } | null>(null);
  const [part, setPart] = useState<Part | null>(back ? "setup" : null);
  const [person, setPerson] = useState<Id<"cleaners"> | null>(null);
  const [asking, setAsking] = useState<Asking>(null);
  const [days, setDays] = useState(false);
  const [reminding, setReminding] = useState(false);

  if (!data || !setup || connect === undefined || !runs || !autopay) return <div className="grid gap-5"><Skeleton className="h-12 w-64 rounded-xl" /><Skeleton className="h-32 rounded-[1.5rem]" /><Skeleton className="h-52 rounded-[1.35rem]" /></div>;

  const banks = new Map<string, Bank>((connect ?? setup).contractors.map((c) => [c.cleanerId, c]));
  const readyNow = data.contractors.filter((w) => w.eligible && w.readyCents > 0);
  // By bank when the company can send and Stripe can pay at least one of them, or can't be asked just now: who it can pay isn't
  // known then, so everyone stays in view and nothing can be sent. Otherwise the Owner pays, and this records it.
  const answered = setup.balance?.ok === true;
  const charging = connect !== null && connect.bank.ok && data.routes.connect.ok;
  const moving = runs.find((b) => b.status !== "canceled" && underWay(b.recipients.map(stageOf))) ?? null;
  // A bank transfer takes about a week, so while one is on its way it stays the answer, not the one person who isn't in it.
  const byBank = connect ? charging && (moving !== null || readyNow.some((w) => banks.get(w.cleanerId)?.ready)) : data.routes.live.ok && (!answered || readyNow.some((w) => banks.get(w.cleanerId)?.ready));
  const able = byBank && (connect || answered) ? readyNow.filter((w) => banks.get(w.cleanerId)?.ready) : readyNow;
  const waiting = data.contractors.filter((w) => !able.includes(w) && w.outstandingCents - w.inFlightCents > 0);
  const current = able.length ? null : moving;
  const open = data.contractors.find((w) => w.cleanerId === person) ?? null;
  const pay = (who: Worker[], start?: Route) => setReview({ people: who.map((w) => ({ cleanerId: w.cleanerId, name: w.name })), start });

  const canSetUp = connect !== null || setup.configured;
  const view = { data, setup, connect, canSetUp, able, waiting, byBank, pay: () => pay(able), open: setPerson, show: setPart };
  const nobody = data.partial ? "Nobody is ready to pay." : waiting.length ? "Nobody is ready to pay yet." : "Nobody is owed anything new.";
  const title = able.length ? <ReadyTitle {...view} /> : current ? runAnswer(current.recipients.map(stageOf), current.status === "scheduled" ? current.scheduledWords : null) : nobody;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5 [--color-warning-foreground:var(--state-selected-ink)] [--warning-foreground:var(--state-selected-ink)]">
      {data.reminder ? <Reminder reminder={data.reminder} onPeriod={onPeriod} /> : null}
      <SmallHeadline
        heading="h2"
        over={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            Pay run
            <OpenButton onClick={() => setDays(true)} aria-label={`Days: ${periodWords(chosen)}. Change`} className={cn(quiet, "inline-flex min-h-6 items-center gap-1")}>
              {periodWords(chosen)} <ChevronDown aria-hidden className="size-3.5" />
            </OpenButton>
            {(connect ? charging && connect.sandbox : data.routes.live.ok && data.routes.sandbox) ? <Sandbox /> : null}
          </span>
        }
        title={title}
      />
      {data.partial ? <PayNote title="There is more pay than fits here">Some older records aren&apos;t in these figures. What is owed is never lost: pay or approve some of it, or look someone up under Jobs to approve.</PayNote> : null}
      {able.length ? <ReadyFlow {...view} /> : current ? <RunFlow batch={current} waiting={waiting} open={setPerson} ask={setAsking} show={setPart} /> : waiting.length ? <Waiting waiting={waiting} banks={banks} byBank={byBank} open={setPerson} /> : <Quiet show={setPart} hasRuns={runs.length > 0} />}
      {data.others.length ? <p className="text-[13px] leading-snug text-muted-foreground"><span className="font-medium text-strong">Not in a contractor pay run.</span> {data.others.map((o) => `${o.name}: ${o.reasons[0]?.words ?? ""}`).join(" ")}</p> : null}
      <SmallLinks label="More about this pay run" links={links({ setup, connect, runs, autopay, schedule: data.schedule, show: setPart, remind: () => setReminding(true) })} />

      {review ? <PayReview period={chosen} people={review.people} start={review.start} routes={data.routes} methods={data.methods} onSetup={canSetUp ? () => { setReview(null); setPart("setup"); } : undefined} onClose={() => setReview(null)} onDone={() => setReview(null)} /> : null}
      {open && !review ? <PayPerson worker={open} period={chosen} bank={charging || data.routes.live.ok ? banks.get(open.cleanerId) ?? null : null} payable={able.includes(open) ? "run" : readyNow.includes(open) ? "yourself" : "no"} onPay={() => { setPerson(null); pay([open], able.includes(open) ? undefined : "outside"); }} onClose={() => setPerson(null)} /> : null}
      {part === "autopay" ? <PaySheet wide title="Autopay" onClose={() => setPart(null)}><Autopay /></PaySheet> : null}
      {part === "runs" ? <PaySheet wide title="Past runs" onClose={() => setPart(null)}><PayRuns /></PaySheet> : null}
      {part === "setup" && connect ? <PaySheet wide over={connect.sandbox ? <Sandbox /> : undefined} title="Bank transfers" onClose={() => setPart(null)}><ConnectSetup data={connect} /></PaySheet> : null}
      {part === "setup" && !connect && setup.configured ? <PaySheet wide over={setup.sandbox ? <Sandbox /> : undefined} title="Bank transfers from your own Stripe account" onClose={() => setPart(null)}><AchSetup data={setup} /></PaySheet> : null}
      {part === "numbers" ? <PaySheet over={<>Pay run, {periodWords(chosen)}</>} title="The numbers" onClose={() => setPart(null)}><Numbers data={data} open={(id) => { setPart(null); setPerson(id); }} /></PaySheet> : null}
      {asking ? <Ask asking={asking} onClose={() => setAsking(null)} /> : null}
      {days ? <DaysDialog chosen={chosen} timezone={data.timezone} onPeriod={onPeriod} onClose={() => setDays(false)} /> : null}
      {reminding ? <ScheduleDialog current={data.schedule} onClose={() => setReminding(false)} /> : null}
    </div>
  );
}

/** The ways to everything else, each saying what is behind it now. */
function links({ setup, connect, runs, autopay, schedule, show, remind }: { setup: AchSetupView; connect: ConnectView | null; runs: Batch[]; autopay: FunctionReturnType<typeof api.payAutopay.panel>; schedule: PayView["schedule"]; show: (part: Part) => void; remind: () => void }): SmallLink[] {
  const stages = runs.flatMap((b) => b.recipients.map((r) => ({ stage: stageOf(r), action: r.transfer?.action })));
  const fix = stages.filter((s) => s.stage === "needs_attention" || s.stage === "unknown").length;
  const confirm = stages.filter((s) => s.action === "confirm_receipt").length;
  const next = autopay.plan?.next[0];
  return [
    ...(autopay.connected || autopay.plan ? [{ icon: RefreshCw, label: "Autopay", note: autopay.plan?.status === "active" ? (next ? `next ${next.words.split(",").slice(0, 2).join(",")}` : "on") : autopay.plan?.status === "paused" ? "paused" : "off", flag: autopay.plan?.status === "paused" || Boolean(autopay.plan?.warning), onPress: () => show("autopay") }] : []),
    { icon: Clock, label: "Past runs", note: fix ? `${fix} to look at` : confirm ? `${confirm} to confirm` : runs.length ? null : "none yet", flag: fix + confirm > 0, onPress: () => show("runs") },
    { icon: BarChart3, label: "The numbers", onPress: () => show("numbers") },
    ...(connect ? [{ icon: Wallet, label: "Bank transfers", ...connectNote(connect), onPress: () => show("setup") }] : setup.configured ? [{ icon: Wallet, label: "Bank transfers", note: setup.ready && !stepsLeft(setup) ? "ready" : `${stepsLeft(setup)} to do`, flag: stepsLeft(setup) > 0, onPress: () => show("setup") }] : []),
    { icon: Bell, label: "Reminder", note: schedule.next ? schedule.next.words : "off", onPress: remind },
  ];
}

type ReadyProps = { data: PayView; setup: AchSetupView; connect: ConnectView | null; /** Whether there is anything about bank transfers for this company to open. */ canSetUp: boolean; able: Worker[]; waiting: Worker[]; byBank: boolean; pay: () => void; open: (id: Id<"cleaners">) => void; show: (part: Part) => void };

/** What paying everyone here needs from the company's own account. The review and the server work it out again before anything is sent. */
function funding({ setup, connect, able, byBank }: Pick<ReadyProps, "setup" | "connect" | "able" | "byBank">) {
  const payCents = able.reduce((s, w) => s + w.readyCents, 0);
  if (!byBank) return { kind: "outside" as const, payCents };
  if (connect?.bank.ok) {
    const first = new Set(connect.contractors.filter((c) => c.firstThisMonth).map((c) => c.cleanerId));
    const fee = runFee(able.map((w) => ({ cents: w.readyCents, first: first.has(w.cleanerId) })), connect.feesDueCents);
    return { kind: "charge" as const, payCents, feeCents: fee.cents + fee.payoutCents + connect.feesDueCents, bank: connect.bank };
  }
  const balance = setup.balance, buffer = (setup.limits?.bufferPerTransferCents ?? 0) * able.length;
  if (!balance?.ok) return { kind: "unknown" as const, payCents, buffer, words: balance && "words" in balance ? balance.words : null };
  const left = balance.availableCents - balance.committedCents - payCents - buffer;
  return { kind: left < 0 ? ("short" as const) : ("covered" as const), payCents, buffer, balance, left };
}

function ReadyTitle(props: ReadyProps) {
  const f = funding(props), n = props.able.length;
  const all = n === 1 ? props.able[0].name : props.waiting.length ? people(n) : "everyone";
  if (f.kind === "unknown") return "Stripe hasn't confirmed your balance.";
  if (f.kind === "short") return <>{brief(-f.left)} short to pay {all}.</>;
  if (f.kind === "covered" || f.kind === "charge") return <>You can pay {all}.</>;
  return <>{brief(f.payCents)} is ready for {n === 1 ? props.able[0].name : people(n)}.</>;
}

function ReadyFlow(props: ReadyProps) {
  const { timezone } = useCompany();
  const { setup, connect, canSetUp, able, waiting, byBank, pay, open, show } = props;
  const f = funding(props), again = useAchRefresh();
  const [all, setAll] = useState(false);
  const shown = all || able.length <= CARDS ? able : able.slice(0, CARDS - 1), rest = able.slice(shown.length);
  const restCents = rest.reduce((s, w) => s + w.readyCents, 0);
  const banks = new Map<string, Bank>((connect ?? setup).contractors.map((c) => [c.cleanerId, c]));
  const look = f.kind === "covered" || f.kind === "charge" || f.kind === "outside" ? "solid" : "waiting";
  const flows: RibbonFor[] = [
    ...shown.map((w) => ({ id: w.cleanerId as string, cents: w.readyCents, look }) as const),
    ...(rest.length ? [{ id: "more", cents: restCents, look } as const] : []),
  ];
  const kept: RibbonFor | null = f.kind === "covered" ? { id: "stays", cents: Math.min(f.left, f.payCents), look: "rest" } : null;
  const payWords = able.length === 1 ? `Pay ${able[0].name}, ${brief(f.payCents)}` : `Pay ${people(able.length)}, ${brief(f.payCents)}`;
  const funds = setup.steps.find((s) => s.id === "funds")?.link;
  const panel = (keeps: boolean) =>
    f.kind === "charge" ? (
      <Panel label={`From ${f.bank.name} ending ${f.bank.last4}`} amount={usd(f.payCents)} words={`Your bank is charged once, after you approve, with ${usd(f.feeCents)} in fees. Contractors are paid when it clears.`}>
        <button type="button" className={cn(onViolet, "min-h-12")} onClick={pay}>{payWords}</button>
      </Panel>
    ) : f.kind === "outside" ? (
      <Panel label="Ready to pay" amount={usd(f.payCents)} words={<>You pay them yourself and record it here.{canSetUp ? <> <OpenButton onClick={() => show("setup")} className="rounded font-semibold text-white underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-white">Pay by bank transfer instead</OpenButton></> : null}</>}>
        <button type="button" className={cn(onViolet, "min-h-12")} onClick={pay}>{payWords}</button>
      </Panel>
    ) : f.kind === "unknown" ? (
      <Panel label="Ready in Stripe" amount="Balance unavailable" words={f.words ?? "Nothing can be sent until Stripe confirms what is there."} error={again.error}>
        <button type="button" className={cn(onViolet, "min-h-12")} disabled={again.busy} onClick={() => void again.check()}><RefreshCw aria-hidden className={cn("size-4", again.busy && "animate-spin motion-reduce:animate-none")} /> Check with Stripe</button>
        <button type="button" className={onVioletQuiet} onClick={pay}>Review anyway</button>
      </Panel>
    ) : (
      <Panel
        label="Ready in Stripe"
        amount={usd(f.balance.availableCents)}
        error={again.error}
        words={[
          f.kind === "short" ? `${usd(f.payCents + f.buffer)} needed, with a ${usd(f.buffer)} fee buffer` : null,
          f.kind === "covered" && !keeps ? `${usd(f.left)} stays with you, with ${usd(f.buffer)} set aside for fees` : null,
          f.balance.committedCents ? `${usd(f.balance.committedCents)} set aside for other runs` : null,
          f.balance.inboundPendingCents ? `${usd(f.balance.inboundPendingCents)} more is still clearing` : null,
          f.balance.checkedAt ? `Checked ${moment(f.balance.checkedAt, timezone, true)}` : null,
        ].filter(Boolean).join(". ")}
      >
        {f.kind === "covered" ? <button type="button" className={cn(onViolet, "min-h-12")} onClick={pay}>{payWords}</button> : (
          <>
            {funds ? <a href={funds.href} target="_blank" rel="noreferrer" className={cn(onViolet, "min-h-12")}>{funds.label} <ExternalLink aria-hidden className="size-4" /><span className="sr-only">(opens in a new tab)</span></a> : null}
            <button type="button" className={onVioletQuiet} disabled={again.busy} onClick={() => void again.check()}>Check again</button>
            <button type="button" className={onVioletQuiet} onClick={pay}>Pay some of them</button>
          </>
        )}
      </Panel>
    );
  return (
    <Flow shown={[...flows.map((x) => `${x.id}${x.look}`), waiting.length].join()} count={flows.length + waiting.length} flows={flows} kept={kept} panel={panel}>
      {(card, keeps) => (
        <>
          {shown.map((w) => <PersonCard key={w.cleanerId} ref={card(w.cleanerId)} name={w.name} line={`${jobs(w.items.filter((i) => i.state === "ready").length)}, ${(byBank ? banks.get(w.cleanerId)?.bank?.replace("Bank ending", "bank") : null) ?? w.method?.label ?? "no method"}`} amount={usd(w.readyCents)} note={w.readyCents < w.outstandingCents - w.inFlightCents ? `of ${usd(w.outstandingCents - w.inFlightCents)} owed` : null} onOpen={() => open(w.cleanerId)} />)}
          {rest.length ? <PersonCard ref={card("more")} name={`${rest.length} more`} line={rest.slice(0, 2).map((w) => w.name.split(" ")[0]).join(", ") + (rest.length > 2 ? " and others" : "")} amount={usd(restCents)} onOpen={() => setAll(true)} openWords="Show them" /> : null}
          {f.kind === "covered" && keeps ? (
            <li ref={card("stays")} className="relative z-10 flex items-center justify-between gap-3 rounded-[1.35rem] border border-brand-500/20 bg-brand-soft/60 px-4 py-3 @2xl/main:grid @2xl/main:min-h-44 @2xl/main:content-between @2xl/main:items-stretch @2xl/main:p-4">
              <span><span className="block text-[15px] font-semibold text-strong">Stays with you</span><span className="block text-[13px] leading-snug text-muted-foreground">{usd(f.buffer)} set aside for fees</span></span>
              <span className="font-heading text-lg font-semibold tracking-[-0.03em] text-(--state-selected-ink) tabular-nums @2xl/main:text-xl">{usd(f.left)}</span>
            </li>
          ) : null}
          {waiting.map((w) => <WaitingCard key={w.cleanerId} worker={w} bank={byBank ? banks.get(w.cleanerId) : undefined} onOpen={() => open(w.cleanerId)} />)}
        </>
      )}
    </Flow>
  );
}

/** A run still under way: the same picture, saying where each payment stands. */
function RunFlow({ batch: b, waiting, open, ask, show }: { batch: Batch; waiting: Worker[]; open: (id: Id<"cleaners">) => void; ask: (a: Asking) => void; show: (part: Part) => void }) {
  const [all, setAll] = useState(false);
  const list = all || b.recipients.length <= CARDS ? b.recipients : b.recipients.slice(0, CARDS - 1), rest = b.recipients.slice(list.length);
  const flows: RibbonFor[] = [
    ...list.map((r) => { const s = stageOf(r); return { id: r.paymentId as string, cents: r.amountCents, look: ["returned", "failed", "canceled", "needs_attention", "unknown"].includes(s) ? "back" : ["scheduled", "checking_funds", "collecting", "clearing"].includes(s) ? "waiting" : "solid" } as const; }),
    ...(rest.length ? [{ id: "more", cents: rest.reduce((s, r) => s + r.amountCents, 0), look: "solid" } as const] : []),
  ];
  const panel = (
    <Panel label={`Pay run for ${periodWords(b.period)}`} amount={usd(b.totalCents)} words={b.run ? b.run.words : `Approved, ${b.scheduledWords}`} next={b.run?.next ?? null}>
      {b.run?.canCancel ? <button type="button" className={onVioletQuiet} onClick={() => ask({ kind: "cancel", batch: b })}>{b.status === "scheduled" || b.run.collection ? "Cancel run" : "Cancel unsent"}</button> : null}
      <button type="button" className={onVioletQuiet} onClick={() => show("runs")}>See every step</button>
    </Panel>
  );
  return (
    <Flow shown={[...flows.map((x) => `${x.id}${x.look}`), waiting.length].join()} count={flows.length + waiting.length} flows={flows} panel={() => panel}>
      {(card) => (
        <>
          {list.map((r) => {
            const stage = stageOf(r), look = STAGE_LOOK[stage] ?? { label: "Started", tone: "progress" as const }, action = r.transfer?.action;
            const press = action === "confirm_receipt" ? { words: "It arrived", go: () => ask({ kind: "receipt", paymentId: r.paymentId, name: r.name, amountCents: r.amountCents }) } : action === "stop_in_stripe" || action === "find" ? { words: "Look at it", go: () => show("runs"), lead: true } : null;
            return <PersonCard key={r.paymentId} ref={card(r.paymentId)} name={r.name} line={look.label} bad={look.tone === "danger" || action === "stop_in_stripe"} amount={usd(r.amountCents)} press={press} onOpen={() => show("runs")} openWords="See where it stands" />;
          })}
          {rest.length ? <PersonCard ref={card("more")} name={`${rest.length} more`} line="In this run" amount={usd(rest.reduce((s, r) => s + r.amountCents, 0))} onOpen={() => setAll(true)} openWords="Show them" /> : null}
          {waiting.map((w) => <WaitingCard key={w.cleanerId} worker={w} onOpen={() => open(w.cleanerId)} />)}
        </>
      )}
    </Flow>
  );
}

/**
 * The panel, the ribbons and the cards. The ribbons are measured from the cards, so they meet at any width. What stays with the
 * company has its own card and ribbon while everyone fits on one row; with more people than that, the panel says it instead.
 */
function Flow({ shown, count, flows, kept = null, panel, children }: { shown: string; count: number; flows: RibbonFor[]; kept?: RibbonFor | null; panel: (keeps: boolean) => ReactNode; children: (card: (id: string) => (el: HTMLElement | null) => void, keeps: boolean) => ReactNode }) {
  const [room, setRoom] = useState(0);
  const wide = room >= NARROW, keeps = kept !== null && (!wide || columnsFor(room, flows.length + 1) === flows.length + 1), cards = count + (keeps ? 1 : 0);
  const { wrap, at, card } = useCardBoxes(`${shown},${keeps}`);
  if (at.w !== room) setRoom(at.w);
  const columns = columnsFor(room, cards);
  return (
    <div ref={wrap} className={cn("relative grid grid-cols-[minmax(0,1fr)]", wide ? "gap-y-32" : "gap-y-5")}>
      <Ribbons at={at} from="panel" flows={keeps ? [...flows, kept] : flows} />
      <div ref={card("panel")} className="relative z-10">{panel(keeps)}</div>
      <ul aria-label="Who is paid" className={cn("grid", wide ? "justify-center gap-x-3 gap-y-9" : "gap-2.5 pl-16")} style={wide ? { gridTemplateColumns: `repeat(${columns}, minmax(0, 17rem))` } : undefined}>
        {children(card, keeps)}
      </ul>
    </div>
  );
}

function Panel({ label, amount, words, next, error, children }: { label: string; amount: string; words: ReactNode; next?: string | null; error?: string | null; children?: ReactNode }) {
  return (
    <VioletPanel label={label} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-4 rounded-[1.5rem] p-5 @3xl/main:px-7">
      <div className="min-w-0 flex-1 basis-64">
        <p className="text-sm text-white/80">{label}</p>
        <p className="mt-1 font-heading text-[2.1rem] leading-none font-semibold tracking-[-0.045em] text-balance tabular-nums @2xl/main:text-[2.6rem]">{amount}</p>
        <p className="mt-2 text-sm leading-snug text-white/85 tabular-nums">{words}</p>
        {next ? <p className="mt-1 text-sm leading-snug font-medium text-white">{next}</p> : null}
        {error ? <p role="alert" className="mt-1 text-sm font-medium text-white">{error}</p> : null}
      </div>
      {children ? <div className="flex flex-wrap gap-2 max-sm:w-full max-sm:[&>*]:flex-1">{children}</div> : null}
    </VioletPanel>
  );
}

const cardBox = "relative z-10 flex min-h-[4.6rem] items-center gap-3 rounded-[1.25rem] px-4 py-3 @2xl/main:grid @2xl/main:min-h-44 @2xl/main:content-between @2xl/main:items-stretch @2xl/main:rounded-[1.35rem] @2xl/main:p-4";
/** The card is one press, over all of it; a second press sits above that one. */
const cardPress = "text-left text-[15px] leading-tight font-semibold text-strong after:absolute after:inset-0 after:rounded-[1.25rem] focus-visible:outline-none focus-visible:after:outline-2 focus-visible:after:outline-offset-2 focus-visible:after:outline-brand-500";

function PersonCard({ ref, name, line, bad, amount, note, press, onOpen, openWords = "Open" }: { ref: (el: HTMLElement | null) => void; name: string; line: string; bad?: boolean; amount: string; note?: string | null; press?: { words: string; go: () => void; lead?: boolean } | null; onOpen: () => void; openWords?: string }) {
  return (
    <li ref={ref} className={cn(GLASS, cardBox)}>
      <span className="flex min-w-0 flex-1 items-center gap-3 @2xl/main:grid @2xl/main:justify-items-start @2xl/main:gap-2.5">
        <PayFace name={name} className="@2xl/main:size-11 @2xl/main:text-sm" />
        <span className="min-w-0">
          <OpenButton onClick={onOpen} className={cardPress}>{name}<span className="sr-only">. {openWords}</span></OpenButton>
          <span className={cn("mt-0.5 block text-[13px] leading-snug", bad ? "font-semibold text-destructive-foreground" : "text-muted-foreground")}>{line}</span>
        </span>
      </span>
      <span className="flex shrink-0 flex-col items-end gap-1.5 @2xl/main:flex-row @2xl/main:flex-wrap @2xl/main:items-end @2xl/main:justify-between">
        <span className="text-right @2xl/main:text-left"><span className="block font-heading text-lg leading-tight font-semibold tracking-[-0.03em] text-strong tabular-nums @2xl/main:text-xl">{amount}</span>{note ? <span className="block text-xs text-muted-foreground tabular-nums">{note}</span> : null}</span>
        {press ? <Button size="xs" className="relative z-10 h-8" variant={press.lead ? "primary" : "secondary"} aria-label={`${press.words}: ${name}, ${amount}`} onClick={press.go}>{press.words}</Button> : null}
      </span>
    </li>
  );
}

/** Someone owed who can't be paid now, and the first reason why. The rest, and how to fix it, is on their own sheet. */
function WaitingCard({ worker: w, bank, onOpen }: { worker: Worker; bank?: Bank; onOpen: () => void }) {
  const why = w.holds[0] ? `Paused: ${w.holds[0].reason}` : w.reasons[0]?.words ?? (bank && !bank.ready ? bank.words : w.pendingReviewCents ? "Waiting for you to approve the jobs" : w.items.find((i) => i.why && i.state !== "paid" && i.state !== "in_flight")?.why ?? "Not ready yet");
  return (
    <li className={cn(cardBox, "border border-dashed border-brand-500/40 bg-card/70")}>
      <span className="flex min-w-0 flex-1 items-center gap-3 @2xl/main:grid @2xl/main:justify-items-start @2xl/main:gap-2.5">
        <PayFace name={w.name} className="opacity-70 @2xl/main:size-11 @2xl/main:text-sm" />
        <span className="min-w-0">
          <OpenButton onClick={onOpen} className={cardPress}>{w.name}<span className="sr-only">. See why and fix it</span></OpenButton>
          <span className="mt-0.5 line-clamp-3 text-[13px] leading-snug text-muted-foreground">{why}</span>
        </span>
      </span>
      <span className="shrink-0 text-right text-[13px] text-muted-foreground tabular-nums @2xl/main:text-left"><span className="font-semibold text-strong">{usd(w.outstandingCents - w.inFlightCents)}</span> owed</span>
    </li>
  );
}
function Waiting({ waiting, banks, byBank, open }: { waiting: Worker[]; banks: Map<string, Bank>; byBank: boolean; open: (id: Id<"cleaners">) => void }) {
  return <ul aria-label="Owed, and not ready yet" className="grid gap-2.5 @2xl/main:grid-cols-[repeat(auto-fill,minmax(11rem,1fr))] @2xl/main:gap-3">{waiting.map((w) => <WaitingCard key={w.cleanerId} worker={w} bank={byBank ? banks.get(w.cleanerId) : undefined} onOpen={() => open(w.cleanerId)} />)}</ul>;
}
function Quiet({ show, hasRuns }: { show: (part: Part) => void; hasRuns: boolean }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-3 rounded-[1.35rem] border border-dashed border-brand-500/40 bg-card/70 px-5 py-6">
      <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground"><span className="block text-[15px] font-semibold text-strong">No contractor pay is waiting in these days.</span>Approve jobs, or pick other days, and each person shows here with what they are owed.</p>
      {hasRuns ? <Button variant="secondary" onClick={() => show("runs")}>See past runs</Button> : null}
    </div>
  );
}

/** The five totals, and everyone with what stands against their name, settled or not. */
function Numbers({ data, open }: { data: PayView; open: (id: Id<"cleaners">) => void }) {
  const t = data.totals;
  return (
    <>
      <dl className="divide-y divide-border rounded-xl border border-border bg-card px-3.5">
        {[
          { label: "Ready to pay", value: t.readyCents, sub: "Approved, verified, not paused" },
          { label: "Waiting for approval", value: t.pendingReviewCents, sub: "Approve in Jobs first" },
          { label: "Outstanding", value: t.outstandingCents, sub: "Everything not yet paid" },
          { label: "Earned in these days", value: t.periodCents, sub: "Jobs done in them" },
          { label: "Paid in these days", value: t.paidCents, sub: t.inFlightCents ? `${usd(t.inFlightCents)} started, not confirmed` : "Payments you confirmed" },
        ].map((x) => (
          <div key={x.label} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 py-2.5">
            <dt><span className="block text-sm font-semibold text-strong">{x.label}</span><span className="block text-xs text-muted-foreground">{x.sub}</span></dt>
            <dd className="font-heading text-lg font-semibold tracking-[-0.02em] text-strong tabular-nums">{usd(x.value)}</dd>
          </div>
        ))}
      </dl>
      {data.contractors.length ? (
        <section aria-label="Everyone" className="grid gap-1.5">
          <h3 className="text-sm font-semibold text-strong">Everyone</h3>
          <ul className="divide-y divide-border overflow-hidden rounded-xl border border-border bg-card">
            {data.contractors.map((w) => (
              <li key={w.cleanerId}>
                <OpenButton onClick={() => open(w.cleanerId)} className="flex w-full items-center gap-3 px-3.5 py-2.5 text-left hover:bg-muted/50 focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-brand-500">
                  <PayFace name={w.name} />
                  <span className="min-w-0 flex-1"><span className="block text-sm font-semibold text-strong">{w.name}</span><span className="block text-xs text-muted-foreground tabular-nums">{[`${usd(w.outstandingCents)} owed`, w.inFlightCents ? `${usd(w.inFlightCents)} started` : null, w.paidCents ? `${usd(w.paidCents)} paid` : null].filter(Boolean).join(", ")}</span></span>
                  <span className="text-right text-sm font-semibold text-strong tabular-nums">{usd(w.readyCents)}<span className="block text-xs font-normal text-muted-foreground">ready</span></span>
                </OpenButton>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </>
  );
}

function Reminder({ reminder, onPeriod }: { reminder: NonNullable<PayView["reminder"]>; onPeriod: (period: Period) => void }) {
  const { companyId } = useCompany();
  const dismiss = useMutation(api.payRelease.dismissReminder);
  const { error, run } = useRun();
  return (
    <PayNote
      title={`Time to review team pay for ${periodWords(reminder.period)}`}
      action={
        <span className="flex gap-1.5">
          <Button size="sm" variant="secondary" onClick={() => onPeriod(reminder.period)}>Review this period</Button>
          <Button size="sm" variant="ghost" onClick={() => void run(() => dismiss({ companyId, reminderId: reminder.reminderId }))}>Dismiss</Button>
        </span>
      }
    >
      Your reminder. Nothing is chosen or paid until you choose to.
      <FormError message={error} />
    </PayNote>
  );
}

function DaysDialog({ chosen, timezone, onPeriod, onClose }: { chosen: Period; timezone: string; onPeriod: (period: Period) => void; onClose: () => void }) {
  const [from, setFrom] = useState(chosen.from);
  const [to, setTo] = useState(chosen.to);
  return (
    <Modal open onClose={onClose} title="Which days" description={`Days on your clock (${timezone}). Approved pay from before them still shows until it is paid.`}>
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), onPeriod({ from, to }), onClose())}>
        <div className="grid grid-cols-2 gap-3">
          <Field label="From"><TextInput type="date" value={from} max={to} onChange={(e) => setFrom(e.target.value)} required /></Field>
          <Field label="To"><TextInput type="date" value={to} min={from} onChange={(e) => setTo(e.target.value)} required /></Field>
        </div>
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>Cancel</Button>
          <Button type="submit" variant="primary"><CalendarIcon aria-hidden /> Show these days</Button>
        </div>
      </form>
    </Modal>
  );
}

function ScheduleDialog({ current, onClose }: { current: PayView["schedule"]; onClose: () => void }) {
  const { companyId, timezone } = useCompany();
  const save = useMutation(api.payRelease.saveSchedule);
  const { busy, error, run } = useRun();
  const [cadence, setCadence] = useState(current.cadence);
  const [startOn, setStartOn] = useState(current.startOn ?? todayKey(timezone));
  const [time, setTime] = useState(current.time);
  return (
    <Modal open onClose={onClose} title="Remind me to pay" description={`A reminder to review team pay, on your clock (${timezone}). It never selects, approves or pays anyone.`}>
      <form className="grid gap-3" onSubmit={(e) => (e.preventDefault(), void run(async () => (await save({ companyId, cadence, startOn: cadence === "manual" ? undefined : startOn, time }), onClose())))}>
        <Field label="How often">
            <RadioGroup value={cadence} onValueChange={(v) => setCadence(v as typeof cadence)} options={[{ value: "manual", label: "No reminder" }, { value: "once", label: "Once" }, { value: "weekly", label: "Every week" }, { value: "biweekly", label: "Every two weeks" }]} />
          </Field>
        {cadence !== "manual" ? (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label={cadence === "once" ? "On" : "Starting"}>
              <TextInput type="date" value={startOn} onChange={(e) => setStartOn(e.target.value)} />
            </Field>
            <Field label="At">
              <TextInput type="time" value={time} onChange={(e) => setTime(e.target.value)} />
            </Field>
          </div>
        ) : null}
        <FormError message={error} />
        <div className="flex justify-end gap-2">
          <Button variant="ghost" onClick={onClose}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" loading={busy}>
            Save
          </Button>
        </div>
      </form>
    </Modal>
  );
}
