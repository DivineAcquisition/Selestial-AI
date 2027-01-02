"use client";

/**
 * Finance › Team Pay › past runs. The newest four as papers, each saying who has it; the rest below. Payments recorded one by
 * one, outside a run, are on each person's own page.
 */
import { useQuery } from "convex/react";
import { useState } from "react";

import { useCompany } from "@/components/app/company";
import { Answer, IconTile, Leaf, PAPER, TRACE, Way, WHITE } from "@/components/app/white-glass";
import { BankIcon, FileText, HistoryIcon, Wallet } from "@/components/icons";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { calendarDate, todayKey, usd } from "@/lib/app/finance";
import { monthName, whoGotIt } from "@/lib/app/pay-books";
import { cn } from "@/lib/utils";

import { api } from "../../../../../convex/_generated/api";
import type { Id } from "../../../../../convex/_generated/dataModel";
import { Sandbox } from "../ach-parts";
import type { Batch } from "../pay-runs";
import { goTo, stageOf, stagesOf, type PayNav } from "./data";
import { NoteDialog } from "./dialogs";
import { brief, Faces, first, Slip } from "./look";
import { RunPage } from "./run-page";

const TILT = [-1.8, 1.4, -1.2, 1.9] as const;
/** How a run went, in a few words, and whether it needs the Owner. */
export function howItWent(b: Batch, timezone: string): { words: string; note: string; bad: boolean } {
  const got = whoGotIt(stagesOf(b));
  if (b.status === "scheduled") return { words: "Scheduled", note: b.scheduledWords, bad: false };
  const bounced = b.run?.collection?.steps.find((s) => s.id === "bounced");
  if (bounced) return { words: got.got || got.asking ? "Your bank took it back" : "Your bank said no", note: bounced.words ?? "", bad: true };
  if (b.run?.stage === "failed") return { words: "Nobody was paid", note: b.run.next ?? b.run.words, bad: true };
  if (b.status === "canceled" || got.all === 0) return { words: "Canceled", note: b.status === "canceled" ? "Nobody was paid from it" : b.run?.words ?? "Nobody was paid from it", bad: false };
  if (got.back) return { words: got.words, note: b.run?.next ?? "Open it to see why", bad: true };
  const open = b.recipients.filter((r) => ["sent", "started"].includes(stageOf(r)));
  if (open.length === 1 && got.got) return { words: got.words, note: `${first(open[0].name)} hasn't said yet`, bad: false };
  if (got.got === got.all) return { words: got.words, note: "You confirmed it", bad: false };
  const paid = b.run?.collection?.about.pays;
  return { words: got.words, note: open.length ? "Confirm each one when it arrives" : paid ? `about ${calendarDate(todayKey(timezone, paid), false)}` : b.run?.words ?? "", bad: false };
}

export function PayRunsPage({ nav }: { nav: PayNav }) {
  const { companyId, timezone } = useCompany();
  const runs = useQuery(api.payRelease.batches, { companyId });
  const seen = useQuery(api.teamPay.overview, { companyId, filter: "started" });
  // The newest runs are listed. A link to an older one still opens it.
  const open = nav.params.get("run"), listed = open ? runs?.find((b) => b.batchId === open) : undefined;
  const older = useQuery(api.payRelease.batches, open && runs && !listed ? { companyId, batchId: open } : "skip"), one = listed ?? older?.[0];
  const [ask, setAsk] = useState<{ paymentId: Id<"teamPayments">; name: string } | null>(null);
  const [all, setAll] = useState(false);
  const home = { label: "Back to Team pay", go: () => goTo(nav, {}) };
  if (!runs || !seen) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-72 rounded-xl" /><Skeleton className="h-96 rounded-3xl" /></div>;
  if (open && !one && older === undefined) return <div aria-busy className="grid gap-5"><Skeleton className="h-12 w-72 rounded-xl" /><Skeleton className="h-96 rounded-3xl" /></div>;
  if (one) return <RunPage batch={one} back={{ label: "Back to past runs", go: () => goTo(nav, { view: "runs" }) }} again={() => goTo(nav, { view: "run" })} />;
  const month = monthName(todayKey(timezone)), paid = seen.totals.paidThisMonthCents;
  const top = runs.slice(0, 4), rest = all ? runs.slice(4) : runs.slice(4, 6);
  // The one to press next: the newest run something can be done about.
  const next = top.find((b) => howItWent(b, timezone).bad) ?? top.find((b) => stagesOf(b).some((s) => s === "sent" || s === "started"));
  const show = (b: Batch) => goTo(nav, { view: "runs", run: b.batchId });
  return (
    <div className="grid grid-cols-[minmax(0,1fr)] gap-5">
      <Answer over="Past runs" title={paid ? `${seen.totals.paidThisMonthComplete ? "" : "Over "}${brief(paid)} paid this ${month}.` : runs.length ? `Nothing confirmed paid this ${month} yet.` : "No pay runs yet."} back={home} />
      {runs.length ? (
        <>
          <ul aria-label="Past runs" className="grid gap-3.5 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
            {top.map((b, i) => {
              const went = howItWent(b, timezone), names = b.recipients.map((r) => r.name), waits = b.recipients.filter((r) => ["sent", "started"].includes(stageOf(r))), lead = b === next;
              const single = waits.length === 1 && !went.bad ? waits[0] : null;
              const day = todayKey(timezone, b.scheduledFor);
              return (
                <li key={b.batchId} className={cn("flex min-w-0 flex-col rounded-3xl p-4.5", WHITE, lead && TRACE)}>
                  <div className="flex items-center justify-between gap-3"><Leaf date={day} /><Faces names={names} most={4} /></div>
                  <div className="my-6 hidden flex-1 place-items-center @2xl/main:grid"><Slip over={`${names.length} ${names.length === 1 ? "person" : "people"}`} amount={brief(b.totalCents)} tilt={TILT[i]} foot={b.run?.collection ? `from ${b.run.collection.bank.replace("ending ", "")}` : b.run ? "from Stripe" : "paid by you"} footIcon={b.run?.collection ? BankIcon : Wallet} rows={b.recipients.slice(0, 3).map((r) => ({ label: first(r.name), value: brief(r.amountCents) }))} /></div>
                  <p className="mt-3 text-2xl font-semibold tracking-[-0.04em] text-figure tabular-nums @2xl/main:sr-only dark:text-brand-200">{usd(b.totalCents)}</p>
                  <h2 className={cn("mt-1 text-lg leading-tight font-semibold tracking-[-0.03em] @2xl/main:mt-0", went.bad ? "text-destructive-foreground" : "text-strong")}>{went.words}</h2>
                  <p className="mb-4 line-clamp-2 text-[13px] leading-snug text-muted-foreground">{went.note}{b.testMode ? <> <Sandbox words="Test" /></> : null}</p>
                  {single ? (
                    <div className="mt-auto flex gap-2"><Button variant={lead ? "primary" : "outline"} size="lg" className="flex-1" onClick={() => setAsk({ paymentId: single.paymentId, name: single.name })}>Ask {first(single.name)}</Button><Button variant="outline" size="lg" aria-label={`Open the run of ${calendarDate(day, false)}`} onClick={() => show(b)}>Open</Button></div>
                  ) : <Button variant={lead ? "primary" : "outline"} size="lg" className="mt-auto w-full" aria-label={`Open the run of ${calendarDate(day, false)}, ${usd(b.totalCents)}`} onClick={() => show(b)}>{went.bad ? "What happened" : "Open it"}</Button>}
                </li>
              );
            })}
          </ul>
          <nav aria-label="More runs" className="grid gap-3 @2xl/main:grid-cols-2 @5xl/main:grid-cols-4">
            {rest.map((b) => <Way key={b.batchId} picture={<Leaf size="sm" date={todayKey(timezone, b.scheduledFor)} />} title={usd(b.totalCents)} detail={howItWent(b, timezone).words} onPress={() => show(b)} />)}
            {!all && runs.length > 6 ? <Way picture={<IconTile icon={HistoryIcon} />} title="Earlier runs" detail={`${runs.length - 6} more`} onPress={() => setAll(true)} /> : null}
            <Way picture={<IconTile icon={FileText} />} title="Statements" detail="one per person" onPress={() => goTo(nav, { view: "people" })} />
          </nav>
        </>
      ) : <p className={cn(PAPER, "px-5 py-8 text-center text-sm text-muted-foreground")}>Each run you approve shows here, with where every payment stands.</p>}
      <p className="text-[13px] text-muted-foreground">Paid counts only what you confirmed. A payment you recorded on its own is on that person&apos;s page.</p>
      {ask ? <NoteDialog about={{ kind: "receipt", paymentId: ask.paymentId }} title={`Ask ${first(ask.name)} if it arrived`} onClose={() => setAsk(null)} /> : null}
    </div>
  );
}
