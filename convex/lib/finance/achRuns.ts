/**
 * Company-funded ACH runs as people see them: where each transfer and each run stands, worked out from the actual
 * payments, and the alerts Owners get. "Sent" is never "received": only the Owner's confirmation says that.
 */
import type { UserIdentity } from "convex/server";

import type { Doc, Id } from "../../_generated/dataModel";
import type { MutationCtx } from "../../_generated/server";
import { noticeInApp } from "../activation/notices";
import { userError } from "../errors";
import { isOwner, roleOf } from "../roles";
import { stopWords, stripeReason } from "./achWords";

export const STAGES = ["scheduled", "checking_funds", "collecting", "clearing", "processing", "sent", "receipt_confirmed", "needs_attention", "partial", "canceled", "failed", "returned", "unknown"] as const;
export type Stage = (typeof STAGES)[number];
/** What the Owner can safely do about it from here. None of these ever sends money. */
export type SafeAction = "cancel_run" | "check" | "find" | "stop_in_stripe" | "confirm_receipt" | "review_pause" | "review_again" | null;
export type StageView = { stage: Stage; words: string; next: string | null; action: SafeAction };

export function recipientStage(p: Doc<"teamPayments"> | null, batch: Pick<Doc<"payReleaseBatches">, "status" | "undo">, checking: boolean): StageView {
  const provider = p?.provider;
  if (!p || !provider) return { stage: "canceled", words: "This payment's record is gone.", next: null, action: null };
  const code = provider.failureCode ?? batch.undo?.code;
  // Ended or left out already, and about to be put back: it reads as it will be, because it can't be sent any more.
  const state = provider.state === "reserved" && (batch.undo || provider.failureCode) ? (provider.failureCode ? "failed" : batch.undo!.state) : provider.state;
  switch (state) {
    case "reserved":
      if (batch.status === "scheduled") return checking
        ? { stage: "checking_funds", words: "Checking your balance and their bank. Nothing is sent until the whole run is covered.", next: null, action: null }
        : { stage: "scheduled", words: "Approved and set aside. Not sent yet.", next: "You can cancel the run until it is sent.", action: "cancel_run" };
      return { stage: "processing", words: "Next in line. Not sent yet.", next: null, action: "cancel_run" };
    case "failed":
      return { stage: "failed", words: `Not sent. ${code?.startsWith("refused") ? "Stripe didn't accept it." : stopWords(code ?? "").words} Their pay is owed again.`, next: code?.startsWith("refused") ? "Check them and your account in Stripe, then review the run again." : stopWords(code ?? "").next, action: "review_again" };
    case "canceled":
      return { stage: "canceled", words: "Canceled. Not sent, and their pay is owed again.", next: null, action: null };
    case "returned":
      return { stage: "returned", words: p.status === "paid" ? "It came back after you confirmed it arrived. The original record is kept and their pay is owed again." : "It came back. Their pay is owed again.", next: "Paused so it can't be sent again by itself. Find out why, then resume their pay.", action: "review_pause" };
    case "uncertain":
      if (!provider.ref) return { stage: "unknown", words: "No answer from Stripe. It may have been sent, so it stays reserved and is never sent again by itself.", next: provider.searched?.complete ? "Stripe's list shows no transfer with this reference. Contact Selestial Support before paying them another way." : "Look for it in Stripe.", action: "find" };
      if (provider.achState === "review") return { stage: "needs_attention", words: `Stripe stopped it: ${stripeReason(code)}.${p.status === "paid" ? " You had confirmed it arrived; that record is kept." : ""} Their pay stays reserved because it can still be retried in Stripe.`, next: "Don't retry it in Stripe. Stop it for good here and their pay is owed again.", action: "stop_in_stripe" };
      return { stage: "processing", words: "Stripe accepted it and is processing it. It hasn't left your account yet.", next: null, action: "check" };
    case "submitted":
      return p.status === "paid"
        ? { stage: "receipt_confirmed", words: "You confirmed they received it.", next: null, action: "check" }
        : { stage: "sent", words: "It left your account. The bank hasn't been confirmed as credited.", next: "Confirm it once the contractor says it arrived.", action: "confirm_receipt" };
    default:
      return { stage: "needs_attention", words: "Check this payment.", next: null, action: "check" };
  }
}

/** The run, from its transfers. Nothing here says a run is paid because Stripe accepted it. */
export function runStage(batch: Doc<"payReleaseBatches">, transfers: readonly Stage[], checking: boolean, scheduledWords: string): { stage: Stage; words: string } {
  const count = (stage: Stage) => transfers.filter((s) => s === stage).length;
  if (batch.stopped) return { stage: "failed", words: `Stopped before anything was sent. ${stopWords(batch.stopped.code).words}` };
  if (batch.status === "canceled") return { stage: "canceled", words: "Canceled. Nothing was sent." };
  if (batch.status === "scheduled") return checking ? { stage: "checking_funds", words: "Checking funds" } : { stage: "scheduled", words: `Sends ${scheduledWords}` };
  const out = count("sent") + count("receipt_confirmed");
  const problems = count("unknown") + count("needs_attention") + count("returned");
  const unsent = count("failed") + count("canceled");
  const tally = [out && `${out} sent`, count("processing") && `${count("processing")} processing`, unsent && `${unsent} not sent`, count("returned") && `${count("returned")} returned`, count("needs_attention") && `${count("needs_attention")} needing attention`, count("unknown") && `${count("unknown")} with no answer`].filter(Boolean).join(", ");
  if (problems) return { stage: "needs_attention", words: tally };
  if (count("processing")) return { stage: "processing", words: tally };
  if (unsent === transfers.length) return { stage: count("canceled") === transfers.length ? "canceled" : "failed", words: "Nothing was sent." };
  if (unsent) return { stage: "partial", words: tally };
  return count("receipt_confirmed") === transfers.length ? { stage: "receipt_confirmed", words: "You confirmed every contractor received it." } : { stage: "sent", words: "Sent. Confirm each one when it arrives." };
}

const RUN_PATH = "/app/finance?tab=team-pay&view=run";

/**
 * Tells the Owners in the app, once per `key`. Only Owners: nobody else may see team pay. No name or amount is in it, so
 * a notice never shows one contractor's pay to anyone else.
 */
export async function achAlert(ctx: MutationCtx, companyId: Id<"companies">, key: string, headline: string, summary: string): Promise<void> {
  const members = await ctx.db.query("members").withIndex("by_company", (q) => q.eq("companyId", companyId)).take(500);
  const owners = members.filter((m) => m.status === "active" && isOwner(roleOf(m.role))).map((m) => m._id);
  if (!owners.length) return;
  await noticeInApp(ctx, { companyId, kind: "service_issue", headline, summary, target: { table: "companies", id: companyId, label: "Open the pay run", href: RUN_PATH }, key: `ach:${key}`, only: owners });
}

/** Refuses a session somebody else opened as this person (Clerk puts the real person in `act`). */
export function refuseImpersonation(identity: UserIdentity): void {
  if (identity.act !== undefined && identity.act !== null) throw userError("Only the Owner, signed in as themselves, can approve bank transfers.", "not_allowed");
}
