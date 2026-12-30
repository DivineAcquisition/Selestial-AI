/**
 * Where one team payment stands, whichever way it was paid: the same answer on a run, on a person's page and on their own link.
 * One the Owner makes by hand is "started" until they confirm it. One sent from here has the stage its run gives it, so money
 * still with the company's bank never reads as sent.
 */
import type { Doc } from "../../_generated/dataModel";
import { recipientStage, type Stage } from "./achRuns";
import { connectRecipientStage } from "./connectRuns";

export type PaymentStage = Stage | "started";

export function paymentStage(p: Doc<"teamPayments">, batch: Doc<"payReleaseBatches"> | null): PaymentStage {
  if (p.status === "canceled") return "canceled";
  const state = p.provider?.state;
  if (state === "returned") return "returned";
  if (!p.provider) return p.status === "paid" ? "receipt_confirmed" : "started";
  if (batch?.route === "connect") return connectRecipientStage(p, batch).stage;
  if (batch?.route === "live_provider") return recipientStage(p, batch, false).stage;
  if (p.status === "paid") return "receipt_confirmed";
  return state === "submitted" || state === "arrived" ? "sent" : state === "failed" ? "failed" : state === "reserved" ? (batch?.status === "scheduled" ? "scheduled" : "processing") : "unknown";
}
