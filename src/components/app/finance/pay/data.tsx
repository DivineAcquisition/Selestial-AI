"use client";

/**
 * What every pay page stands on: who can be paid now and how, who can't and why, what is on its way, and moving between the
 * pages. The server works everything out again before anything is approved; this only says it early.
 */
import { useQuery } from "convex/react";

import { useCompany } from "@/components/app/company";
import { useNow } from "@/components/app/use-now";
import { todayKey } from "@/lib/app/finance";
import { underWay } from "@/lib/app/pay-flow";

import { api } from "../../../../../convex/_generated/api";
import { runFee } from "../../../../../convex/lib/finance/connectFees";
import { useAchSetup, type ContractorBank } from "../ach-setup";
import { useConnectSetup, type ConnectView } from "../connect-setup";
import { addDays, type Period, type Worker } from "../pay-shared";
import type { Batch } from "../pay-runs";

export type PayNav = { params: URLSearchParams; set: (changes: Record<string, string | null>, push?: boolean) => void };
export type Page = "home" | "check" | "run" | "runs" | "person" | "people" | "bank";
const OWN = ["view", "filter", "earning", "cleaner", "run", "who", "step", "bank"] as const;
type Spot = { view?: Page } & Partial<Record<Exclude<(typeof OWN)[number], "view">, string>>;

/** Opens a pay page. What the last one had open is closed, and the browser's Back returns to it. */
export const goTo = (nav: PayNav, { view, ...rest }: Spot, push = true) => nav.set({ ...Object.fromEntries(OWN.map((k) => [k, null])), view: !view || view === "home" ? null : view, ...rest }, push);

/** Which page the address asks for. Links from before these pages, and from the rest of the app, still open the right one. */
export function pageOf(params: URLSearchParams): Page {
  if (params.get("bank") === "returned") return "bank";
  if (params.get("earning")) return "check";
  if (params.get("cleaner")) return "person";
  const view = params.get("view");
  if (view === "check" || view === "run" || view === "runs" || view === "person" || view === "people" || view === "bank") return view;
  return params.get("filter") ? "check" : "home";
}

export const stageOf = (r: Batch["recipients"][number]) => r.transfer?.stage ?? (r.payout?.state === "failed" || r.payout?.state === "returned" ? r.payout.state : r.status === "paid" ? "receipt_confirmed" : r.status === "canceled" ? "canceled" : "started");
export const stagesOf = (b: Batch) => b.recipients.map(stageOf);
/** What someone is owed that isn't already on its way. */
export const stillOwed = (w: Worker) => w.outstandingCents - w.inFlightCents;

export function usePay(period: Period | null) {
  const { companyId, timezone } = useCompany();
  const now = useNow();
  const today = todayKey(timezone);
  const chosen = period ?? { from: addDays(today, -14), to: today };
  const data = useQuery(api.payRelease.view, now ? { companyId, ...chosen, asOf: now } : "skip");
  const setup = useAchSetup();
  const connect = useConnectSetup();
  const runs = useQuery(api.payRelease.batches, { companyId });
  const autopay = useQuery(api.payAutopay.panel, now ? { companyId, asOf: now } : "skip");
  if (!data || !setup || connect === undefined || !runs || !autopay) return null;

  const banks = new Map<string, ContractorBank>((connect ?? setup).contractors.map((c) => [c.cleanerId, c]));
  const readyNow = data.contractors.filter((w) => w.eligible && w.readyCents > 0);
  // By bank when the company can send and Stripe can pay at least one of them, or can't be asked just now: who it can pay isn't
  // known then, so everyone stays in view and nothing can be sent. Otherwise the Owner pays, and this records it.
  const answered = setup.balance?.ok === true;
  const charging = connect !== null && connect.bank.ok && data.routes.connect.ok;
  const moving = runs.find((b) => b.status !== "canceled" && underWay(stagesOf(b))) ?? null;
  // A bank transfer takes about a week, so while one is on its way it stays the answer, not the one person who isn't in it.
  const byBank = connect ? charging && (moving !== null || readyNow.some((w) => banks.get(w.cleanerId)?.ready)) : data.routes.live.ok && (!answered || readyNow.some((w) => banks.get(w.cleanerId)?.ready));
  const able = byBank && (connect || answered) ? readyNow.filter((w) => banks.get(w.cleanerId)?.ready) : readyNow;
  const waiting = data.contractors.filter((w) => !able.includes(w) && stillOwed(w) > 0);
  return {
    today, chosen, timezone, data, setup, connect, runs, autopay, banks, readyNow, byBank, able, waiting, moving, charging,
    /** Whether there is anything about bank transfers for this company to open. */
    canSetUp: connect !== null || setup.configured,
    /** The bank a contractor is paid to is worth showing only where the company pays by bank. */
    showsBanks: charging || data.routes.live.ok,
  };
}
export type Pay = NonNullable<ReturnType<typeof usePay>>;

/** What paying these people needs from the company's own account. The review and the server work it out again before anything is sent. */
export function funding({ setup, connect, byBank }: Pick<Pay, "setup" | "connect" | "byBank">, chosen: readonly Worker[]) {
  const payCents = chosen.reduce((s, w) => s + w.readyCents, 0);
  if (!byBank) return { kind: "outside" as const, payCents };
  if (connect?.bank.ok) {
    const firsts = new Set(connect.contractors.filter((c) => c.firstThisMonth).map((c) => c.cleanerId));
    const fee = runFee(chosen.map((w) => ({ cents: w.readyCents, first: firsts.has(w.cleanerId) })), connect.feesDueCents);
    return { kind: "charge" as const, payCents, feeCents: fee.cents, payoutCents: fee.payoutCents, dueCents: connect.feesDueCents, totalCents: payCents + fee.cents + fee.payoutCents + connect.feesDueCents, bank: connect.bank };
  }
  const balance = setup.balance, buffer = (setup.limits?.bufferPerTransferCents ?? 0) * chosen.length;
  if (!balance?.ok) return { kind: "unknown" as const, payCents, buffer, words: balance && "words" in balance ? balance.words : null };
  const left = balance.availableCents - balance.committedCents - payCents - buffer;
  return { kind: left < 0 ? ("short" as const) : ("covered" as const), payCents, buffer, balance, left };
}
export type Funding = ReturnType<typeof funding>;

/** The first reason someone owed can't be paid now. The rest, and how to fix it, is on their own page. */
export const whyWaiting = (w: Worker, bank: ContractorBank | undefined, by: "bank" | "hand" = "bank"): string =>
  w.holds[0] ? `Paused: ${w.holds[0].reason}` : w.reasons[0]?.words ?? (by === "bank" && bank && !bank.ready ? bank.words : w.pendingReviewCents ? "Waiting for you to approve the jobs" : w.items.find((i) => i.why && i.state !== "paid" && i.state !== "in_flight")?.why ?? "Not ready yet");
export const needsBank = (connect: ConnectView | null, w: Worker, bank: ContractorBank | undefined) => connect !== null && connect.bank.ok && bank !== undefined && !bank.ready && !w.holds.length && !w.reasons.length;
