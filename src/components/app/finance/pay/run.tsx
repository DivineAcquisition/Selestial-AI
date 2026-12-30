"use client";

/**
 * Finance › Team Pay › Pay run. First who gets paid and what it comes to; then the same run read once more, with the
 * confirmation in words, starting unticked. Any change unticks it, and the server refuses a review that no longer matches.
 * The ticks beside names say who pressing Pay would review: nothing is chosen, approved or sent before that confirmation.
 * When nobody new is ready, the run on its way is the page.
 */
import { useMutation, useQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { useState, type ReactNode } from "react";

import { useCompany } from "@/components/app/company";
import { Field, FormError, TextInput, useRun } from "@/components/app/form";
import { OpenButton } from "@/components/app/open-button";
import { Answer, FIGURE, FOCUS, IconTile, PAPER, TEAR, TRACE, WHITE } from "@/components/app/white-glass";
import { BankIcon, CalendarCheckIcon, CalendarIcon, ChevronDown, ExternalLink, ReceiptIcon, RefreshCw, RotateCcw, ShieldCheck, Users, Wallet, type LucideIcon } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { TimezoneNote } from "@/components/ui/fields";
import { Checkbox, SegmentedControl, Select } from "@/components/ui/selection";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, clientKey, moment, todayKey, usd } from "@/lib/app/finance";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { FundingLine, JobLines, PayNote, Sandbox } from "../ach-parts";
import { useAchRefresh } from "../ach-setup";
import { IN_STRIPE } from "../own-stripe";
import { addDays, jobs, PayFace, periodWords, type PayView, type Period, type Worker } from "../pay-shared";
import { funding, goTo, stillOwed, usePay, whyWaiting, type Funding, type Pay, type PayNav } from "./data";
import { brief, Fact, Faces, first, people, StepLine } from "./look";
import { DaysDialog, MoreLinks, Reminder } from "./more";
import { RunPage } from "./run-page";

type Route = "outside" | "test_provider" | "live_provider" | "connect";
const LINE = "border-t border-[#ece9f5] first:border-t-0 dark:border-white/10";
const quiet = cn("rounded font-semibold text-brand-300 underline-offset-4 hover:underline", FOCUS);

export function PayRun({ nav, period, onPeriod, out, setOut }: { nav: PayNav; period: Period | null; onPeriod: (period: Period) => void; /** Who the Owner unticked. */ out: ReadonlySet<string>; setOut: (next: ReadonlySet<string>) => void }) {
  const pay = usePay(period);
  const [released, setReleased] = useState<Released | null>(null);
  const home = { label: "Back to Team pay", go: () => goTo(nav, {}) };
  if (!pay) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-64 rounded-xl" /><Skeleton className="h-[28rem] rounded-3xl" /></div>;
  if (released) {
    const run = pay.runs.find((b) => b.batchId === released.batchId);
    const said = <PayNote title={`${usd(released.totalCents)} to ${released.recipients} contractor${released.recipients === 1 ? "" : "s"} ${released.how}`}>{released.words}</PayNote>;
    return run ? <RunPage batch={run} banner={said} back={home} again={() => { setReleased(null); goTo(nav, { view: "run" }); }} /> : (
      <div className="grid gap-5"><Answer over="Pay run" title="Approved." back={home} />{said}<div><Button variant="primary" size="lg" onClick={home.go}>Done</Button></div></div>
    );
  }
  // One person, from their own page: with the rest where the bank can pay them, or by the Owner's own hand where it can't.
  // A run for one person is only ever theirs: with nothing ready it says so, and never turns into everyone's.
  const who = nav.params.get("who"), one = who ? pay.readyNow.find((w) => w.cleanerId === who) ?? null : null;
  const alone = who ? { ready: one, name: pay.data.contractors.find((w) => w.cleanerId === who)?.name ?? "They" } : null;
  const able = alone ? (one ? [one] : []) : pay.able, chosen = alone ? able : able.filter((w) => !out.has(w.cleanerId));
  const byHand = one !== null && !pay.able.includes(one);
  if (nav.params.get("step") === "yes" && chosen.length)
    return <SayYes pay={pay} chosen={chosen} start={byHand ? "outside" : undefined} onBack={() => goTo(nav, { view: "run", ...(who ? { who } : {}) })} onSetup={pay.canSetUp ? () => goTo(nav, { view: "bank" }) : undefined} onDone={(sent) => { setOut(new Set()); setReleased(sent); }} />;
  if (!pay.able.length && !alone && pay.moving) return <div className="grid gap-5"><RunPage batch={pay.moving} back={home} again={() => goTo(nav, { view: "run" })} />{pay.waiting.length ? <Others waiting={pay.waiting} pay={pay} nav={nav} /> : null}<MoreLinks pay={pay} nav={nav} /></div>;
  return <Who pay={pay} able={able} byHand={byHand} chosen={chosen} out={out} setOut={setOut} nav={nav} home={home} onPeriod={onPeriod} alone={alone} />;
}

// ── Who gets paid ────────────────────────────────────────────────────────────────────────────────

function Who({ pay, able, byHand, chosen, out, setOut, nav, home, onPeriod, alone }: { pay: Pay; able: Worker[]; byHand: boolean; chosen: Worker[]; out: ReadonlySet<string>; setOut: (next: ReadonlySet<string>) => void; nav: PayNav; home: { label: string; go: () => void }; onPeriod: (period: Period) => void; /** A run for one person, and whether anything of theirs is ready. */ alone: { ready: Worker | null; name: string } | null }) {
  const [days, setDays] = useState(false);
  const { data, banks, connect } = pay;
  const byBank = pay.byBank && !byHand;
  const f = funding({ ...pay, byBank }, chosen);
  const waiting = alone ? pay.waiting.filter((w) => !alone.ready && w.cleanerId === nav.params.get("who")) : pay.waiting;
  const all = chosen.length === able.length && !waiting.length ? "everyone" : people(chosen.length);
  const title = alone && !able.length ? `${first(alone.name)} has nothing ready to pay.` : !able.length ? (waiting.length ? "Nobody is ready to pay yet." : "Nobody is owed anything new.") : alone ? `Pay ${first(able[0].name)}?` : f.kind === "unknown" ? "Stripe hasn't confirmed your balance." : f.kind === "short" ? `${brief(-f.left)} short to pay ${all}.` : "Who gets paid?";
  const flip = (id: string) => { const next = new Set(out); if (!next.delete(id)) next.add(id); setOut(next); };
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      {data.reminder ? <Reminder reminder={data.reminder} onPeriod={onPeriod} /> : null}
      <Answer
        over={
          <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
            Pay run
            <OpenButton onClick={() => setDays(true)} aria-label={`Days: ${periodWords(pay.chosen)}. Change`} className={cn(quiet, "inline-flex min-h-6 items-center gap-1")}>{periodWords(pay.chosen)} <ChevronDown aria-hidden className="size-3.5" /></OpenButton>
            {(connect ? pay.charging && connect.sandbox : data.routes.live.ok && data.routes.sandbox) ? <Sandbox /> : null}
          </span>
        }
        title={title}
        back={home}
      />
      {data.partial ? <PayNote title="There is more pay than fits here">Some older records aren&apos;t in these figures. What is owed is never lost: pay or approve some of it, or look someone up.</PayNote> : null}
      {able.length || waiting.length ? (
        <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <ul aria-label="Who gets paid" className={cn("overflow-hidden rounded-3xl", WHITE)}>
            {able.map((w) => {
              const on = !out.has(w.cleanerId), owed = stillOwed(w);
              return (
                <li key={w.cleanerId} className={cn("flex min-h-18 items-center gap-3.5 px-4 py-3 @2xl/main:px-6", LINE)}>
                  {alone ? null : <Checkbox aria-label={`Pay ${w.name}, ${usd(w.readyCents)}`} checked={on} onCheckedChange={() => flip(w.cleanerId)} />}
                  <OpenButton onClick={() => goTo(nav, { view: "person", cleaner: w.cleanerId })} className={cn("flex min-w-0 flex-1 items-center gap-3.5 rounded-xl text-left", FOCUS)}>
                    <PayFace name={w.name} size="md" className={on ? undefined : "opacity-60"} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{w.name}</span>
                      <span className="block text-sm leading-snug text-muted-foreground">{jobs(w.items.filter((i) => i.state === "ready").length)}, {(byBank ? banks.get(w.cleanerId)?.bank?.replace("Bank ending", "bank ending") : null) ?? w.method?.label ?? "no method"}</span>
                    </span>
                  </OpenButton>
                  <span className={cn("text-right text-base font-semibold tabular-nums @2xl/main:text-lg", on ? "text-strong" : "text-muted-foreground")}>{usd(w.readyCents)}{w.readyCents < owed ? <span className="block text-xs font-normal text-muted-foreground">of {usd(owed)} owed</span> : null}</span>
                </li>
              );
            })}
            {waiting.map((w) => <WaitLine key={w.cleanerId} worker={w} pay={pay} nav={nav} ticks={able.length > 0} />)}
          </ul>
          <section aria-label="What it comes to" className={cn(PAPER, able.length && TRACE, "grid gap-1 p-5 @2xl/main:p-6")}>
            {able.length ? <Sums f={f} chosen={chosen} pay={pay} nav={nav} go={() => goTo(nav, { view: "run", step: "yes", ...(alone ? { who: able[0].cleanerId } : {}) })} /> : (
              <>
                <p className="text-base font-semibold text-strong">Nothing can go yet.</p>
                <p className="text-sm leading-snug text-muted-foreground">Each person says why. Open one to fix it. What they&apos;re owed stays owed.</p>
              </>
            )}
          </section>
        </div>
      ) : (
        <div className={cn(PAPER, "flex flex-wrap items-center justify-between gap-x-4 gap-y-3 px-5 py-6")}>
          <p className="min-w-0 flex-1 basis-64 text-sm text-muted-foreground"><span className="block text-base font-semibold text-strong">No contractor pay is waiting in these days.</span>Check your jobs, or pick other days, and each person shows here with what they are owed.</p>
          <Button variant="outline" onClick={() => setDays(true)}><CalendarIcon aria-hidden /> Other days</Button>
        </div>
      )}
      {data.others.length ? <p className="text-[13px] leading-snug text-muted-foreground"><span className="font-medium text-strong">Not in a contractor pay run.</span> {data.others.map((o) => `${o.name}: ${o.reasons[0]?.words ?? ""}`).join(" ")}</p> : null}
      <MoreLinks pay={pay} nav={nav} />
      {days ? <DaysDialog chosen={pay.chosen} timezone={data.timezone} onPeriod={onPeriod} onClose={() => setDays(false)} /> : null}
    </div>
  );
}

function WaitLine({ worker: w, pay, nav, ticks }: { worker: Worker; pay: Pay; nav: PayNav; ticks: boolean }) {
  const why = whyWaiting(w, pay.byBank ? pay.banks.get(w.cleanerId) : undefined);
  return (
    <li className={cn("flex min-h-18 items-center gap-3.5 px-4 py-3 @2xl/main:px-6", LINE)}>
      {ticks ? <span aria-hidden className="size-4 shrink-0 rounded-[0.3rem] border-2 border-dashed border-[#cfc9df] dark:border-white/20" /> : null}
      <OpenButton onClick={() => goTo(nav, { view: "person", cleaner: w.cleanerId })} className={cn("flex min-w-0 flex-1 items-center gap-3.5 rounded-xl text-left", FOCUS)}>
        <PayFace name={w.name} size="md" className="opacity-60" />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-base font-semibold tracking-[-0.015em] text-strong">{w.name}<span className="sr-only">. See why and fix it</span></span>
          <span className="line-clamp-3 block text-sm leading-snug text-destructive-foreground">{why}</span>
        </span>
      </OpenButton>
      <span className="text-right text-base text-muted-foreground tabular-nums">{usd(stillOwed(w))}<span className="block text-xs">waits</span></span>
    </li>
  );
}
const Others = ({ waiting, pay, nav }: { waiting: Worker[]; pay: Pay; nav: PayNav }) => (
  <section aria-labelledby="pay-others" className="grid gap-2.5">
    <h2 id="pay-others" className="text-base font-semibold text-strong">Owed, and not in this run</h2>
    <ul className={cn("overflow-hidden rounded-3xl", WHITE)}>{waiting.map((w) => <WaitLine key={w.cleanerId} worker={w} pay={pay} nav={nav} ticks={false} />)}</ul>
  </section>
);

/** Asks Stripe again about the account this company pays from. */
function useCheckAgain(pay: Pick<Pay, "connect">) {
  const { companyId } = useCompany();
  const ach = useAchRefresh(), check = useMutation(api.connectPay.checkBank);
  const { busy, error, run } = useRun();
  return pay.connect?.own ? { busy, error, check: () => run(() => check({ companyId })) } : ach;
}

/** What this comes to, and where the money is. The review and the server work it out again. */
function Sums({ f, chosen, pay, nav, go }: { f: Funding; chosen: Worker[]; pay: Pay; nav: PayNav; go: () => void }) {
  const { timezone } = useCompany();
  const again = useCheckAgain(pay);
  const count = chosen.reduce((s, w) => s + w.items.filter((i) => i.state === "ready").length, 0);
  const who = <Fact icon={Users} label={`${people(chosen.length)}, ${jobs(count)}`} strong>{usd(f.payCents)}</Fact>;
  const funds = pay.connect?.own ? { label: "Add money in Stripe", href: IN_STRIPE.balance } : pay.setup?.steps.find((s) => s.id === "funds")?.link;
  const words = chosen.length === 1 ? `Pay ${first(chosen[0].name)}` : `Pay ${people(chosen.length)}`;
  const press = (label: ReactNode, quietly = false) => <Button variant={quietly ? "outline" : "primary"} size="xl" className="w-full" disabled={!chosen.length} onClick={go}>{label}</Button>;
  return (
    <>
      <p className="text-sm text-muted-foreground">{f.kind === "unknown" ? "Ready in Stripe" : "This run"}</p>
      <p className={cn(FIGURE, "mt-1 mb-3 text-[2.2rem] @2xl/main:text-[2.8rem]", f.kind === "unknown" && "text-2xl @2xl/main:text-[1.75rem]")}>{f.kind === "unknown" ? "Balance unavailable" : usd(f.payCents)}</p>
      <dl aria-label="What it comes to">
        {who}
        {f.kind === "charge" ? (
          <>
            <Fact icon={ReceiptIcon} label="Transfer fee" strong>{usd(f.feeCents)}</Fact>
            <Fact icon={RefreshCw} label="Stripe's cost to pay them" strong>{usd(f.payoutCents)}</Fact>
            {f.dueCents ? <Fact icon={ReceiptIcon} label="Left from an earlier run" strong>{usd(f.dueCents)}</Fact> : null}
            <Fact icon={BankIcon} label={`Charged to ${f.bank.name} ${f.bank.last4}`}><span className="text-[1.05rem] font-semibold text-[#4a20c8] dark:text-brand-200">{usd(chosen.length ? f.totalCents : 0)}</span></Fact>
            <Fact icon={CalendarCheckIcon} label="They're paid">when it clears, about a week</Fact>
          </>
        ) : f.kind === "covered" || f.kind === "short" ? (
          <>
            {f.buffer ? <Fact icon={ReceiptIcon} label="Set aside for fees">{usd(f.buffer)}</Fact> : null}
            <Fact icon={BankIcon} label="Cleared in Stripe" note={[f.balance.committedCents ? `${usd(f.balance.committedCents)} set aside for other runs` : null, f.balance.inboundPendingCents ? `${usd(f.balance.inboundPendingCents)} more is still clearing` : null, f.balance.checkedAt ? `Checked ${moment(f.balance.checkedAt, timezone, true)}` : null].filter(Boolean).join(". ")}>{usd(f.balance.availableCents)}</Fact>
            <Fact icon={Wallet} label={f.kind === "short" ? "Short by" : "Stays with you"} strong><span className={f.kind === "short" ? "text-destructive-foreground" : undefined}>{usd(Math.abs(f.left))}</span></Fact>
          </>
        ) : f.kind === "outside" ? <Fact icon={Wallet} label="You pay them yourself">and it is recorded here</Fact> : null}
      </dl>
      {f.kind === "unknown" ? <p className="mb-3 text-sm leading-snug text-muted-foreground">{f.words ?? "Nothing can be sent until Stripe confirms what is there."}</p> : null}
      <div className={cn(TEAR, "-mx-5 mt-2 grid gap-2.5 px-5 pt-5 @2xl/main:-mx-6 @2xl/main:px-6")}>
        {f.kind === "unknown" ? (
          <><Button variant="primary" size="xl" className="w-full" loading={again.busy} onClick={() => void again.check()}><RefreshCw aria-hidden /> Check with Stripe</Button>{press("Review anyway", true)}</>
        ) : f.kind === "short" ? (
          <>
            {funds ? <Button variant="primary" size="xl" className="w-full" render={<a href={funds.href} target="_blank" rel="noreferrer" />}>{funds.label} <ExternalLink aria-hidden /><span className="sr-only">(opens in a new tab)</span></Button> : null}
            <div className="flex gap-2"><Button variant="outline" size="lg" className="flex-1" loading={again.busy} onClick={() => void again.check()}>Check again</Button><Button variant="outline" size="lg" className="flex-1" disabled={!chosen.length} onClick={go}>Review anyway</Button></div>
            <p className="text-center text-[13px] text-muted-foreground">Or untick someone. They stay owed.</p>
          </>
        ) : press(words)}
        {f.kind === "outside" && pay.canSetUp ? <button type="button" className={cn(quiet, "mx-auto text-sm")} onClick={() => goTo(nav, { view: "bank" })}>Pay by bank transfer instead</button> : null}
        <FormError message={again.error} />
        {f.kind === "charge" || f.kind === "covered" ? <p className="text-center text-[13px] text-muted-foreground">You read it all once more first.</p> : null}
      </div>
    </>
  );
}

// ── Read it once more, and say yes ───────────────────────────────────────────────────────────────

type Released = { batchId: string; recipients: number; totalCents: number; how: string; words: string };
type Preview = FunctionReturnType<typeof api.payRelease.preview>;
/** Ways to pay someone by hand, named as they are beside each person. */
const BY_HAND: Record<PayView["methods"][number], string> = { zelle: "Zelle", venmo: "Venmo", cash: "Cash", check: "Check", bank_transfer: "Direct deposit", payroll: "Through payroll", other: "Another way" };
const HOW: Record<Route, string> = {
  connect: "Your company's bank is charged once, and each contractor is paid after it clears.",
  live_provider: "Sent from your company's own Stripe balance, now or at a time you choose.",
  outside: "Selestial records each payment as started; you confirm each one when it arrives.",
  test_provider: "Development only. No real money moves.",
};

function Step({ icon, label, children, action }: { icon: LucideIcon; label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className={cn("flex items-start gap-3.5 px-4 py-4 @2xl/main:px-5", LINE)}>
      <IconTile icon={icon} />
      <div className="min-w-0 flex-1"><p className="text-[13px] text-muted-foreground">{label}</p><div className="mt-0.5 text-base leading-snug font-semibold tracking-[-0.015em] text-strong">{children}</div></div>
      {action}
    </div>
  );
}

function SayYes({ pay, chosen, start, onBack, onSetup, onDone }: { pay: Pay; chosen: Worker[]; /** Paying one person yourself, where the bank can't yet. */ start?: Route; onBack: () => void; /** Opens the bank transfer setup. Absent where they aren't open to this company. */ onSetup?: () => void; onDone: (sent: Released) => void }) {
  const { companyId, timezone } = useCompany();
  const { routes, methods } = pay.data, period = pay.chosen;
  const [asOf] = useState(() => Date.now());
  const [route, setRoute] = useState<Route>(start ?? (routes.connect.ok ? "connect" : routes.live.ok ? "live_provider" : "outside"));
  // Paying by hand is recorded the way these people are set to be paid. Where they differ, or one has no way set, the Owner says.
  const ownWays = new Set(chosen.map((w) => w.method?.kind ?? null)), only = ownWays.size === 1 ? [...ownWays][0] : null, shared = only === "payroll" ? null : only;
  const [picked, setPicked] = useState<PayView["methods"][number] | null>(null);
  const method = picked ?? shared;
  const [later, setLater] = useState(false);
  const today = todayKey(timezone);
  const [on, setOn] = useState(addDays(today, 1));
  const [time, setTime] = useState("09:00");
  // The confirmation belongs to exactly what was on screen: anything that changes it unticks it.
  const [consent, setConsent] = useState<string | null>(null);
  const [key] = useState(() => clientKey());
  const connect = route === "connect", live = route === "live_provider" || connect;
  const sandbox = connect ? routes.connectSandbox : routes.sandbox;
  const cleanerIds = chosen.map((w) => w.cleanerId as Id<"cleaners">);
  const preview = useQuery(api.payRelease.preview, { companyId, cleanerIds, ...period, route, asOf, ...(live && later && on && time ? { scheduledLocal: { on, time } } : {}) });
  const yes = preview ? `${preview.bindsTo}|${route === "outside" ? method : ""}` : null;
  const confirmed = yes !== null && consent === yes;
  const release = useMutation(api.payRelease.release);
  const { busy, error, run } = useRun();
  const own = pay.connect?.own != null && route === "connect";
  const again = useCheckAgain(pay);
  const ways: { id: Route; label: string }[] = [
    ...(routes.connect.ok ? [{ id: "connect" as const, label: "Bank transfer" }] : []),
    ...(routes.live.ok ? [{ id: "live_provider" as const, label: "Bank transfer (ACH)" }] : []),
    { id: "outside", label: "I'll pay them myself" },
    ...(routes.test.ok ? [{ id: "test_provider" as const, label: "Test mode provider" }] : []),
  ];
  const change = (what: () => void) => { setConsent(null); what(); };
  const approve = () => run(async () => {
    const p = preview!;
    const sent = await release({ companyId, cleanerIds, ...period, route, asOf, ...(p.when.scheduled ? { scheduledFor: p.when.scheduledFor } : {}), method: route === "outside" ? method! : undefined, bindsTo: p.bindsTo, clientKey: key, confirmed });
    const when = p.when.scheduled ? p.when.words : null;
    onDone({
      batchId: sent.batchId, recipients: sent.recipients, totalCents: sent.totalCents, how: live ? (when ? "scheduled" : "approved") : "started",
      words: own ? `${when ? `Sends ${when}. Your balance is checked again then, and you can cancel until it goes.` : "Selestial checks your balance and then pays each one."} Follow it here, and confirm each one when they say it arrived.${sandbox ? " This is Stripe's test mode: no real money moves." : ""}`
        : connect ? `${when ? `Your bank is charged ${when}, and you can cancel until then.` : "Your bank is being charged now."} Contractors are paid after it clears. You can follow it here.${sandbox ? " This is Stripe's test mode: no real money moves." : ""}`
        : live ? `${when ? `Sends ${when}. Your balance is checked again then, and you can cancel until it goes.` : "Selestial is checking your balance and then asks Stripe to send each one."} Follow each transfer here, and confirm it when the contractor says it arrived.${routes.sandbox ? " Sandbox: no real money moves." : ""}`
          : route === "test_provider" ? "Sent to the test provider at the time shown. No real money moves." : "Pay them now. Each payment counts as paid only once you confirm it arrived.",
    });
  });
  const p = preview, charge = p?.charge ?? null;
  const go = `${own ? (later ? "Approve and schedule" : "Approve and pay") : connect ? (later ? "Approve and schedule" : "Approve and charge") : live ? (later ? "Schedule ACH" : "Send ACH now") : "Approve"}${p ? ` ${usd(charge?.cents ?? p.totalCents)}` : ""}`;
  const unsaid = route === "outside" && method === null;
  const blocked = !p || !p.gate.ok || !p.recipients.length || unsaid;
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer
        over={<span className="flex flex-wrap items-center gap-2">Pay run, {periodWords(period)} {live && sandbox ? <Sandbox words="Stripe sandbox" /> : route === "test_provider" ? <Sandbox words="Test mode" /> : null}</span>}
        title="Read it once more."
        back={{ label: "Back to who gets paid", go: onBack }}
        actions={<><Faces names={chosen.map((w) => w.name)} /><StepLine at={1} byHand={route === "outside"} className="hidden w-80 @3xl/main:grid" /></>}
      />
      <div className="grid items-start gap-5 @4xl/main:grid-cols-[minmax(0,1fr)_minmax(0,1.42fr)]">
        <div className="order-2 grid gap-3.5 @4xl/main:order-1">
          <div className={cn("overflow-hidden rounded-3xl", WHITE)}>
            <Step icon={Users} label="Who" action={<button type="button" className={cn(quiet, "text-sm")} onClick={onBack}>Change</button>}>{p ? people(p.recipients.length) : people(chosen.length)}{p ? `, ${jobs(p.recipients.reduce((s, r) => s + r.lines.length, 0))}` : ""}</Step>
            <Step icon={connect ? BankIcon : Wallet} label={live ? "From" : "How"} action={connect && onSetup ? <button type="button" className={cn(quiet, "text-sm")} onClick={onSetup}>Change</button> : undefined}>
              {charge ? `${charge.bank} ending ${charge.last4}` : live ? "Your Stripe balance" : route === "test_provider" ? "Test provider" : "You pay them yourself"}
              <span className="block text-[13px] font-normal text-muted-foreground">{live && sandbox ? "Practice with Stripe's test money. No real money moves." : own ? HOW.live_provider : HOW[route]}</span>
              {ways.length > 1 ? <span className="mt-2.5 block"><SegmentedControl label="How they're paid" hideLabel density="compact" value={route} options={ways} onChange={(next) => change(() => setRoute(next))} /></span> : null}
              {route === "outside" ? <span className="mt-2.5 block max-w-60"><Field label="How you pay them"><Select value={method} placeholder="Choose one" options={methods.filter((m) => m !== "payroll").map((m) => ({ value: m, label: BY_HAND[m] }))} onValueChange={(next) => next && change(() => setPicked(next))} /></Field></span> : null}
              {!routes.live.ok && !routes.connect.ok && onSetup ? <button type="button" className={cn(quiet, "mt-2 block text-sm")} onClick={onSetup}>Set up bank transfers</button> : null}
            </Step>
            <Step icon={CalendarIcon} label="When" action={live ? <button type="button" className={cn(quiet, "text-sm")} onClick={() => change(() => setLater(!later))}>{later ? "Today instead" : "Pick a day"}</button> : undefined}>
              {!p ? "…" : charge ? <span aria-label="What happens after you approve" role="group">{p.when.scheduled ? `Charged ${charge.onWords}` : "Charged today"}, paid about {calendarDate(charge.paysOn, false)}<span className="block text-[13px] font-normal text-muted-foreground">It clears about {calendarDate(charge.clearsOn, false)}. Their bank can take 2 more business days.</span></span> : <>{live && !p.when.scheduled ? "As soon as you approve" : p.when.words}<span className="block text-[13px] font-normal text-muted-foreground">{p.when.arrival}</span></>}
              {live && later ? (
                <span className="mt-3 grid grid-cols-2 gap-3 text-sm font-normal">
                  <Field label="Day"><TextInput type="date" value={on} min={today} max={addDays(today, 30)} onChange={(e) => change(() => setOn(e.target.value))} /></Field>
                  <Field label="Time"><TextInput type="time" value={time} onChange={(e) => change(() => setTime(e.target.value))} /></Field>
                  <TimezoneNote timezone={timezone} className="col-span-2" />
                </span>
              ) : null}
            </Step>
            <Step icon={ReceiptIcon} label="Fees">{charge ? `${usd(charge.cents - charge.payCents)} on top` : p?.plan ? `${usd(p.plan.feeBufferCents)} set aside` : "None from Selestial"}<span className="block text-[13px] font-normal text-muted-foreground">{p?.feesWords}</span></Step>
          </div>
          {charge ? <p className={cn("flex items-start gap-3 rounded-2xl px-4 py-3.5 text-[13px] leading-snug text-muted-foreground", WHITE)}><ShieldCheck aria-hidden className="size-5 shrink-0 text-brand-300" /> Nobody is paid until the money clears and your bank&apos;s 2 business days to take it back have passed. The dates are estimates.</p> : null}
          {p?.own?.availableCents != null ? <p className={cn("flex items-start gap-3 rounded-2xl px-4 py-3.5 text-[13px] leading-snug text-muted-foreground", WHITE)}><Wallet aria-hidden className="size-5 shrink-0 text-brand-300" /><span><span className="font-medium text-strong tabular-nums">{usd(p.own.availableCents)} is in your Stripe balance</span>{p.own.checkedAt ? `, checked ${moment(p.own.checkedAt, timezone, true)}` : ""}. It is checked again just before anything goes, and nobody is paid unless it covers everyone.</span></p> : null}
          {p?.plan ? <FundingLine plan={p.plan} transfers={p.recipients.length} checked={p.plan.checkedAt ? moment(p.plan.checkedAt, timezone, true) : null} fees={p.feesWords} /> : null}
        </div>
        <section aria-label="What you're approving" className={cn(PAPER, TRACE, "order-1 grid grid-cols-[minmax(0,1fr)] gap-4 p-5 @2xl/main:p-7 @4xl/main:order-2")}>
          {!p ? <Skeleton className="h-96 rounded-xl" /> : (
            <>
              <div>
                <p className="text-sm text-muted-foreground">{charge ? "One charge" : live ? "Sent to them" : "You pay them"}</p>
                <p className={cn(FIGURE, "mt-2 text-[2.2rem] @2xl/main:text-[3rem]")}>{usd(charge?.cents ?? p.totalCents)}</p>
              </div>
              {p.recipients.length ? <ul aria-label="Contractors in this run" className="border-b border-[#ece9f5] dark:border-white/10">{p.recipients.map((r) => <Paid key={r.cleanerId} person={r} />)}</ul> : null}
              {p.excluded.length ? <PayNote title="Not in this run">{p.excluded.slice(0, 4).map((x) => <p key={`${x.cleanerId}-${x.name}`}><span className="font-medium text-strong">{x.name}:</span> {x.words} {x.resolve ?? ""}</p>)}{p.excluded.length > 4 ? <p>And {p.excluded.length - 4} more. They stay owed.</p> : null}</PayNote> : null}
              {charge ? (
                <dl aria-label="What the charge is made of" className="grid gap-1.5 text-sm">
                  {[{ label: "For your contractors", cents: charge.payCents }, { label: "Transfer fee", cents: charge.feeCents }, { label: "Stripe's cost to pay them", cents: charge.payoutCents }, ...(charge.dueCents ? [{ label: "Left from an earlier run", cents: charge.dueCents }] : [])].map((x) => <div key={x.label} className="flex justify-between gap-4"><dt className="text-muted-foreground">{x.label}</dt><dd className="font-medium text-strong tabular-nums">{usd(x.cents)}</dd></div>)}
                  <div className="flex justify-between gap-4 pt-1 text-base font-semibold text-strong"><dt>Your bank is charged</dt><dd className="tabular-nums">{usd(charge.cents)}</dd></div>
                </dl>
              ) : null}
              {!p.gate.ok ? (
                <PayNote alert title="This run can't be approved yet" action={connect && p.own?.shortCents ? <Button size="sm" variant="outline" loading={again.busy} onClick={() => void again.check()}><RotateCcw aria-hidden /> Check with Stripe</Button> : connect ? (onSetup ? <Button size="sm" variant="outline" onClick={onSetup}>Open bank transfers</Button> : undefined) : live && routes.live.ok ? <Button size="sm" variant="outline" loading={again.busy} onClick={() => void again.check()}><RotateCcw aria-hidden /> Check with Stripe</Button> : undefined}>
                  {p.gate.words}
                  <FormError message={again.error} />
                </PayNote>
              ) : null}
              <div className={cn(TEAR, "-mx-5 grid gap-4.5 px-5 pt-5 @2xl/main:-mx-7 @2xl/main:px-7")}>
                <label className="flex cursor-pointer items-start gap-3.5 text-[0.95rem] leading-relaxed text-strong">
                  <Checkbox className="mt-1" checked={confirmed} disabled={blocked} onCheckedChange={(checked) => setConsent(checked === true ? yes : null)} />
                  <span>{p.lines.join(" ")}</span>
                </label>
                <FormError message={error} />
                <Button variant={confirmed ? "primary" : "secondary"} size="xl" className="w-full" loading={busy} disabled={blocked || !confirmed} onClick={() => void approve()}>{unsaid ? "Choose how you pay them first" : confirmed || blocked ? go : "Tick the box to approve"}</Button>
                <p className="text-center text-xs text-muted-foreground">Approving sets these jobs aside. If anything changes before you approve, it asks you to look again.</p>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

function Paid({ person: r }: { person: Preview["recipients"][number] }) {
  const [open, setOpen] = useState(false);
  return (
    <li className="border-t border-[#ece9f5] dark:border-white/10">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className={cn("flex w-full items-center gap-3 rounded-lg py-2.5 text-left", FOCUS)}>
        <PayFace name={r.name} />
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[0.95rem] font-semibold text-strong">{r.name}</span>
          <span className="flex items-center gap-1 text-[13px] text-muted-foreground">{r.blocked ? null : <>{r.method ?? "No method"}, </>}{jobs(r.lines.length)} <ChevronDown aria-hidden className={cn("size-3 transition-transform motion-reduce:transition-none", open && "rotate-180")} /></span>
        </span>
        <span className="text-base font-semibold text-strong tabular-nums">{usd(r.amountCents)}</span>
      </button>
      {r.blocked ? <p className="pb-2.5 text-[13px] leading-snug text-muted-foreground"><span className="font-medium text-destructive-foreground">{r.blocked.words}</span> {r.blocked.next}</p> : null}
      {open ? <div className="pb-3"><JobLines lines={r.lines} /></div> : null}
    </li>
  );
}
